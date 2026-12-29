import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { exportSource, resolveCommit } from '../cli/git.mts';
import { hasRegistryHost } from '../cli/images.mts';
import { isVersioned, loadRegistry, stateDirectory, type VersionedService } from '../cli/registry.mts';
import { describeServices } from '../cli/status.mts';
import { choosePins, imageTags, parseConfig, readPins, writePins } from '../cli/versions.mts';

// Its own sandbox name gives the tests their own state folder.
process.env.SANDBOX_NAME = `unit-test-${process.pid}`;
const registry = loadRegistry();
const directory = mkdtempSync(join(tmpdir(), 'sandbox-'));
after(() => {
  rmSync(directory, { recursive: true });
  rmSync(stateDirectory(registry), { recursive: true, force: true });
});

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const fakeResolve = (_registry: unknown, _service: unknown, ref: string) => (ref === 'main' ? A : B);

function writeConfig(content: string): string {
  const file = join(directory, 'config.env');
  writeFileSync(file, content);
  return file;
}

test('a config file replaces the pins, and a ref wins over it', () => {
  writePins(registry, { web: { ref: 'old', commit: A } });
  const config = writeConfig('# comment\nAPI_VERSION=main\nBACKEND_VERSION=main\n');
  assert.deepEqual(choosePins(registry, { refs: ['api=feat/x'], config }, fakeResolve), {
    api: { ref: 'feat/x', commit: B },
    backend: { ref: 'main', commit: A },
  });
});

test('a ref alone keeps the other pins, and "local" removes one', () => {
  writePins(registry, { web: { ref: 'main', commit: A }, api: { ref: 'main', commit: A } });
  assert.deepEqual(choosePins(registry, { refs: ['api=local'] }, fakeResolve), { web: { ref: 'main', commit: A } });
});

test('rejects unknown names and missing values', () => {
  assert.throws(() => parseConfig(registry, 'APi_VERSION=main'), { tag: 'ConfigInvalid' });
  assert.throws(() => parseConfig(registry, 'API_VERSION='), { tag: 'ConfigInvalid' });
  assert.throws(() => choosePins(registry, { refs: [], config: 'missing.env' }), { tag: 'ConfigInvalid' });
  for (const ref of ['api', 'api=', '=main', 'nope=main', 'postgres=main']) {
    assert.throws(() => choosePins(registry, { refs: [ref] }, fakeResolve), { tag: 'BadUsage' }, ref);
  }
});

test('a damaged pins file is an error, not a silent default', () => {
  const file = join(directory, 'damaged.json');
  for (const content of ['{', '[]', '{"api": "main"}', '{"api": {"ref": "main", "commit": "abc"}}']) {
    writeFileSync(file, content);
    assert.throws(() => readPins(registry, file), { tag: 'ConfigInvalid' }, content);
  }
});

test('an unpinned service uses the local tag', () => {
  assert.deepEqual(imageTags(registry, { api: { ref: 'main', commit: A } }), {
    BACKEND_VERSION: 'local',
    API_VERSION: A,
    WEB_VERSION: 'local',
  });
});

test('reports drift for an image, and never for a dev container', () => {
  const containers = [{ Service: 'api', State: 'running', Health: 'healthy', Image: 'sandbox-example/api:local' }];
  const pins = { api: { ref: 'main', commit: A } };
  const find = (dev: string[]) => describeServices(registry, containers, pins, dev).find(({ name }) => name === 'api');
  assert.equal(find([])?.drift, true);
  assert.equal(find(['api'])?.drift, false);
  assert.equal(find(['api'])?.source, 'dev');
});

test('only an image with a host is pulled', () => {
  assert.equal(hasRegistryHost('sandbox-example/api'), false);
  assert.equal(hasRegistryHost('ghcr.io/me/api'), true);
  assert.equal(hasRegistryHost('localhost:5000/api'), true);
});

test('resolves branches, tags and SHAs against a real repository', () => {
  const repo = join(directory, 'repo');
  mkdirSync(join(repo, 'app'), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const commit = (text: string) => {
    writeFileSync(join(repo, 'app', 'file.txt'), text);
    git('add', '.');
    git('commit', '--quiet', '-m', text);
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  const first = commit('first');
  git('tag', 'v1');
  git('checkout', '--quiet', '-b', 'feat/x');
  const second = commit('second');

  const api = registry.services.filter(isVersioned).find(({ name }) => name === 'api') as VersionedService;
  const service = { ...api, source: { repo, path: 'app' } };
  const resolve = (ref: string) => resolveCommit(registry, service, ref);
  assert.equal(resolve('main'), first);
  assert.equal(resolve('v1'), first);
  assert.equal(resolve('feat/x'), second);
  assert.equal(resolve(second), second);
  assert.equal(resolve(second.slice(0, 7)), second);

  const third = commit('third');
  assert.equal(resolve('feat/x'), third, 'a branch follows new commits');

  assert.throws(() => resolve('nope'), { tag: 'RefNotFound' });
  assert.throws(() => resolve('--upload-pack=x'), { tag: 'BadUsage' });

  const archive = join(directory, 'source.tar');
  exportSource(registry, service, first, archive);
  assert.equal(execFileSync('tar', ['-xOf', archive, 'file.txt'], { encoding: 'utf8' }), 'first');
  assert.throws(() => exportSource(registry, { ...service, source: { repo, path: 'gone' } }, first, archive), { tag: 'RefNotFound' });
});
