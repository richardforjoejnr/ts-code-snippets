import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertDockerRunning, compose, docker, listContainers } from './docker.mts';
import { SandboxError } from './errors.mts';
import { findFreeBase, isPortFree, resolvePorts } from './ports.mts';
import { findServices, isVersioned, ROOT, type Registry } from './registry.mts';
import { describeServices } from './status.mts';
import { git } from './git.mts';
import { ensureImage } from './images.mts';
import { choosePins, imageTags, LOCAL, readPins, writePins, type Pins } from './versions.mts';

export interface Flags {
  json: boolean;
  yes: boolean;
  alloc: boolean;
  recreate: boolean;
  build: boolean;
  dev: string[];
  ref: string[];
  config: string | undefined;
}

export interface Context {
  registry: Registry;
  args: string[];
  flags: Flags;
}

export interface Result {
  text: string;
  data: unknown;
}

export interface Command {
  usage: string;
  summary: string;
  run(context: Context): Result | Promise<Result>;
}

function table(rows: object[]): string {
  const headers = Object.keys(rows[0] ?? {});
  const cells = [headers, ...rows.map((row) => Object.values(row).map(String))];
  const widths = headers.map((_, column) => Math.max(...cells.map((row) => row[column]?.length ?? 0)));
  return cells.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join('  ').trimEnd()).join('\n');
}

function versionRows(registry: Registry, pins: Pins) {
  return registry.services.filter(isVersioned).map(({ name }) => ({
    service: name,
    ref: pins[name]?.ref ?? LOCAL,
    commit: pins[name]?.commit ?? '-',
  }));
}

function serviceUrls(registry: Registry) {
  const ports = resolvePorts(registry, process.env);
  return registry.services.flatMap((service) =>
    service.ports.map((port) => ({ service: service.name, address: `localhost:${ports[port.env]}`, variable: port.env })),
  );
}

/** A dev container is one with a bind mount. Reading Docker beats a state file that can disagree with it. */
function findDevServices(registry: Registry): string[] {
  const ids = compose(registry, ['ps', '--all', '--quiet'], { capture: true }).split('\n').filter(Boolean);
  if (ids.length === 0) return [];
  const format = '{{index .Config.Labels "com.docker.compose.service"}} {{range .Mounts}}{{.Type}} {{end}}';
  return docker(['inspect', '--format', format, ...ids], { capture: true })
    .split('\n')
    .map((line) => line.trim().split(' '))
    .filter(([, ...mounts]) => mounts.includes('bind'))
    .map(([name]) => name ?? '');
}

function start({ registry, args, flags }: Context): Result {
  const dev = findServices(registry, flags.dev);
  const selected = args.length > 0 ? findServices(registry, [...new Set([...args, ...flags.dev])]) : registry.services;
  const clash = dev.find(({ name }) => flags.ref.some((ref) => ref.startsWith(`${name}=`)));
  if (clash) throw new SandboxError('BadUsage', `${clash.name} cannot use --dev and --ref together`);
  assertDockerRunning();

  const pins = choosePins(registry, { refs: flags.ref, config: flags.config });
  for (const service of registry.services.filter(isVersioned)) {
    if (!dev.includes(service)) ensureImage(registry, service, pins[service.name], flags.build);
  }
  // Saved only once every image exists, so a typo or a broken build leaves the old pins in place.
  writePins(registry, pins);

  // Services are named because --wait would report a finished one-shot as a failure.
  const names = selected.map((service) => service.name);
  // Compose recreates a container when its image or settings changed, so this also applies new pins.
  compose(registry, ['up', '--detach', '--wait', ...(flags.recreate ? ['--force-recreate'] : []), ...names], { dev });
  const urls = serviceUrls(registry).filter((url) => names.includes(url.service));
  const rows = versionRows(registry, pins).map((row) => (flags.dev.includes(row.service) ? { ...row, ref: 'dev', commit: '-' } : row));
  return { text: `Sandbox is up.\n\n${table(urls)}\n\n${table(rows)}`, data: { started: names, dev: flags.dev, urls, versions: rows } };
}

function seed({ registry }: Context): Result {
  assertDockerRunning();
  const files = readdirSync(join(ROOT, 'seed')).filter((file) => file.endsWith('.sql')).sort();
  for (const file of files) {
    // Runs inside the container, so it cannot reach any database but the sandbox one.
    compose(registry, ['exec', '-T', 'postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'sandbox', '-d', 'app'], {
      input: readFileSync(join(ROOT, 'seed', file), 'utf8'),
    });
  }
  return { text: `Seeded: ${files.join(', ')}`, data: { seeded: files } };
}

