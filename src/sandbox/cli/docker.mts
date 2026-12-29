import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { SandboxError } from './errors.mts';
import { resolvePorts } from './ports.mts';
import { projectName, ROOT, type Registry, type Service } from './registry.mts';
import { imageTags, readPins } from './versions.mts';

interface RunOptions {
  capture?: boolean;
  input?: string;
  /** An open file to use as standard input. */
  stdin?: number;
}

export interface Container {
  Service: string;
  State: string;
  Health: string;
  Image: string;
}

/** Ports and versions reach Compose as environment variables. No generated .env file to go stale. */
export function composeEnv(registry: Registry): NodeJS.ProcessEnv {
  const ports = Object.entries(resolvePorts(registry, process.env)).map(([name, port]) => [name, String(port)]);
  return {
    ...process.env,
    ...Object.fromEntries(ports),
    ...imageTags(registry, readPins(registry)),
    COMPOSE_PROJECT_NAME: projectName(registry),
  };
}

export function docker(args: string[], options: RunOptions & { env?: NodeJS.ProcessEnv } = {}): string {
  const result = spawnSync('docker', args, {
    env: options.env ?? process.env,
    input: options.input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    // Child output goes to stderr, so stdout holds only what the CLI itself prints.
    stdio: [options.input === undefined ? (options.stdin ?? 'inherit') : 'pipe', options.capture ? 'pipe' : 2, options.capture ? 'pipe' : 2],
  });
  if (result.error) {
    if ('code' in result.error && result.error.code === 'ENOENT') {
      throw new SandboxError('DockerMissing', 'The docker command was not found', 'Install Docker Desktop, OrbStack or Colima.');
    }
    throw result.error;
  }
  if (result.status !== 0) {
    const detail = result.stderr?.trim();
    throw new SandboxError(
      'CommandFailed',
      `docker ${args[0]} failed${detail ? `: ${detail}` : ''}`,
      'Run "sandbox logs" for container output, or "sandbox doctor" to check your machine.',
    );
  }
  return result.stdout ?? '';
}

export function assertDockerRunning() {
  try {
    docker(['version', '--format', '{{.Server.Version}}'], { capture: true });
  } catch (error) {
    if (error instanceof SandboxError && error.tag === 'CommandFailed') {
      throw new SandboxError('DockerUnreachable', 'Docker is installed but not running', 'Start Docker and try again.');
    }
    throw error;
  }
}

export function compose(registry: Registry, args: string[], options: RunOptions & { dev?: Service[] } = {}): string {
  const overlays = (options.dev ?? []).flatMap((service) => {
    if (!service.devOverlay) throw new SandboxError('BadUsage', `${service.name} has no dev mode`);
    return ['-f', join(ROOT, service.devOverlay)];
  });
  const base = ['compose', '--project-directory', join(ROOT, 'compose'), '-f', join(ROOT, 'compose/docker-compose.yml')];
  return docker([...base, ...overlays, ...args], { ...options, env: composeEnv(registry) });
}

export function listContainers(registry: Registry): Container[] {
  const output = compose(registry, ['ps', '--all', '--format', 'json'], { capture: true });
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
