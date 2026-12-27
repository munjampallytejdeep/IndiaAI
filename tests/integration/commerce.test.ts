import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Challenge, Order } from '@twiggy/contracts';
import { syntheticRestaurant } from '../fixtures.ts';
import { mcp, startApp, type TestApp } from '../harness.ts';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
  await syntheticRestaurant(app.db, 'TC', { exact: 2000, above: 2001, moving: 100, closing: 100 });
});
afterAll(() => app.stop());

const user = async (p: Parameters<TestApp['token']>[0] = {}) => {
  const token = await app.token(p);
  return { token, ...(await mcp(app.url, token)) };
};
const orderCount = async (token: string) => app.db.order.count({ where: { userId: (await app.identity.authenticate(token))!.userId } });

describe('an account that already holds an address in another city', () => {
  it('cannot preview or place an order until the address is corrected', async () => {
    const u = await user();
    const { userId } = (await app.identity.authenticate(u.token))!;
    const save = (address: string) => app.db.profile.update({ where: { userId }, data: { address } });
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await u.ok('preview_order', {});
    await save('12 Hill Road, Mumbai 400050');
    expect(await u.code('place_order', { confirmation_id })).toBe('CITY_MISMATCH');
    expect(await u.code('preview_order', {})).toBe('CITY_MISMATCH');
    expect(await orderCount(u.token)).toBe(0);

    expect((await app.rest(u.token, 'PATCH', '/api/profile', { address: '7 Lake Road, Koramangala, Bengaluru' })).status).toBe(200);
    const next = await u.ok('preview_order', {});
    await u.ok('place_order', { confirmation_id: next.confirmation_id });
    const order = await app.db.order.findFirstOrThrow({ where: { userId } });
    expect(order).toMatchObject({ deliveryCity: 'Bengaluru', deliveryAddress: '7 Lake Road, Koramangala, Bengaluru' });
  });
});

describe('payment after delivery', () => {
  const placed = async () => {
    const u = await user();
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await u.ok('preview_order', {});
    const order = (await u.ok('place_order', { confirmation_id })) as Order;
    const pay = (method: unknown, token = u.token) => app.rest(token, 'POST', `/api/orders/${order.order_id}/pay`, { method });
    return { u, order, pay };
  };
  const deliver = async (id: string) => { app.clock.advance(140); for (let i = 0; i < 4; i += 1) await app.commerce.advanceOrders(id); };

  it('is refused before delivery, taken once afterwards and shown to the owner', async () => {
    const { u, order, pay } = await placed();
    expect(order.payment).toEqual({ status: 'not_due', method: null, reference: null, paid_at: null });
    expect((await pay('upi')).status).toBe(409);
    await deliver(order.order_id);
    expect(((await u.ok('track_order', { order_id: order.order_id })) as Order).payment.status).toBe('due');

    const first = await pay('cash');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'DELIVERED', total: 343, payment: { status: 'paid', method: 'cash', reference: expect.stringMatching(/^TG-[0-9A-F]{8}$/) as string } });
    // A second press, or two at once, never pays twice or changes the method.
    const again = await Promise.all([pay('upi'), pay('card')]);
    for (const r of again) expect(r.body.payment).toEqual(first.body.payment);
  });
  it('refuses other customers, unknown methods, card details and cancelled orders', async () => {
    const { u, order, pay } = await placed();
    expect((await pay('upi', (await user()).token)).status).toBe(404);
    expect((await pay('cheque')).status).toBe(400);
    expect((await app.rest(u.token, 'POST', `/api/orders/${order.order_id}/pay`, { method: 'card', card_number: '4111111111111111' })).status).toBe(400);
    await u.ok('cancel_order', { order_id: order.order_id });
    expect((await pay('upi')).body.error.message).toMatch(/nothing to pay/);
  });
});

describe('eligibility on real rows', () => {
  it('blocks D0010 for peanut and D0002 for diet, leaving the cart empty', async () => {
    const u = await user();
    expect(await u.code('add_to_cart', { dish_id: 'D0010' })).toBe('ALLERGEN_BLOCKED');
    expect(await u.code('add_to_cart', { dish_id: 'D0002' })).toBe('DIET_BLOCKED');
    expect(await u.ok('view_cart', {})).toMatchObject({ items: [], version: 1, total: 0 });
  });
  it('blocks D0001 for a Jain profile', async () => {
    expect(await (await user({ diet: 'jain' })).code('add_to_cart', { dish_id: 'D0001' })).toBe('DIET_BLOCKED');
  });
  it('refuses every dish of a closed restaurant', async () => {
    const u = await user({ diet: 'nonveg', allergens: [], budget: 5000 });
    const menu = await u.ok('get_menu', { restaurant_id: 'R013' });
    expect(menu.is_open).toBe(false);
    expect(menu.dishes.every((d) => !d.eligibility.eligible)).toBe(true);
    expect(await u.code('add_to_cart', { dish_id: menu.dishes[0]!.dish_id })).toBe('CLOSED');
  });
  it('refuses delivery from another city', async () => {
    expect(await (await user({ city: 'Mumbai' })).code('add_to_cart', { dish_id: 'D0001' })).toBe('CITY_MISMATCH');
  });
  it('rejects 2 x D0001 over 500 and keeps the cart version', async () => {
    const u = await user();
    const before = await u.ok('add_to_cart', { dish_id: 'D0001' });
    const r = await u.call('add_to_cart', { dish_id: 'D0001' });
    expect(r).toMatchObject({ ok: false, error: { code: 'OVER_BUDGET', details: { projected_total: 686, limit: 500 } } });
    expect(await u.ok('view_cart', {})).toEqual(before);
  });
});

