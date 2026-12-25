/**
 * The README Inspector journey, run by the official SDK client against a live server.
 * BASE_URL=https://example.com npm run test:mcp targets a deployment. No model key needed.
 */
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
let steps = 0;
const step = (text: string) => { steps += 1; console.log(`ok ${steps} - ${text}`); };

async function connect(budget = 500) {
  const res = await fetch(`${base}/api/eval/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget }),
  }).catch(() => { throw new Error(`No server at ${base}. Start it with npm run dev, or set BASE_URL.`); });
  assert.equal(res.status, 200, 'eval token must return HTTP 200');
  const body = (await res.json()) as { token: string };
  assert.deepEqual(Object.keys(body), ['token']);
  const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${body.token}` } },
  }));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => (await client.callTool({ name, arguments: args })).structuredContent;
  const ok = async (name: string, args?: Record<string, unknown>): Promise<Json> => {
    const r = await call(name, args);
    assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  const fails = async (code: string, name: string, args?: Record<string, unknown>) => assert.equal((await call(name, args)).error?.code, code, `${name} should fail with ${code}`);
  return { client, ok, fails };
}

const denied = await fetch(`${base}/mcp`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
}).catch(() => { throw new Error(`No server at ${base}. Start it with npm run dev, or set BASE_URL.`); });
assert.equal(denied.status, 401);
step('requests without a token get HTTP 401');

const [a, b] = await Promise.all([connect(), connect(3000)]);
const { tools } = await a.client.listTools();
assert.deepEqual(tools.map((t) => t.name).sort(), [
  'add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart',
]);
assert.ok(tools.every((t) => t.inputSchema.type === 'object' && t.outputSchema?.type === 'object'));
step('eight tools with input and output schemas');

const found = await a.ok('search_restaurants', { cuisine: 'South Indian' });
assert.ok(found.restaurants.length > 0 && found.restaurants.every((r: Json) => r.cuisine === 'South Indian'));
const menu = await a.ok('get_menu', { restaurant_id: 'R001' });
assert.equal(menu.dishes.length, 25);
assert.equal(menu.dishes[0].dish_id, 'D0001');
assert.equal(menu.dishes[0].price, 343);
step('search and R001 menu, D0001 at 343');

await a.fails('ALLERGEN_BLOCKED', 'add_to_cart', { dish_id: 'D0010' });
await a.fails('DIET_BLOCKED', 'add_to_cart', { dish_id: 'D0002' });
assert.equal((await a.ok('view_cart')).items.length, 0);
step('peanut and diet blocks leave the cart empty');

await a.ok('add_to_cart', { dish_id: 'D0001', quantity: 1 });
await a.fails('OVER_BUDGET', 'add_to_cart', { dish_id: 'D0001' });
assert.equal((await b.ok('view_cart')).items.length, 0);
const preview = await a.ok('preview_order');
assert.equal(preview.cart.total, 343);
assert.ok(preview.cart.eta_minutes > 0 && preview.confirmation_id);
await b.fails('INVALID_CONFIRMATION', 'place_order', { confirmation_id: preview.confirmation_id });
step('preview of 343 with ETA; another user cannot use it');

const order = await a.ok('place_order', { confirmation_id: preview.confirmation_id });
assert.equal(order.status, 'PLACED');
await a.fails('ALREADY_USED', 'place_order', { confirmation_id: preview.confirmation_id });
assert.equal((await a.ok('track_order', { order_id: order.order_id })).total, 343);
await b.fails('NOT_FOUND', 'track_order', { order_id: order.order_id });
assert.equal((await a.ok('cancel_order', { order_id: order.order_id })).status, 'CANCELLED');
step('one order placed, replay refused, tracked, cancelled');

await b.ok('add_to_cart', { dish_id: 'D0001', quantity: 6 });
const big = await b.ok('preview_order');
assert.equal(big.requires_extra_confirmation, true);
const challenge = await b.ok('place_order', { confirmation_id: big.confirmation_id });
assert.equal(challenge.order_id, undefined);
assert.equal(challenge.cart.total, 2058);
const second = await b.ok('place_order', { confirmation_id: challenge.confirmation_id });
assert.equal(second.total, 2058);
await b.ok('cancel_order', { order_id: second.order_id });
step('2,058 needs two approvals');

await Promise.all([a.client.close(), b.client.close()]);
console.log(`\nAll ${steps} MCP checks passed against ${base}`);
