import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePorts } from '../cli/ports.mts';
import { loadRegistry } from '../cli/registry.mts';

// Tests whatever is running. It never starts or stops anything, so it also works on dev mode.
const ports = resolvePorts(loadRegistry(), process.env);
const api = `http://localhost:${ports.API_HOST_PORT}`;
const web = `http://localhost:${ports.WEB_HOST_PORT}`;
const mail = `http://localhost:${ports.MAILPIT_HOST_PORT}`;

const addItem = (name: string) =>
  fetch(`${api}/items`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });

test('the browser config and CORS follow the host ports', async () => {
  assert.match(await (await fetch(`${web}/config.js`)).text(), new RegExp(`"${api}"`));
  const response = await fetch(`${api}/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), web);
});

test('a new item is stored and sends a mail', async () => {
  const name = `Smoke ${Date.now()}`;
  assert.equal((await addItem(name)).status, 201);
  assert.equal((await addItem(name)).status, 409);

  const items = (await (await fetch(`${api}/items`)).json()) as { name: string }[];
  assert.ok(items.some((item) => item.name === name));

  const query = encodeURIComponent(`subject:"${name}"`);
  const { messages } = (await (await fetch(`${mail}/api/v1/search?query=${query}`)).json()) as { messages: unknown[] };
  assert.equal(messages.length, 1);
});

test('an empty name is rejected', async () => {
  assert.equal((await addItem(' ')).status, 400);
});