describe('cart edits', () => {
  it('sets, removes, swaps and refuses a second restaurant', async () => {
    const u = await user({ budget: 3000 });
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    expect((await u.ok('add_to_cart', { dish_id: 'D0001', quantity: 3, action: 'set' })).total).toBe(1029);
    expect(await u.code('add_to_cart', { dish_id: 'TC_moving' })).toBe('RESTAURANT_CONFLICT');
    const swapped = await u.ok('add_to_cart', { action: 'swap', dish_id: 'D0013', replace_dish_id: 'D0001' });
    expect(swapped.items).toMatchObject([{ dish_id: 'D0013', quantity: 3 }]);
    const empty = await u.ok('add_to_cart', { action: 'remove', dish_id: 'D0013' });
    expect(empty).toMatchObject({ items: [], restaurant_id: null });
  });
  it('keeps the old line when a swap is blocked', async () => {
    const u = await user();
    const before = await u.ok('add_to_cart', { dish_id: 'D0001' });
    expect(await u.code('add_to_cart', { action: 'swap', dish_id: 'D0010', replace_dish_id: 'D0001' })).toBe('ALLERGEN_BLOCKED');
    expect(await u.ok('view_cart', {})).toEqual(before);
  });
  it('rejects a stale expected_version', async () => {
    const u = await user();
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    expect(await u.code('add_to_cart', { dish_id: 'D0001', action: 'set', quantity: 1, expected_version: 1 })).toBe('STALE_CART');
  });
  it('keeps meal limits through later edits', async () => {
    const u = await user({ budget: 3000 });
    await u.ok('add_to_cart', { dish_id: 'D0001', constraints: { max_total: 400, exclude_allergens: ['gluten'] } });
    expect(await u.code('add_to_cart', { dish_id: 'D0001' })).toBe('OVER_BUDGET');
    expect(await u.code('add_to_cart', { dish_id: 'D0001', constraints: { max_total: 900 } })).toBe('CONSTRAINT_RELAXATION');
    expect(await u.code('add_to_cart', { action: 'swap', dish_id: 'D0003', replace_dish_id: 'D0001' })).toBe('ALLERGEN_BLOCKED');
  });
});

