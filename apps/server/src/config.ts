import { z } from 'zod';

const flag = (fallback: 'true' | 'false') => z.enum(['true', 'false']).default(fallback).transform((v) => v === 'true');
const blank = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (v === '' ? undefined : v), inner);
const splitOrigins = (v: string) => v.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);

const Env = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().default(3000),
  APP_ORIGIN: z.string().min(1).transform(splitOrigins),
  MCP_ALLOWED_ORIGINS: z.string().default('').transform(splitOrigins),
  MCP_URL: blank(z.url().optional()),
  APP_SECRET: z.string().min(32, 'must be at least 32 random characters'),
  GENIE_PROVIDER: z.enum(['gemini', 'scripted']).default('gemini'),
  GEMINI_API_KEY: blank(z.string().optional()),
  GEMINI_MODEL: blank(z.string().optional()),
  EVAL_TOKEN_ENABLED: flag('false'),
  RUN_WORKER: flag('true'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  LOG_LEVEL: z.string().default('info'),
});

export function loadConfig(env: NodeJS.ProcessEnv) {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only. Values may be secrets.
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  const e = parsed.data;
  return {
    production: e.NODE_ENV === 'production',
    databaseUrl: e.DATABASE_URL,
    port: e.PORT,
    origins: e.APP_ORIGIN,
    mcpOrigins: [...e.APP_ORIGIN, ...e.MCP_ALLOWED_ORIGINS],
    mcpUrl: e.MCP_URL ?? `http://127.0.0.1:${e.PORT}/mcp`,
    secret: e.APP_SECRET,
    provider: e.GENIE_PROVIDER,
    geminiKey: e.GEMINI_API_KEY,
    geminiModel: e.GEMINI_MODEL,
    evalTokens: e.EVAL_TOKEN_ENABLED,
    runWorker: e.RUN_WORKER,
    trustProxy: e.TRUST_PROXY,
    logLevel: e.LOG_LEVEL,
    webDir: undefined as string | undefined,
    eventPollMs: 1000,
  };
}
export type Config = ReturnType<typeof loadConfig>;
