import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findFreeBase, resolvePorts } from '../cli/ports.mts';
import { loadRegistry } from '../cli/registry.mts';

const registry = loadRegistry();

test('uses the defaults when nothing is set', () => {
  assert.equal(resolvePorts(registry, {}).API_HOST_PORT, 13000);
});

test('a base moves every port, and an explicit port wins over it', () => {
  const ports = resolvePorts(registry, { SANDBOX_PORT_BASE: '21000', WEB_HOST_PORT: '9000' });
  assert.deepEqual(ports, { POSTGRES_HOST_PORT: 21000, MAILPIT_HOST_PORT: 21001, BACKEND_HOST_PORT: 21002, API_HOST_PORT: 21003, WEB_HOST_PORT: 9000 });
});

test('rejects bad values and collisions', () => {
  assert.throws(() => resolvePorts(registry, { API_HOST_PORT: 'abc' }), { tag: 'ConfigInvalid' });
  assert.throws(() => resolvePorts(registry, { SANDBOX_PORT_BASE: '65534' }), { tag: 'ConfigInvalid' });
  assert.throws(() => resolvePorts(registry, { API_HOST_PORT: '15432' }), /both use port 15432/);
});

test('finds the one window that is completely free', async () => {
  assert.equal(await findFreeBase(registry, async (port) => port >= 24000 && port < 24020), 24000);
  await assert.rejects(findFreeBase(registry, async () => false), { tag: 'NoFreePorts' });
});

test('a port window is large enough for every service', () => {
  assert.ok(registry.services.flatMap(({ ports }) => ports).length <= registry.portWindow.size);
});
