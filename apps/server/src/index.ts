import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { pino } from 'pino';
import { tokens } from '@twiggy/commerce';
import { createDb } from '@twiggy/db';
import { loadConfig } from './config.ts';
import { geminiInterpreter } from './genie/gemini.ts';
import { scriptedInterpreter } from './genie/interpreter.ts';
import { createApp } from './http/app.ts';
import { startSimulator } from './worker/simulator.ts';

loadEnv({ quiet: true });
const serverless = process.env.VERCEL === '1';
const origin = process.env.APP_ORIGIN?.split(',')[0]?.trim().replace(/\/$/, '');
const config = loadConfig(serverless ? {
  ...process.env,
  NODE_ENV: 'production',
  RUN_WORKER: 'false',
  MCP_URL: process.env.MCP_URL || (origin && `${origin}/mcp`),
} : process.env);
const log = pino({ level: config.logLevel, redact: ['*.authorization', '*.cookie', '*.token', '*.password', '*.address'] });
const db = createDb(config.databaseUrl);

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = [path.join(here, '../../web/dist')].find((d) => existsSync(path.join(d, 'index.html')));

let vocabulary: Promise<Set<string>> | undefined;
const interpreter = config.provider === 'scripted'
  ? scriptedInterpreter(() => (vocabulary ??= db.dish.findMany({ select: { name: true }, distinct: ['name'] })
    .then((rows) => new Set(rows.flatMap((r) => tokens(r.name))))))
  : geminiInterpreter(config.geminiKey, config.geminiModel);

const { app, commerce } = createApp({ db, config: { ...config, webDir }, log, interpreter });
export default app;

function listen() {
  const stopWorker = config.runWorker ? startSimulator(commerce, log) : async () => {};
  const server = app.listen(config.port, () => {
    log.info({ port: config.port, model: interpreter.model, provider: interpreter.provider, modelReady: interpreter.ready }, 'listening');
  });

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeAllConnections();
    await stopWorker();
    await db.$disconnect();
    process.exit(0);
  }
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

if (!serverless) listen();
