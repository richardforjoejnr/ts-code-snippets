import { createServer, type IncomingMessage } from 'node:http';

const { BACKEND_URL, WEB_ORIGIN = '', VERSION = 'unknown' } = process.env;

type Reply = [status: number, body?: unknown];

async function readJson(request: IncomingMessage): Promise<any> {
  let body = '';
  for await (const chunk of request) body += chunk;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

async function callBackend(path: string, init?: RequestInit): Promise<Reply> {
  try {
    const response = await fetch(`${BACKEND_URL}${path}`, { ...init, signal: AbortSignal.timeout(5000) });
    return [response.status, await response.json()];
  } catch (error) {
    console.error(`backend call ${path} failed:`, error);
    return [502, { error: 'backend is not available' }];
  }
}

async function route(request: IncomingMessage): Promise<Reply> {
  switch (`${request.method} ${request.url}`) {
    case 'GET /health':
      return [200, { status: 'ok', version: VERSION }];
    case 'GET /items':
      return callBackend('/items');
    case 'POST /items': {
      const name = (await readJson(request))?.name;
      if (typeof name !== 'string' || !name.trim()) return [400, { error: 'name is required' }];
      return callBackend('/items', { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
    }
    default:
      return request.method === 'OPTIONS' ? [204] : [404, { error: 'not found' }];
  }
}

const server = createServer(async (request, response) => {
  const [status, body] = await route(request);
  response.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': WEB_ORIGIN,
    'access-control-allow-headers': 'content-type',
  });
  response.end(body === undefined ? undefined : JSON.stringify(body));
});

server.listen(3000, () => console.log(`api ${VERSION} listening on 3000`));

// Node is PID 1 here and ignores SIGTERM by default, which makes every stop take 10 seconds.
process.on('SIGTERM', () => process.exit(0));
