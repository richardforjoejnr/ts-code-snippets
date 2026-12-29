import type { Container } from './docker.mts';
import { isVersioned, type Registry } from './registry.mts';
import { LOCAL, type Pins } from './versions.mts';

export interface ServiceStatus {
  name: string;
  state: string;
  source: 'image' | 'dev' | '-';
  running: string;
  ref: string;
  pinned: string;
  drift: boolean;
}

/** Drift means the container runs an image other than the pinned one. The next start fixes it. */
export function describeServices(registry: Registry, containers: Container[], pins: Pins, devServices: string[]): ServiceStatus[] {
  return registry.services.map((service) => {
    const container = containers.find((candidate) => candidate.Service === service.name);
    const isDev = devServices.includes(service.name);
    const pinned = isVersioned(service) ? (pins[service.name]?.commit ?? LOCAL) : '-';
    const prefix = `${service.image}:`;
    const running = container?.Image.startsWith(prefix) ? container.Image.slice(prefix.length) : '-';
    return {
      name: service.name,
      state: container ? container.Health || container.State : 'not created',
      source: container ? (isDev ? 'dev' : 'image') : '-',
      running: isDev ? '-' : running,
      ref: isVersioned(service) ? (pins[service.name]?.ref ?? LOCAL) : '-',
      pinned,
      drift: Boolean(container && isVersioned(service) && !isDev && running !== pinned),
    };
  });
}
