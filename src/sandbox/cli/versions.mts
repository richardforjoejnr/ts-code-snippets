import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { SandboxError } from './errors.mts';
import { resolveCommit } from './git.mts';
import { findServices, isVersioned, stateDirectory, type Registry, type VersionedService } from './registry.mts';

/** The version of a service with no pin: the files in the working tree, commits or not. */
export const LOCAL = 'local';

export interface Pin {
  /** What was asked for, such as a branch name. */
  ref: string;
  /** What it meant at that moment. This is what runs, so a moving branch cannot surprise you. */
  commit: string;
}

/** By service name. */
export type Pins = Record<string, Pin>;

type Resolve = (registry: Registry, service: VersionedService, ref: string) => string;

function isPin(value: unknown): value is Pin {
  const pin = value as Pin | null;
  return typeof pin?.ref === 'string' && typeof pin.commit === 'string' && /^[0-9a-f]{40}$/.test(pin.commit);
}

export function pinsFile(registry: Registry): string {
  return join(stateDirectory(registry), 'versions.json');
}

export function readPins(registry: Registry, file = pinsFile(registry)): Pins {
  if (!existsSync(file)) return {};
  const hint = 'Fix the file, or run "sandbox versions reset".';
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new SandboxError('ConfigInvalid', `${file} is not valid JSON`, hint);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data) || !Object.values(data).every(isPin)) {
    throw new SandboxError('ConfigInvalid', `${file} does not hold valid version pins`, hint);
  }
  return data as Pins;
}

export function writePins(registry: Registry, pins: Pins, file = pinsFile(registry)) {
  mkdirSync(dirname(file), { recursive: true });
  // Write then rename, so a crash cannot leave half a file behind.
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(pins, null, 2)}\n`);
  renameSync(temporary, file);
}

export function imageTags(registry: Registry, pins: Pins): Record<string, string> {
  return Object.fromEntries(
    registry.services.filter(isVersioned).map(({ name, versionEnv }) => [versionEnv, pins[name]?.commit ?? LOCAL]),
  );
}

/** Reads API_VERSION=<ref> lines. An unknown name is an error, because a typo would run the wrong code. */
export function parseConfig(registry: Registry, content: string): [VersionedService, string][] {
  const services = registry.services.filter(isVersioned);
  return Object.entries(parseEnv(content)).map(([key, ref]) => {
    const service = services.find(({ versionEnv }) => versionEnv === key);
    if (service && ref) return [service, ref];
    const known = services.map(({ versionEnv }) => versionEnv).join(', ');
    throw new SandboxError('ConfigInvalid', service ? `${key} has no value` : `Unknown version "${key}"`, `Known names: ${known}`);
  });
}

function parseRef(registry: Registry, value: string): [VersionedService, string] {
  const split = value.indexOf('=');
  const ref = value.slice(split + 1);
  if (split < 1 || !ref) throw new SandboxError('BadUsage', `"${value}" must look like service=<branch|tag|sha>`);
  const [service] = findServices(registry, [value.slice(0, split)]);
  if (!service || !isVersioned(service)) throw new SandboxError('BadUsage', `${service?.name} has a fixed version`);
  return [service, ref];
}

/**
 * Works out which commit each service runs.
 * A config file describes the whole stack, so it replaces the current pins. Single refs are applied on top.
 */
export function choosePins(
  registry: Registry,
  { refs, config }: { refs: string[]; config?: string | undefined },
  resolve: Resolve = resolveCommit,
): Pins {
  let content = '';
  if (config !== undefined) {
    if (!existsSync(config)) throw new SandboxError('ConfigInvalid', `Config file ${config} does not exist`);
    content = readFileSync(config, 'utf8');
  }
  const chosen = new Map([...parseConfig(registry, content), ...refs.map((value) => parseRef(registry, value))]);
  const pins = config === undefined ? { ...readPins(registry) } : {};
  for (const [service, ref] of chosen) {
    if (ref === LOCAL) delete pins[service.name];
    else pins[service.name] = { ref, commit: resolve(registry, service, ref) };
  }
  return pins;
}
