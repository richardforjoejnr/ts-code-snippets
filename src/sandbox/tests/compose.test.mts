import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadRegistry, ROOT } from '../cli/registry.mts';

// services.json and the Compose files describe the same stack. These tests stop them drifting apart.
const root = readFileSync(join(ROOT, 'compose/docker-compose.yml'), 'utf8');

for (const service of loadRegistry().services) {
  test(`${service.name}: Compose file agrees with services.json`, () => {
    const path = `services/${service.name}.yml`;
    assert.ok(root.includes(`- ${path}`), `${path} is not included`);
    const yaml = readFileSync(join(ROOT, 'compose', path), 'utf8');

    const published = [...yaml.matchAll(/^\s+- "127\.0\.0\.1:\$\{(\w+):-(\d+)\}:\d+"$/gm)];
    assert.deepEqual(
      published.map(([, env, value]) => ({ env, default: Number(value) })),
      service.ports,
      'each port must look like "127.0.0.1:${NAME:-default}:container"',
    );
    if (service.versionEnv) assert.ok(yaml.includes(`${service.image}:\${${service.versionEnv}:?`));
    if (service.devOverlay) assert.ok(existsSync(join(ROOT, service.devOverlay)));
    assert.ok(yaml.includes('healthcheck:'), 'start waits on health, so every service needs a check');
  });

  test(`${service.name}: every *_HOST_PORT default is right`, () => {
    const yaml = readFileSync(join(ROOT, `compose/services/${service.name}.yml`), 'utf8');
    const defaults = new Map(loadRegistry().services.flatMap(({ ports }) => ports.map((port) => [port.env, port.default])));
    for (const [, env = '', value] of yaml.matchAll(/\$\{(\w+_HOST_PORT):-(\d+)\}/g)) {
      assert.equal(Number(value), defaults.get(env), env);
    }
  });
}
