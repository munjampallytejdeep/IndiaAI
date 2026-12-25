/**
 * Real PostgreSQL without Docker, for machines that cannot run Compose. Stop with Ctrl+C.
 * Data lives outside the repository so file-sync tools do not lock it.
 */
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const base = process.env.LOCAL_PG_DIR
  ?? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.local', 'share'), 'twiggy-genie', 'pg18');
const port = Number(process.env.LOCAL_PG_PORT ?? 5433);
mkdirSync(path.dirname(base), { recursive: true });

const pg = new EmbeddedPostgres({
  databaseDir: base,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
  onLog: () => {},
  onError: (e) => console.error(String(e)),
});
if (!existsSync(path.join(base, 'PG_VERSION'))) await pg.initialise();
await pg.start();
const client = pg.getPgClient();
await client.connect();
for (const name of ['twiggy', 'twiggy_test']) {
  const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!found.rowCount) await client.query(`CREATE DATABASE ${name}`);
}
await client.end();
console.log(`PostgreSQL ready on 127.0.0.1:${port} (databases twiggy and twiggy_test)`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void pg.stop().finally(() => process.exit(0)));
}
setInterval(() => {}, 1 << 30);
