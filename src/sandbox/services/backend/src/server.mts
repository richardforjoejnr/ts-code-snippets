import { createServer, type IncomingMessage } from 'node:http';
import pg from 'pg';

const { MAIL_API_URL, VERSION = 'unknown' } = process.env;
const database = new pg.Pool();

async function readJson(request: IncomingMessage): Promise<any> {
  let body = '';
  for await (const chunk of request) body += chunk;
  return JSON.parse(body);
}

async function sendMail(name: string) {
  const response = await fetch(`${MAIL_API_URL}/api/v1/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      From: { Email: 'backend@example.test' },
      To: [{ Email: 'team@example.test' }],
      Subject: `New item: ${name}`,
      Text: `${name} was added.`,
    }),
  });
  if (!response.ok) throw new Error(`mail provider answered ${response.status}`);
}

async function route(request: IncomingMessage): Promise<[status: number, body: unknown]> {
  switch (`${request.method} ${request.url}`) {
    case 'GET /health':
      await database.query('SELECT 1');
      return [200, { status: 'ok', version: VERSION }];
    case 'GET /items':
      return [200, (await database.query('SELECT id, name FROM items ORDER BY id')).rows];
    case 'POST /items': {
      const { name } = await readJson(request);
      const { rows } = await database.query(
        'INSERT INTO items (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id, name',
        [name],
      );
      if (rows.length === 0) return [409, { error: 'item already exists' }];
      // The item is already stored, so a mail outage must not turn into a failed request.
      await sendMail(name).catch((error) => console.error('mail not sent:', error));
      return [201, rows[0]];
    }
    default:
      return [404, { error: 'not found' }];
  }
}

const server = createServer(async (request, response) => {
  const [status, body] = await route(request).catch((error): [number, unknown] => {
    console.error(error);
    return [500, { error: 'internal error' }];
  });
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
});

server.listen(3000, () => console.log(`backend ${VERSION} listening on 3000`));

// Node is PID 1 here and ignores SIGTERM by default, which makes every stop take 10 seconds.
process.on('SIGTERM', () => process.exit(0));
