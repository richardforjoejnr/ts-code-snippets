import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { docker } from './docker.mts';
import { SandboxError } from './errors.mts';
import { exportSource, localSource } from './git.mts';
import { stateDirectory, type Registry, type VersionedService } from './registry.mts';
import { LOCAL, type Pin } from './versions.mts';

function succeeds(args: string[]): boolean {
  try {
    docker(args, { capture: true });
    return true;
  } catch (error) {
    if (error instanceof SandboxError && error.tag === 'CommandFailed') return false;
    throw error;
  }
}

/** Only an explicit host counts. Otherwise Docker Hub could serve a stranger's image of the same name. */
export function hasRegistryHost(image: string): boolean {
  const [host = '', ...path] = image.split('/');
  return path.length > 0 && /[.:]|^localhost$/.test(host);
}

/** Makes sure the image exists: use the one on this machine, else pull it, else build it from source. */
export function ensureImage(registry: Registry, service: VersionedService, pin: Pin | undefined, rebuild: boolean) {
  const image = `${service.image}:${pin?.commit ?? LOCAL}`;
  const exists = succeeds(['image', 'inspect', image]);

  if (!pin) {
    if (exists && !rebuild) return;
    const directory = localSource(service);
    if (!directory) {
      throw new SandboxError('ConfigInvalid', `${service.name} has no version`, `Choose one with --ref ${service.name}=<branch|tag|sha>.`);
    }
    docker(['build', '--tag', image, '--build-arg', `VERSION=${LOCAL}`, directory]);
    return;
  }

  // A commit never changes, so its image never needs a rebuild.
  if (exists) return;
  if (hasRegistryHost(service.image)) {
    if (succeeds(['pull', image])) return;
    console.error(`${image} could not be pulled, building it from source`);
  }
  const directory = stateDirectory(registry);
  mkdirSync(directory, { recursive: true });
  const archive = join(directory, `${service.name}.tar`);
  exportSource(registry, service, pin.commit, archive);
  const stdin = openSync(archive, 'r');
  try {
    docker(['build', '--tag', image, '--build-arg', `VERSION=${pin.commit}`, '-'], { stdin });
  } finally {
    closeSync(stdin);
    rmSync(archive);
  }
}
