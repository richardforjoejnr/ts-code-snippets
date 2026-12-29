import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SandboxError } from './errors.mts';
import { ROOT, stateDirectory, type Registry, type VersionedService } from './registry.mts';

const COMMIT = /^[0-9a-f]{40}$/;
const REF = /^[A-Za-z0-9_][A-Za-z0-9_./+@#-]*$/;

function tryGit(args: string[]) {
  // Uses your normal git login. Without a stored one it fails, where a prompt would hang.
  const result = spawnSync('git', args, { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (result.error) throw new SandboxError('CommandFailed', `git could not run: ${result.error.message}`);
  return result;
}

export function git(args: string[]): string {
  const result = tryGit(args);
  if (result.status === 0) return result.stdout;
  throw new SandboxError('CommandFailed', `git failed: ${result.stderr.trim()}`);
}

/** The service's folder on this machine, or undefined when its code is only at a URL. */
export function localSource({ source }: VersionedService): string | undefined {
  const isUrl = source.repo.includes('://') || /^[^/]+@[^/]+:/.test(source.repo);
  return isUrl ? undefined : resolve(ROOT, source.repo, source.path);
}

function repoAddress(service: VersionedService): string {
  return localSource(service) ? resolve(ROOT, service.source.repo) : service.source.repo;
}

// A private bare copy, so choosing a version never touches your own checkout.
function cacheDirectory(registry: Registry, service: VersionedService): string {
  const directory = join(stateDirectory(registry), 'repos', `${service.name}.git`);
  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
    git(['init', '--quiet', '--bare', directory]);
  }
  return directory;
}

/** Turns a branch, tag or SHA into a full commit SHA. Always asks the repository, so a branch means its latest commit. */
export function resolveCommit(registry: Registry, service: VersionedService, ref: string): string {
  if (!REF.test(ref) || ref.includes('..')) throw new SandboxError('BadUsage', `"${ref}" is not a valid branch, tag or SHA`);
  const cache = cacheDirectory(registry, service);
  const address = repoAddress(service);
  git([
    ...['-C', cache, 'fetch', '--quiet', '--prune', '--no-tags', address],
    ...['heads', 'tags', 'remotes/origin'].map((kind) => `+refs/${kind}/*:refs/${kind}/*`),
  ]);
  // A commit whose branch was deleted is on no ref, but most hosts still serve it by its full SHA.
  if (COMMIT.test(ref) && tryGit(['-C', cache, 'cat-file', '-e', ref]).status !== 0) {
    tryGit(['-C', cache, 'fetch', '--quiet', address, ref]);
  }

  const candidates = [`refs/heads/${ref}`, `refs/tags/${ref}`, `refs/remotes/origin/${ref}`];
  if (/^[0-9a-f]{7,40}$/.test(ref)) candidates.push(ref);
  for (const candidate of candidates) {
    const result = tryGit(['-C', cache, 'rev-parse', '--verify', '--quiet', `${candidate}^{commit}`]);
    if (result.status === 0) return result.stdout.trim();
  }
  throw new SandboxError('RefNotFound', `${service.name}: no branch, tag or commit "${ref}" in ${address}`, 'Check the name, and that it is pushed.');
}

/** Writes the service's folder, as it was at a commit, to a tar file. */
export function exportSource(registry: Registry, service: VersionedService, commit: string, file: string) {
  const cache = cacheDirectory(registry, service);
  if (tryGit(['-C', cache, 'cat-file', '-e', commit]).status !== 0) resolveCommit(registry, service, commit);
  const { path } = service.source;
  const tree = path === '.' ? commit : `${commit}:${path}`;
  if (tryGit(['-C', cache, 'cat-file', '-e', tree]).status !== 0) {
    throw new SandboxError('RefNotFound', `${service.name}: commit ${commit.slice(0, 7)} has no folder ${path}`, 'Choose a commit made after the service was added.');
  }
  git(['-C', cache, 'archive', '--format=tar', `--output=${file}`, tree]);
}
