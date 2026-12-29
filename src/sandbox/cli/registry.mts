import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SandboxError } from './errors.mts';

export interface Port {
  env: string;
  default: number;
}

export interface Service {
  name: string;
  description: string;
  image?: string;
  /** The variable that carries the image tag to Compose, and the key in a versions config file. */
  versionEnv?: string;
  /** Where the code lives. `repo` is a git URL, or a path relative to this folder. */
  source?: { repo: string; path: string };
  devOverlay?: string;
  ports: Port[];
}

/** A service whose version can be chosen. */
export type VersionedService = Service & Required<Pick<Service, 'image' | 'versionEnv' | 'source'>>;

export interface Registry {
  project: string;
  portWindow: { from: number; to: number; size: number };
  services: Service[];
}

export const ROOT = join(import.meta.dirname, '..');

export function loadRegistry(): Registry {
  return JSON.parse(readFileSync(join(ROOT, 'services.json'), 'utf8'));
}

export function isVersioned(service: Service): service is VersionedService {
  return Boolean(service.image && service.versionEnv && service.source);
}

export function projectName(registry: Registry): string {
  const name = process.env.SANDBOX_NAME || registry.project;
  if (/^[a-z0-9][a-z0-9_-]*$/.test(name)) return name;
  throw new SandboxError('ConfigInvalid', `SANDBOX_NAME "${name}" may hold only a-z, 0-9, - and _`);
}

/** Local state. Each sandbox has its own, so two can run different versions. */
export function stateDirectory(registry: Registry): string {
  return join(ROOT, '.sandbox', projectName(registry));
}

export function findServices(registry: Registry, names: string[]): Service[] {
  return names.map((name) => {
    const service = registry.services.find((candidate) => candidate.name === name);
    if (service) return service;
    const known = registry.services.map((candidate) => candidate.name).join(', ');
    throw new SandboxError('BadUsage', `Unknown service "${name}"`, `Known services: ${known}`);
  });
}
