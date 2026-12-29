import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const directory = new URL('../migrations/', import.meta.url);
const client = new pg.Client();
await client.connect();

try {
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)');
  const { rows } = await client.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((row) => row.name));
  const files = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();

  // The database came from a branch this code does not know. Going forward would hide that.
  const unknown = [...applied].filter((name) => !files.includes(name));
  if (unknown.length > 0) {
    throw new Error(`Database has migrations this code lacks: ${unknown.join(', ')}. Run "sandbox reset".`);
  }

  for (const file of files.filter((name) => !applied.has(name))) {
    await client.query('BEGIN');
    await client.query(await readFile(new URL(file, directory), 'utf8'));
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    await client.query('COMMIT');
    console.log(`applied ${file}`);
  }
  console.log('database is up to date');
} finally {
  await client.end();
}
