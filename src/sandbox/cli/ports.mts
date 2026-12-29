import { createServer } from 'node:net';
import { SandboxError } from './errors.mts';
import type { Registry } from './registry.mts';

type Env = Record<string, string | undefined>;

function parsePort(name: string, value: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SandboxError('ConfigInvalid', `${name} must be a port number, got "${value}"`);
  }
  return port;
}

/** Order: the port's own variable, then SANDBOX_PORT_BASE + position, then the default. */
export function resolvePorts(registry: Registry, env: Env): Record<string, number> {
  const base = env.SANDBOX_PORT_BASE ? parsePort('SANDBOX_PORT_BASE', env.SANDBOX_PORT_BASE) : undefined;
  const resolved: Record<string, number> = {};
  const owners = new Map<number, string>();

  for (const [slot, port] of registry.services.flatMap((service) => service.ports).entries()) {
    const explicit = env[port.env];
    const fallback = base === undefined ? port.default : base + slot;
    const value = parsePort(port.env, explicit || String(fallback));
    const owner = owners.get(value);
    if (owner) throw new SandboxError('ConfigInvalid', `${owner} and ${port.env} both use port ${value}`);
    owners.set(value, port.env);
    resolved[port.env] = value;
  }
  return resolved;
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

/** Finds a block of free ports, so several sandboxes can share one machine. */
export async function findFreeBase(registry: Registry, isFree = isPortFree): Promise<number> {
  const { from, to, size } = registry.portWindow;
  const windows = Math.floor((to - from) / size);
  // A random start makes two runners that ask at the same moment unlikely to pick the same window.
  const start = Math.floor(Math.random() * windows);

  for (let step = 0; step < windows; step++) {
    const base = from + ((start + step) % windows) * size;
    const checks = await Promise.all(Array.from({ length: size }, (_, offset) => isFree(base + offset)));
    if (checks.every(Boolean)) return base;
  }
  throw new SandboxError('NoFreePorts', `No free window of ${size} ports between ${from} and ${to}`);
}