function versions({ registry, args }: Context): Result {
  const [verb, ...rest] = args;
  if (verb === 'set') {
    if (rest.length === 0) throw new SandboxError('BadUsage', 'Usage: sandbox versions set <service>=<branch|tag|sha> ...');
    writePins(registry, choosePins(registry, { refs: rest }));
  } else if (verb === 'reset') {
    writePins(registry, {});
  } else if (verb && verb !== 'export') {
    throw new SandboxError('BadUsage', `Unknown versions command "${verb}"`, 'Use: versions, versions set, versions export, versions reset');
  }
  const pins = readPins(registry);
  if (verb === 'export') {
    const tags = imageTags(registry, pins);
    return { text: Object.entries(tags).map(([name, tag]) => `${name}=${tag}`).join('\n'), data: tags };
  }
  const rows = versionRows(registry, pins);
  return { text: `${table(rows)}${verb ? '\n\nRun "sandbox start" to apply.' : ''}`, data: rows };
}

async function ports({ registry, flags }: Context): Promise<Result> {
  if (flags.alloc) {
    const base = await findFreeBase(registry);
    return { text: `export SANDBOX_PORT_BASE=${base}`, data: { base } };
  }
  const rows = serviceUrls(registry);
  return { text: table(rows), data: rows };
}

async function doctor({ registry }: Context): Promise<Result> {
  const checks: { check: string; ok: boolean; detail: string }[] = [];
  const check = async (name: string, probe: () => string | Promise<string>) => {
    try {
      checks.push({ check: name, ok: true, detail: await probe() });
    } catch (error) {
      checks.push({ check: name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  };

  let owned: string[] = [];
  await check('docker', () => {
    assertDockerRunning();
    return 'running';
  });
  await check('compose', () => docker(['compose', 'version', '--short'], { capture: true }).trim());
  await check('git', () => git(['--version']).trim());
  await check('compose files', () => {
    compose(registry, ['config', '--quiet'], { capture: true });
    return 'valid';
  });
  if (checks.every(({ ok }) => ok)) {
    owned = listContainers(registry).filter(({ State }) => State === 'running').map(({ Service }) => Service);
  }
  await check('ports', async () => {
    const others = serviceUrls(registry).filter(({ service }) => !owned.includes(service));
    const free = await Promise.all(others.map(({ address }) => isPortFree(Number(address.split(':')[1]))));
    const taken = others.filter((_, index) => !free[index]).map(({ address, variable }) => `${address} (${variable})`);
    if (taken.length > 0) throw new Error(`in use by another program: ${taken.join(', ')}. Try "sandbox ports --alloc"`);
    return 'free, or used by this sandbox';
  });

  if (checks.some(({ ok }) => !ok)) process.exitCode = 1;
  return { text: checks.map(({ check, ok, detail }) => `${ok ? 'ok  ' : 'FAIL'}  ${check}: ${detail}`).join('\n'), data: checks };
}

export const COMMANDS: Record<string, Command> = {
  start: {
    usage: 'start [service...] [--ref api=<branch|tag|sha>] [--config <file>] [--dev a,b] [--build] [--recreate]',
    summary: 'Launch the chosen versions, and wait until healthy',
    run: start,
  },
  stop: {
    usage: 'stop',
    summary: 'Remove the containers and keep the data',
    run({ registry }) {
      assertDockerRunning();
      compose(registry, ['down', '--remove-orphans']);
      return { text: 'Stopped. Data is kept.', data: { stopped: true } };
    },
  },
  status: {
    usage: 'status',
    summary: 'Show the state, source and version of each service',
    run({ registry }) {
      assertDockerRunning();
      const rows = describeServices(registry, listContainers(registry), readPins(registry), findDevServices(registry));
      return { text: table(rows), data: rows };
    },
  },
  logs: {
    usage: 'logs [service...]',
    summary: 'Print the last 200 log lines of each container',
    run({ registry, args }) {
      findServices(registry, args);
      assertDockerRunning();
      const output = compose(registry, ['logs', '--no-color', '--tail', '200', ...args], { capture: true });
      return { text: output.trimEnd(), data: output.split('\n').filter(Boolean) };
    },
  },
  seed: { usage: 'seed', summary: 'Load the sample data (safe to repeat)', run: seed },
  reset: {
    usage: 'reset --yes',
    summary: 'Delete all sandbox data, then start and seed again',
    run(context) {
      if (!context.flags.yes) {
        throw new SandboxError('ConfirmationRequired', 'This deletes all sandbox data', 'Run "sandbox reset --yes" to continue.');
      }
      assertDockerRunning();
      const dev = context.registry.services.filter((service) => service.devOverlay);
      // The overlays are included so that their volumes are deleted too.
      compose(context.registry, ['down', '--volumes', '--remove-orphans'], { dev });
      const started = start({ ...context, args: [] });
      seed(context);
      return started;
    },
  },
  versions: {
    usage: 'versions [set api=<branch|tag|sha> ... | export | reset]',
    summary: 'Show or change the version pins',
    run: versions,
  },
  ports: { usage: 'ports [--alloc]', summary: 'Show the host ports, or find a free window', run: ports },
  doctor: { usage: 'doctor', summary: 'Check that this machine can run the sandbox', run: doctor },
};
