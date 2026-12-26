import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config as loadEnv } from 'dotenv';
import { pino } from 'pino';
import type { ChatEvent, EvalProfile, ToolInput, ToolName, ToolResult } from '@twiggy/contracts';
import { tokens, type Clock } from '@twiggy/commerce';
import { createDb, type Db } from '@twiggy/db';
import { loadConfig } from '../apps/server/src/config.ts';
import { scriptedInterpreter, type Interpreter } from '../apps/server/src/genie/interpreter.ts';
import { createApp } from '../apps/server/src/http/app.ts';

export class FakeClock implements Clock {
  private offset = 0;
  now() { return new Date(Date.now() + this.offset); }
  advance(seconds: number) { this.offset += seconds * 1000; }
}

export async function startApp(overrides: { interpreter?: Interpreter } = {}) {
  loadEnv({ quiet: true });
  const db: Db = createDb(process.env.TEST_DATABASE_URL!, 12);
  const clock = new FakeClock();
  const config = {
    ...loadConfig({ DATABASE_URL: 'unused', APP_ORIGIN: 'http://app.test', APP_SECRET: 'test-only-secret-test-only-secret', EVAL_TOKEN_ENABLED: 'true' }),
    eventPollMs: 50,
  };
  let vocab: Promise<Set<string>> | undefined;
  const interpreter = overrides.interpreter ?? scriptedInterpreter(() => (vocab ??= db.dish.findMany({ where: { id: { startsWith: 'D' } }, select: { name: true }, distinct: ['name'] })
    .then((rows) => new Set(rows.flatMap((r) => tokens(r.name))))));
  const { app, commerce, identity } = createApp({ db, config, log: pino({ level: 'silent' }), interpreter, clock });
  const server = await new Promise<Server>((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  config.mcpUrl = `${url}/mcp`;

  const token = async (p: Partial<EvalProfile> = {}) => {
    const res = await fetch(`${url}/api/eval/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500, ...p }),
    });
    if (res.status !== 200) throw new Error(`token: ${res.status}`);
    return ((await res.json()) as { token: string }).token;
  };
  const rest = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(url + path, {
      method, headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await db.$disconnect();
  };
  return { db, clock, url, commerce, identity, token, rest, stop, chat: (bearer: string) => chatSession(url, bearer) };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;

export async function mcp(url: string, bearer: string) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }));
  const raw = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  const call = async <T extends ToolName>(name: T, args: ToolInput<T>) =>
    (await raw(name, args as Record<string, unknown>)).structuredContent as ToolResult<T>;
  const ok = async <T extends ToolName>(name: T, args: ToolInput<T>) => {
    const r = await call(name, args);
    if (!r.ok) throw new Error(`${name}: ${r.error.code} ${r.error.message}`);
    return r.data;
  };
  const code = async <T extends ToolName>(name: T, args: ToolInput<T>) => {
    const r = await call(name, args);
    return r.ok ? 'OK' : r.error.code;
  };
  return { client, raw, call, ok, code, close: () => client.close() };
}

export function parseSse(text: string): ChatEvent[] {
  return text.split('\n\n').flatMap((block) => {
    const data = block.split('\n').find((l) => l.startsWith('data: '));
    return data ? [JSON.parse(data.slice(6)) as ChatEvent] : [];
  });
}

export function chatSession(url: string, bearer: string) {
  let conversation: string | undefined;
  const post = async (body: Record<string, unknown>) => {
    const res = await fetch(`${url}/api/chat`, {
      method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ turn_id: randomUUID(), ...(conversation ? { conversation_id: conversation } : {}), ...body }),
    });
    if (!res.ok) throw new Error(`chat ${res.status}: ${await res.text()}`);
    const events = parseSse(await res.text());
    const find = <T extends ChatEvent['type']>(type: T) => events.filter((e): e is Extract<ChatEvent, { type: T }> => e.type === type);
    conversation = find('conversation')[0]?.conversation_id ?? conversation;
    return {
      events,
      text: find('text').map((e) => e.text).join('\n'),
      tools: find('tool_end').map((e) => e.tool),
      preview: find('preview').at(-1)?.preview,
      order: find('order').at(-1)?.order,
      orders: find('order').map((e) => e.order),
      cart: find('cart').at(-1)?.cart,
      errors: find('error'),
      phase: find('done')[0]?.phase,
    };
  };
  return {
    say: (message: string, extra: Record<string, unknown> = {}) => post({ message, ...extra }),
    press: (type: 'confirm' | 'decline' | 'auto', display_id: string) => post({ action: { type, display_id } }),
    id: () => conversation,
  };
}