describe('checkout', () => {
  it('previews, places once and refuses replay', async () => {
    const u = await user();
    expect(await u.code('preview_order', {})).toBe('EMPTY_CART');
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    const p = await u.ok('preview_order', {});
    expect(p).toMatchObject({ requires_extra_confirmation: false, cart: { total: 343 } });
    const order = (await u.ok('place_order', { confirmation_id: p.confirmation_id })) as Order;
    expect(order).toMatchObject({ status: 'PLACED', total: 343 });
    expect(await u.call('place_order', { confirmation_id: p.confirmation_id })).toMatchObject({
      ok: false, error: { code: 'ALREADY_USED', details: { order_id: order.order_id } },
    });
    expect((await u.ok('view_cart', {})).items).toEqual([]);
    expect(await orderCount(u.token)).toBe(1);
  });
  it('creates exactly one order from concurrent placements', async () => {
    const u = await user();
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await u.ok('preview_order', {});
    const codes = await Promise.all(Array.from({ length: 6 }, () => u.code('place_order', { confirmation_id })));
    expect(codes.filter((c) => c === 'OK')).toHaveLength(1);
    expect(codes.filter((c) => c === 'ALREADY_USED')).toHaveLength(5);
    expect(await orderCount(u.token)).toBe(1);
  });
  it('needs two distinct approvals for 6 x D0001', async () => {
    const u = await user({ budget: 3000 });
    await u.ok('add_to_cart', { dish_id: 'D0001', quantity: 6 });
    const p = await u.ok('preview_order', {});
    expect(p).toMatchObject({ requires_extra_confirmation: true, cart: { total: 2058 } });
    const challenge = (await u.ok('place_order', { confirmation_id: p.confirmation_id })) as Challenge;
    expect(challenge).toMatchObject({ requires_extra_confirmation: true, cart: { total: 2058 } });
    expect(await orderCount(u.token)).toBe(0);
    expect(await u.code('place_order', { confirmation_id: p.confirmation_id })).toBe('ALREADY_USED');
    expect(await orderCount(u.token)).toBe(0);
    expect(await u.ok('place_order', { confirmation_id: challenge.confirmation_id })).toMatchObject({ status: 'PLACED' });
    expect(await orderCount(u.token)).toBe(1);
  });
  it.each([['TC_exact', false], ['TC_above', true]] as const)('high-value boundary: %s challenged=%s', async (dish_id, challenged) => {
    const u = await user({ budget: 5000 });
    await u.ok('add_to_cart', { dish_id });
    const p = await u.ok('preview_order', {});
    expect(p.requires_extra_confirmation).toBe(challenged);
    const r = await u.ok('place_order', { confirmation_id: p.confirmation_id });
    expect('order_id' in r).toBe(!challenged);
  });
  it('rejects missing, invented, foreign, superseded and expired confirmations', async () => {
    const [a, b] = await Promise.all([user(), user()]);
    await a.ok('add_to_cart', { dish_id: 'D0001' });
    await b.ok('add_to_cart', { dish_id: 'D0001' });
    const first = await a.ok('preview_order', {});
    expect(await a.code('place_order', {} as never)).toBe('INVALID_INPUT');
    expect(await a.code('place_order', { confirmation_id: 'invented' })).toBe('INVALID_CONFIRMATION');
    expect(await b.code('place_order', { confirmation_id: first.confirmation_id })).toBe('INVALID_CONFIRMATION');
    const second = await a.ok('preview_order', {});
    expect(await a.code('place_order', { confirmation_id: first.confirmation_id })).toBe('INVALID_CONFIRMATION');
    app.clock.advance(301);
    expect(await a.call('place_order', { confirmation_id: second.confirmation_id })).toMatchObject({
      error: { code: 'INVALID_CONFIRMATION', details: { reason: 'expired' } },
    });
    expect(await orderCount(a.token)).toBe(0);
    expect(await orderCount(b.token)).toBe(0);
  });
  it('rejects a preview after the price, availability, address, diet or cart changes', async () => {
    const attempt = async (dish_id: string, change: (token: string) => Promise<unknown>) => {
      const u = await user();
      await u.ok('add_to_cart', { dish_id });
      const { confirmation_id } = await u.ok('preview_order', {});
      await change(u.token);
      const code = await u.code('place_order', { confirmation_id });
      expect(await orderCount(u.token)).toBe(0);
      return code;
    };
    const setOpen = (isOpen: boolean) => app.db.restaurant.update({ where: { id: 'TC_R' }, data: { isOpen } });
    expect(await attempt('TC_moving', () => app.db.dish.update({ where: { id: 'TC_moving' }, data: { pricePaise: 11_000 } }))).toBe('STALE_CART');
    expect(await attempt('D0001', (t) => app.rest(t, 'PATCH', '/api/profile', { address: '12 New Street, Bengaluru' }))).toBe('STALE_CART');
    expect(await attempt('D0001', (t) => app.rest(t, 'PATCH', '/api/profile', { diet: 'jain' }))).toBe('STALE_CART');
    expect(await attempt('D0001', (t) => app.rest(t, 'POST', '/api/cart/items', { dish_id: 'D0001', action: 'set', quantity: 1 }))).toBe('STALE_CART');
    expect(await attempt('TC_closing', () => setOpen(false))).toBe('CLOSED');
    await setOpen(true);
  });
});

describe('order lifecycle', () => {
  const placed = async () => {
    const u = await user();
    await u.ok('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await u.ok('preview_order', {});
    return { u, order: (await u.ok('place_order', { confirmation_id })) as Order };
  };
  it('advances on schedule and drains overdue steps in order', async () => {
    const { u, order } = await placed();
    expect(await app.commerce.advanceOrders(order.order_id)).toBe(0);
    app.clock.advance(16);
    expect(await app.commerce.advanceOrders(order.order_id)).toBe(1);
    app.clock.advance(200);
    while (await app.commerce.advanceOrders(order.order_id));
    const done = await u.ok('track_order', { order_id: order.order_id });
    expect(done.history.map((h) => h.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect(await u.code('cancel_order', { order_id: order.order_id })).toBe('TOO_LATE_TO_CANCEL');
  });
  it('cancels before preparation and then stays cancelled', async () => {
    const { u, order } = await placed();
    expect((await u.ok('cancel_order', { order_id: order.order_id })).status).toBe('CANCELLED');
    app.clock.advance(500);
    expect(await app.commerce.advanceOrders(order.order_id)).toBe(0);
  });
  it('resolves a cancellation racing preparation to one consistent outcome', async () => {
    for (let i = 0; i < 5; i += 1) {
      const { u, order } = await placed();
      app.clock.advance(16);
      await app.commerce.advanceOrders(order.order_id);
      app.clock.advance(30);
      const [code] = await Promise.all([u.code('cancel_order', { order_id: order.order_id }), app.commerce.advanceOrders(order.order_id)]);
      const { status, history } = await u.ok('track_order', { order_id: order.order_id });
      expect(status).toBe(code === 'OK' ? 'CANCELLED' : 'PREPARING');
      expect(history.map((h) => h.status)).toEqual(['PLACED', 'ACCEPTED', status]);
      await u.close();
    }
  });
});
