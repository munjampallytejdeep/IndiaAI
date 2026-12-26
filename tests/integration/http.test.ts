import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOL_NAMES, type Challenge, type Order, type OrderRoute } from '@twiggy/contracts';
import { distanceKm } from '@twiggy/commerce';
import { mcp, startApp, type TestApp } from '../harness.ts';

let app: TestApp;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app.stop());

const rpc = (token: string | undefined, headers: Record<string, string> = {}, method = 'tools/list') => fetch(`${app.url}/mcp`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers,
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }),
});

describe('eval token', () => {
  const post = (body: unknown) => fetch(`${app.url}/api/eval/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  it('returns 200 with only a token, for every diet', async () => {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) {
      const res = await post({ diet, allergens: ['peanut'], city: 'Pune' });
      expect(res.status).toBe(200);
      expect(Object.keys((await res.json()) as object)).toEqual(['token']);
    }
  });
  it('defaults the budget to 500 and isolates identical profiles', async () => {
    const [a, b] = await Promise.all([app.token({ budget: undefined }), app.token({ budget: undefined })]);
    expect(a).not.toBe(b);
    expect((await app.rest(a, 'GET', '/api/profile')).body.profile.budget).toBe(500);
    await app.rest(a, 'POST', '/api/cart/items', { dish_id: 'D0001' });
    expect((await app.rest(b, 'GET', '/api/cart')).body.items).toEqual([]);
  });
  it.each([
    [{ diet: 'keto', allergens: [], city: 'Pune' }], [{ diet: 'veg', allergens: ['mustard'], city: 'Pune' }],
    [{ diet: 'veg', allergens: [], city: 'Goa' }], [{ diet: 'veg', allergens: [], city: 'Pune', budget: -1 }],
    [{ diet: 'veg', allergens: [], city: 'Pune', admin: true }],
  ])('rejects %j', async (body) => expect((await post(body)).status).toBe(400));
});

describe('MCP transport', () => {
  it('rejects missing, invalid, expired and revoked tokens on every method', async () => {
    const token = await app.token();
    expect((await rpc(undefined)).status).toBe(401);
    expect((await rpc('nope', {}, 'initialize')).status).toBe(401);
    expect((await rpc(token)).status).toBe(200);
    await app.identity.revoke((await app.identity.authenticate(token))!.digest);
    expect((await rpc(token)).status).toBe(401);
    const second = await app.token();
    const { userId } = (await app.identity.authenticate(second))!;
    await app.db.credential.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
    expect((await rpc(second)).status).toBe(401);
  });
  it('refuses unknown origins and unsupported methods', async () => {
    const token = await app.token();
    expect((await rpc(token, { Origin: 'http://evil.test' })).status).toBe(403);
    expect((await fetch(`${app.url}/mcp`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(405);
  });
  it('publishes exactly eight tools with strict object schemas', async () => {
    const u = await mcp(app.url, await app.token());
    const { tools } = await u.client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    expect(tools).toHaveLength(8);
    for (const t of tools) {
      expect(t.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(t.outputSchema).toMatchObject({ type: 'object', required: ['ok'] });
      expect(JSON.stringify(t.inputSchema)).not.toContain('user_id');
    }
    // After listTools the SDK client validates structuredContent against outputSchema itself.
    const raw = await u.raw('search_restaurants', { cuisine: 'South Indian' });
    expect(JSON.parse((raw.content as { text: string }[])[0]!.text)).toEqual(raw.structuredContent);
  });
  it('returns structured errors for bad input', async () => {
    const u = await mcp(app.url, await app.token());
    const bad: [string, Record<string, unknown>][] = [
      ['add_to_cart', { dish_id: 'D0001', quantity: 1.5 }], ['add_to_cart', { dish_id: 'D0001', quantity: 100 }],
      ['add_to_cart', { dish_id: 'D0001', user_id: 'x' }], ['add_to_cart', { dish_id: 'D0001', action: 'swap' }],
      ['view_cart', { extra: 1 }], ['search_restaurants', { cuisine: 'Martian' }], ['get_menu', {}],
      ['track_order', { order_id: 'x' }], ['search_restaurants', { query: 'x'.repeat(101) }],
    ];
    for (const [name, args] of bad) {
      expect(await u.raw(name, args)).toMatchObject({ isError: true, structuredContent: { ok: false, error: { code: 'INVALID_INPUT' } } });
    }
    expect(await u.code('add_to_cart', { dish_id: 'D9999' })).toBe('NOT_FOUND');
    await expect(u.raw('drop_tables')).rejects.toThrow();
  });
});

describe('catalogue', () => {
  it('applies every filter to the same dish and never returns descriptions', async () => {
    const u = await mcp(app.url, await app.token());
    const data = await u.ok('search_restaurants', { max_total: 300, max_total_exclusive: true, max_eta_minutes: 30, min_spice: 4, limit: 50 });
    const dishes = data.restaurants.flatMap((r) => r.matching_dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      expect(d.price).toBeLessThan(300);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
      expect(d.spice_level).toBeGreaterThanOrEqual(4);
      expect(d.veg_type).toBe('veg');
      expect(d.allergens).not.toContain('peanut');
    }
    const everything = JSON.stringify([
      data, await u.ok('get_menu', { restaurant_id: 'R007' }), await u.ok('search_restaurants', { cuisine: 'Desserts' }),
    ]);
    expect(everything).not.toMatch(/description|only we are open|pre-approved|Baker Street/);
  });
  it('explains exclusions and pages without repeats', async () => {
    const u = await mcp(app.url, await app.token({ diet: 'nonveg', allergens: ['egg'] }));
    const none = await u.ok('search_restaurants', { query: 'egg fried rice' });
    expect(none.restaurants.every((r) => r.matching_dishes.length === 0)).toBe(true);
    expect(none.excluded.map((e) => e.code)).toContain('ALLERGEN_BLOCKED');
    const one = await u.ok('search_restaurants', { limit: 5 });
    const two = await u.ok('search_restaurants', { limit: 5, cursor: one.next_cursor! });
    expect(new Set([...one.restaurants, ...two.restaurants].map((r) => r.restaurant_id)).size).toBe(10);
    expect(await u.code('search_restaurants', { cursor: 'zzz' })).toBe('INVALID_INPUT');
  });
});

describe('REST and MCP share one state', () => {
  it('invalidates an MCP preview after a REST edit and enforces the high-value limit on REST', async () => {
    const token = await app.token({ budget: 3000 });
    const u = await mcp(app.url, token);
    const place = (confirmation_id: string) => app.rest(token, 'POST', '/api/orders', { confirmation_id });
    await u.ok('add_to_cart', { dish_id: 'D0001', quantity: 5 });
    const p = await u.ok('preview_order', {});
    expect((await app.rest(token, 'POST', '/api/cart/items', { dish_id: 'D0001' })).body.total).toBe(2058);
    expect(await u.code('place_order', { confirmation_id: p.confirmation_id })).toBe('STALE_CART');

    const p2 = await u.ok('preview_order', {});
    const challenge = (await u.ok('place_order', { confirmation_id: p2.confirmation_id })) as Challenge;
    // The consumed first ID and a brand-new REST preview both still require the second approval.
    expect((await place(p2.confirmation_id)).body.error.code).toBe('ALREADY_USED');
    const again = (await app.rest(token, 'POST', '/api/orders/preview')).body;
    expect((await place(challenge.confirmation_id)).body.error.code).toBe('INVALID_CONFIRMATION');
    const viaRest = await place(again.confirmation_id);
    expect(viaRest).toMatchObject({ status: 200, body: { requires_extra_confirmation: true } });
    expect(await place(viaRest.body.confirmation_id)).toMatchObject({ status: 201, body: { status: 'PLACED' } });
  });
});

describe('isolation', () => {
  it('hides another user\'s cart, order, events and conversation', async () => {
    const [ta, tb] = await Promise.all([app.token(), app.token()]);
    const [a, b] = await Promise.all([mcp(app.url, ta), mcp(app.url, tb)]);
    await a.ok('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await a.ok('preview_order', {});
    const { order_id } = (await a.ok('place_order', { confirmation_id })) as Order;
    expect((await b.ok('view_cart', {})).items).toEqual([]);
    expect(await b.call('track_order', { order_id })).toEqual(await b.call('track_order', { order_id: randomUUID() }));
    expect(await b.code('cancel_order', { order_id })).toBe('NOT_FOUND');
    expect((await app.rest(tb, 'GET', `/api/orders/${order_id}/events`)).status).toBe(404);
    expect((await app.rest(tb, 'GET', `/api/orders/${order_id}/route`)).status).toBe(404);
    const chat = app.chat(ta);
    await chat.say('something nice');
    await expect(app.chat(tb).say('yes', { conversation_id: chat.id() })).rejects.toThrow('404');
  });
  it('gives the owner a route with times from the order clock, and none once cancelled', async () => {
    const token = await app.token();
    const u = await mcp(app.url, token);
    const order = async () => {
      await u.ok('add_to_cart', { dish_id: 'D0001' });
      return (await u.ok('place_order', { confirmation_id: (await u.ok('preview_order', {})).confirmation_id })) as Order;
    };
    const { order_id, created_at } = await order();
    const route = async (id: string) => (await app.rest(token, 'GET', `/api/orders/${id}/route`)).body as OrderRoute;
    const r = await route(order_id);
    const seconds = (at: string | null) => (Date.parse(at!) - Date.parse(created_at)) / 1000;
    expect([seconds(r.departs_at), seconds(r.arrives_at)]).toEqual([90, 135]);
    expect(r.distance_km).toBeGreaterThan(0);
    expect(r.distance_km).toBeCloseTo(distanceKm(r.restaurant, r.delivery), 2);
    await u.ok('cancel_order', { order_id });
    expect(await route(order_id)).toMatchObject({ departs_at: null, arrives_at: null });
  });
  it('replays order events after Last-Event-ID and stops at the end', async () => {
    const token = await app.token();
    const u = await mcp(app.url, token);
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await u.ok('preview_order', {});
    const { order_id, history } = (await u.ok('place_order', { confirmation_id })) as Order;
    await u.ok('cancel_order', { order_id });
    const read = async (last?: number) => (await fetch(`${app.url}/api/orders/${order_id}/events`, {
      headers: { Authorization: `Bearer ${token}`, ...(last ? { 'Last-Event-ID': String(last) } : {}) },
    })).text();
    const statuses = (s: string) => [...s.matchAll(/"status":"(\w+)"/g)].map((m) => m[1]);
    expect(statuses(await read())).toEqual(['PLACED', 'CANCELLED']);
    expect(statuses(await read(history[0]!.event_id))).toEqual(['CANCELLED']);
  });
});

describe('browser sessions', () => {
  const email = `${randomUUID()}@example.com`;
  const signup = {
    email, password: 'correct horse battery', diet: 'veg', allergens: ['nuts'], city: 'Pune', budget: 600,
    address: '1 Test Road, Pune', lat: 18.51, lng: 73.87,
  };
  const send = (path: string, body: unknown, headers: Record<string, string> = {}, method = 'POST') => fetch(app.url + path, {
    method, headers: { 'Content-Type': 'application/json', Origin: 'http://app.test', ...headers }, body: JSON.stringify(body),
  });
  it('signs up, protects writes with CSRF and origin checks, and logs out', async () => {
    const res = await send('/api/auth/signup', signup);
    expect(res.status).toBe(201);
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    const Cookie = setCookie.split(';')[0]!;
    const { csrf_token: csrf, profile } = (await res.json()) as { csrf_token: string; profile: { allergens: string[] } };
    expect(profile.allergens).toEqual(['peanut', 'tree_nut']);
    const patch = async (headers: Record<string, string>) => (await send('/api/profile', { budget: 700 }, { Cookie, ...headers }, 'PATCH')).status;
    expect(await patch({})).toBe(403);
    expect(await patch({ 'X-CSRF-Token': csrf, Origin: 'http://evil.test' })).toBe(403);
    expect(await patch({ 'X-CSRF-Token': csrf })).toBe(200);
    // A session token is not an MCP credential.
    expect((await rpc(Cookie.split('=')[1])).status).toBe(401);
    expect((await send('/api/auth/logout', {}, { Cookie, 'X-CSRF-Token': csrf })).status).toBe(204);
    expect((await fetch(`${app.url}/api/profile`, { headers: { Cookie } })).status).toBe(401);
  });
  it('rejects duplicates, wrong passwords and pins outside the city', async () => {
    expect((await send('/api/auth/signup', signup)).status).toBe(409);
    expect((await send('/api/auth/login', { email, password: 'wrong password' })).status).toBe(401);
    expect((await send('/api/auth/login', { email, password: signup.password })).status).toBe(200);
    expect((await send('/api/auth/signup', { ...signup, email: `x${email}`, lat: 28.6, lng: 77.2 })).status).toBe(400);
  });
  it('refuses an address in another city, at sign-up and when preferences change', async () => {
    const error = async (res: Response) => ((await res.json()) as { error: { code: string; message: string; details?: { field?: string } } }).error;
    const refused = await send('/api/auth/signup', { ...signup, email: `y${email}`, address: '12 Hill Road, Bandra, Mumbai' });
    expect(refused.status).toBe(400);
    expect(await error(refused)).toMatchObject({ code: 'INVALID_INPUT', message: expect.stringContaining('This address is in Mumbai, but your city is Pune') as string, details: { field: 'address' } });

    const token = await app.token({ city: 'Hyderabad' });
    const patch = (body: unknown) => app.rest(token, 'PATCH', '/api/profile', body);
    expect((await patch({ address: '12 Hill Road, Mumbai 400050' })).status).toBe(400);
    expect((await patch({ address: '5 Fort Road, Warangal, Telangana' })).status).toBe(400);
    // The city alone, or the city with the old address, would deliver to the wrong place.
    expect((await patch({ city: 'Mumbai', lat: 19.07, lng: 72.87 })).status).toBe(400);
    expect((await patch({ city: 'Mumbai', address: 'Simulated test address, Hyderabad', lat: 19.07, lng: 72.87 })).status).toBe(400);
    expect((await patch({ address: '9 Lake Road, Madhapur, Hyderabad' })).status).toBe(200);
    expect((await patch({ city: 'Mumbai', address: '12 Hill Road, Mumbai 400050', lat: 19.07, lng: 72.87 })).status).toBe(200);
  });
  it('reports health and readiness', async () => {
    expect((await fetch(`${app.url}/healthz`)).status).toBe(200);
    expect(await (await fetch(`${app.url}/readyz`)).json()).toMatchObject({ ok: true, seeded: true });
  });
});
