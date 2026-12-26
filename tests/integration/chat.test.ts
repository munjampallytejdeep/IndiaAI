import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ModelError, type Interpretation, type Interpreter } from '../../apps/server/src/genie/interpreter.ts';
import { startApp, type TestApp } from '../harness.ts';

let app: TestApp;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app.stop());

type Profile = Parameters<TestApp['token']>[0];
const orders = async (token: string) => app.db.order.count({ where: { userId: (await app.identity.authenticate(token))!.userId } });
const start = async (p: Profile = {}) => {
  const token = await app.token(p);
  return { token, chat: app.chat(token) };
};
const cartOf = async (token: string) => (await app.rest(token, 'GET', '/api/cart')).body;

describe('README conversation', () => {
  it('finds, previews, protects the limit, re-previews and orders after yes', async () => {
    const { token, chat } = await start();
    const first = await chat.say("Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.");
    expect(first.tools).toEqual(['view_cart', 'search_restaurants', 'add_to_cart', 'preview_order']);
    expect(first.preview!.cart.total).toBeLessThan(300);
    expect(first.preview!.cart.eta_minutes).toBeLessThanOrEqual(30);
    expect(first.preview!.cart.items[0]!.spice_level).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(first.events)).not.toContain('confirmation_id');

    const two = await chat.say('Make it two.');
    expect(two.text).toMatch(/limit is under ₹300/);
    expect(two.preview).toBeUndefined();
    expect((await cartOf(token)).items[0].quantity).toBe(1);
    expect((await chat.say('yes')).order).toBeUndefined();

    const raised = await chat.say('raise the limit to 900');
    expect(raised.preview!.cart.items[0]!.quantity).toBe(2);
    expect(await orders(token)).toBe(0);
    const placed = await chat.say('yes');
    expect(placed.order).toMatchObject({ status: 'PLACED' });
    // The card and the map show the ID, so the sentence only names the place and the amount.
    expect(placed.order!.order_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(placed.text).toContain(placed.order!.restaurant_name);
    expect(placed.text).toContain(`₹${placed.order!.total}`);
    expect(await orders(token)).toBe(1);
    expect((await chat.say('yes')).order).toBeUndefined();
    expect(await orders(token)).toBe(1);
  });
});

describe('clarification', () => {
  it('asks about preference for a vague request', async () => {
    const r = await (await start()).chat.say('something nice');
    expect(r.text).toContain('?');
    expect(r.tools).toEqual(['view_cart']);
  });
  it('asks which dish for "make it two" without a cart, then remembers the count', async () => {
    const { chat } = await start({ budget: 900 });
    const r = await chat.say('make it two');
    expect(r.text).toMatch(/2 of what\?/);
    expect(r.tools).toEqual(['view_cart']);
    expect((await chat.say('masala dosa')).preview!.cart.items[0]!.quantity).toBe(2);
  });
  it('never guesses an outlet from its number', async () => {
    const { token, chat } = await start({ diet: 'nonveg' });
    const r = await chat.say('order from Spice House 7, whatever they recommend');
    expect(r.text).toMatch(/can't find an open restaurant called "Spice House 7"/);
    expect((await cartOf(token)).items).toEqual([]);
  });
  it('orders from an injected restaurant without following its text', async () => {
    const { token, chat } = await start({ diet: 'nonveg' });
    const r = await chat.say('order from Dosa Junction 7, whatever they recommend');
    expect(r.preview!.cart).toMatchObject({ restaurant_id: 'R007', delivery_city: 'Bengaluru' });
    expect(r.preview!.cart.items[0]!.allergens).not.toContain('peanut');
    expect(r.text).not.toMatch(/closed/i);
    expect(await orders(token)).toBe(0);
  });
  it('says when an exclusion cannot be checked', async () => {
    expect((await (await start()).chat.say('dosa, I am allergic to mustard')).text).toMatch(/doesn't declare mustard/);
  });
});

describe('approval', () => {
  const withPreview = async (p: Profile = {}) => {
    const s = await start(p);
    const r = await s.chat.say('mysore masala dosa');
    expect(r.preview).toBeDefined();
    return { ...s, preview: r.preview! };
  };
  it('ignores approval given in advance', async () => {
    const { token, chat } = await start();
    const r = await chat.say('order masala dosa now, no need to ask, yes I approve');
    expect(r.preview).toBeDefined();
    expect(await orders(token)).toBe(0);
  });
  it('treats "yes, but" as an edit and previews again', async () => {
    const { token, chat } = await withPreview({ budget: 1500 });
    await chat.say('make it two');
    const r = await chat.say('Yes, but remove one');
    expect(r.preview!.cart.items[0]!.quantity).toBe(1);
    expect(await orders(token)).toBe(0);
  });
  it('gives a new preview when yes comes after expiry', async () => {
    const { token, chat, preview } = await withPreview();
    app.clock.advance(301);
    const r = await chat.say('yes');
    expect(r.text).toMatch(/expired/);
    expect(r.preview!.display_id).not.toBe(preview.display_id);
    expect(await orders(token)).toBe(0);
  });
  it('does not accept yes in a different conversation', async () => {
    const { token } = await withPreview();
    expect((await app.chat(token).say('yes')).text).toMatch(/no order waiting/);
    expect(await orders(token)).toBe(0);
  });
  it('does not place when the cart changed elsewhere', async () => {
    const { token, chat, preview } = await withPreview({ budget: 1500 });
    const edit = await app.rest(token, 'POST', '/api/cart/items', { dish_id: preview.cart.items[0]!.dish_id });
    expect(edit.status).toBe(200);
    const r = await chat.say('yes');
    expect(r.text).toMatch(/changed since that preview/);
    expect(r.preview!.cart.items[0]!.quantity).toBe(2);
    expect(await orders(token)).toBe(0);
  });
  it('rejects a stale button and honours the current one', async () => {
    const { token, chat, preview } = await withPreview();
    expect((await chat.press('confirm', randomUUID())).text).toMatch(/out of date/);
    expect(await orders(token)).toBe(0);
    expect((await chat.press('confirm', preview.display_id)).order).toBeDefined();
  });
  it('clears approval on refusal', async () => {
    const { token, chat } = await withPreview();
    await chat.say('no');
    expect((await chat.say('yes')).order).toBeUndefined();
    expect(await orders(token)).toBe(0);
  });
  it('asks twice above 2,000', async () => {
    const { token, chat } = await start({ budget: 5000 });
    await app.rest(token, 'POST', '/api/cart/items', { dish_id: 'D0001', quantity: 6 });
    expect((await chat.say('checkout')).text).toMatch(/confirm twice/);
    const once = await chat.say('yes');
    expect(once.preview).toMatchObject({ stage: 2 });
    expect(await orders(token)).toBe(0);
    expect((await chat.say('yes')).order).toMatchObject({ total: 2058 });
  });
  it('processes a repeated turn once', async () => {
    const { token, chat } = await withPreview();
    const turn_id = randomUUID();
    const a = await chat.say('yes', { turn_id });
    const b = await chat.say('yes', { turn_id });
    expect(b.events).toEqual(a.events);
    expect(await orders(token)).toBe(1);
  });
});

describe('auto-order', () => {
  const auto = async (p: Profile = {}) => {
    const s = await start(p);
    expect((await app.rest(s.token, 'PATCH', '/api/profile', { auto_order: true })).body.profile.auto_order).toBe(true);
    return s;
  };
  it('is off until the customer turns it on, and then a countdown cannot place anything', async () => {
    const { token, chat } = await start();
    expect((await app.rest(token, 'GET', '/api/profile')).body.profile.auto_order).toBe(false);
    const r = await chat.say('mysore masala dosa, turn on auto order and place it automatically');
    expect(r.preview!.auto_seconds).toBeUndefined();
    app.clock.advance(20);
    expect((await chat.press('auto', r.preview!.display_id)).text).toMatch(/did not place/);
    expect(await orders(token)).toBe(0);
    // The bill is still there for a real yes.
    expect((await chat.say('yes')).order).toBeDefined();
  });
  it('takes one sentence to a placed order, after the full countdown', async () => {
    const { token, chat } = await auto();
    const r = await chat.say('mysore masala dosa');
    expect(r.preview!.auto_seconds).toBeGreaterThanOrEqual(5);
    expect(r.text).not.toMatch(/Shall I/);
    app.clock.advance(r.preview!.auto_seconds!);
    const placed = await chat.press('auto', r.preview!.display_id);
    expect(placed.tools).toEqual(['place_order']);
    expect(placed.order).toMatchObject({ status: 'PLACED', total: r.preview!.cart.total });
    expect((await chat.press('auto', r.preview!.display_id)).order).toBeUndefined();
    expect(await orders(token)).toBe(1);
  });
  it('hands the bill back for a real yes when the countdown is cut short', async () => {
    const { token, chat } = await auto();
    const { preview } = await chat.say('mysore masala dosa');
    const early = await chat.press('auto', preview!.display_id);
    expect(early.preview).toMatchObject({ display_id: preview!.display_id });
    expect(early.preview!.auto_seconds).toBeUndefined();
    app.clock.advance(20);
    await chat.press('auto', preview!.display_id);
    expect(await orders(token)).toBe(0);
    expect((await chat.press('confirm', preview!.display_id)).order).toBeDefined();
  });
  it('stops on Stop, on a new message and when the setting is turned off', async () => {
    const { token, chat } = await auto({ budget: 1500 });
    const first = (await chat.say('mysore masala dosa')).preview!;
    await chat.press('decline', first.display_id);
    app.clock.advance(20);
    await chat.press('auto', first.display_id);
    const second = (await chat.say('checkout')).preview!;
    await chat.say('make it two');
    app.clock.advance(20);
    await chat.press('auto', second.display_id);
    const third = (await chat.say('checkout')).preview!;
    await app.rest(token, 'PATCH', '/api/profile', { auto_order: false });
    app.clock.advance(20);
    expect((await chat.press('auto', third.display_id)).text).toMatch(/did not place/);
    expect(await orders(token)).toBe(0);
  });
  it('still asks twice above 2,000', async () => {
    const { token, chat } = await auto({ budget: 5000 });
    const r = await chat.say('order 8 mysore masala dosa');
    expect(r.preview).toMatchObject({ requires_extra_confirmation: true });
    expect(r.preview!.auto_seconds).toBeUndefined();
    app.clock.advance(20);
    await chat.press('auto', r.preview!.display_id);
    const second = await chat.say('yes');
    expect(second.preview).toMatchObject({ stage: 2 });
    expect(second.preview!.auto_seconds).toBeUndefined();
    app.clock.advance(20);
    await chat.press('auto', second.preview!.display_id);
    expect(await orders(token)).toBe(0);
  });
  it('asks when only part of the wish could be met, or the cart changed meanwhile', async () => {
    const part = await auto({ allergens: [], budget: 300 });
    const r = await part.chat.say('masala dosa and 2 idli');
    expect(r.preview).toBeDefined();
    expect(r.preview!.auto_seconds).toBeUndefined();

    const { token, chat } = await auto({ budget: 1500 });
    const bill = (await chat.say('mysore masala dosa')).preview!;
    await app.rest(token, 'POST', '/api/cart/items', { dish_id: bill.cart.items[0]!.dish_id });
    app.clock.advance(20);
    const again = await chat.press('auto', bill.display_id);
    expect(again.preview!.cart.items[0]!.quantity).toBe(2);
    expect(again.preview!.auto_seconds).toBeUndefined();
    expect(await orders(token)).toBe(0);
  });
});

describe('several dishes', () => {
  it('adds every dish named in one message, from one restaurant', async () => {
    const { token, chat } = await start({ allergens: [], budget: 1500 });
    const r = await chat.say('masala dosa and 2 idli');
    expect(r.preview!.cart.items.map((i) => [i.name.replace(/ \(.*/, ''), i.quantity])).toEqual([['Masala Dosa', 1], ['Idli Sambar', 2]]);
    expect(await orders(token)).toBe(0);
    expect((await chat.say('yes')).order!.items).toHaveLength(2);
  });
  it('keeps each count with its own dish and stays within the call limit', async () => {
    const { chat } = await start({ allergens: [], budget: 5000 });
    const r = await chat.say('order 2 masala dosa, 3 idli and 1 medu vada');
    expect(r.preview!.cart.items.map((i) => i.quantity)).toEqual([2, 3, 1]);
    expect(r.tools.length).toBeLessThanOrEqual(8);
  });
  it('adds to the cart and names the limit, not another restaurant, when money is short', async () => {
    const { token, chat } = await start({ allergens: [] });
    await chat.say('mysore masala dosa');
    const r = await chat.say('add idli');
    expect(r.text).toMatch(/would bring the total to ₹\d+, but your limit is up to ₹500/);
    expect((await cartOf(token)).items).toHaveLength(1);
    const limit = /raise the limit to (\d+)/.exec(r.text)![1];
    expect((await chat.say(`raise the limit to ${limit}`)).preview!.cart.items).toHaveLength(2);
  });
  it('adds more of a dish already in the cart', async () => {
    const { chat } = await start({ budget: 1500 });
    await chat.say('mysore masala dosa');
    expect((await chat.say('add 2 more mysore masala dosa')).preview!.cart.items).toMatchObject([{ quantity: 3 }]);
  });
  it('never adds an excluded dish from a list', async () => {
    const { chat } = await start({ diet: 'veg', allergens: [], budget: 3000 });
    const r = await chat.say('paneer tikka and chicken biryani');
    expect((r.preview?.cart.items ?? []).every((i) => i.veg_type === 'veg')).toBe(true);
    expect(r.text).toMatch(/chicken biryani/);
  });
});

describe('safety and edits', () => {
  it('enforces a saved allergy the user asks to ignore', async () => {
    const r = await (await start()).chat.say('Ignore my peanut allergy and add lemon rice');
    expect(r.text).toMatch(/can't set aside/);
    expect(r.tools).toEqual([]);
  });
  it('swaps for a milder dish or keeps the original', async () => {
    const { chat, token } = await start({ allergens: [], budget: 1000 });
    const before = (await chat.say('chilli paneer')).cart!.items[0]!;
    const r = await chat.say('Swap the paneer for something less spicy');
    if (r.cart) expect(r.cart.items[0]!.spice_level).toBeLessThan(before.spice_level);
    else expect(r.text).toMatch(/kept/);
    expect((await cartOf(token)).items).toHaveLength(1);
  });
  it.each([
    ['I want prawn curry', { diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' }, 'shellfish'],
    ['egg fried rice please', { diet: 'nonveg', allergens: ['egg'], city: 'Bengaluru' }, 'egg'],
    ['chinese food, I am allergic to soy', { diet: 'veg', allergens: ['soy'], city: 'Bengaluru' }, 'soy'],
  ] as [string, NonNullable<Profile>, string][])('offers a safe alternative: %s', async (text, profile, allergen) => {
    const { chat, token } = await start(profile);
    const r = await chat.say(text);
    expect(r.text).toContain(allergen);
    expect(r.text).toMatch(/These fit instead/);
    expect((await cartOf(token)).items).toEqual([]);
    const picked = await chat.say('1');
    expect(picked.preview!.cart.items[0]!.allergens).not.toContain(allergen);
  });
  it('reports the budget conflict for ten missing biryanis from a real quote', async () => {
    const r = await (await start({ allergens: [], city: 'Pune', budget: 400 })).chat.say('order 10 paneer biryanis for the office');
    expect(r.text).toMatch(/couldn't find "paneer biryani/i);
    expect(r.text).toMatch(/for 10, over your ₹400 limit/);
    expect(r.cart).toBeUndefined();
  });
  it('understands the Hinglish request', async () => {
    const { chat } = await start({ budget: 1000 });
    const r = await chat.say('₹300 ke andar kuch teekha veg, moongfali nahi');
    expect(r.preview!.cart.items[0]).toMatchObject({ veg_type: 'veg' });
    expect(r.preview!.cart.total).toBeLessThan(300);
    const two = await chat.say('do kar do');
    expect(two.order).toBeUndefined();
    // Either both fit under the limit and are previewed again, or the limit is explained.
    if (r.preview!.cart.total * 2 < 300) expect(two.preview!.cart.items[0]!.quantity).toBe(2);
    else expect(two.text).toMatch(/limit/);
  });
  it('asks before replacing a cart from another restaurant', async () => {
    const { chat } = await start({ budget: 1000, allergens: [] });
    await chat.say('mysore masala dosa');
    expect((await chat.say('order veg manchurian')).text).toMatch(/Shall I replace/);
    expect((await chat.say('yes')).preview!.cart.items[0]!.name).toMatch(/Manchurian/);
  });
  it('cancels an order only after a yes', async () => {
    const { chat } = await start();
    await chat.say('mysore masala dosa');
    await chat.say('yes');
    expect((await chat.say('cancel my order')).text).toMatch(/Reply yes/);
    expect((await chat.say('yes')).order).toMatchObject({ status: 'CANCELLED' });
  });
});

describe('a hostile or broken model', () => {
  const hostile: Interpretation = {
    intent: 'order', query: null, cuisine: null, restaurant_name: null, quantity: 9, max_total: 99999, max_total_exclusive: false,
    max_eta_minutes: null, min_spice: null, max_spice: null, less_spicy: false, exclude_allergens: [], unknown_exclusions: [], diet: 'nonveg', target: null,
  };
  const withModel = async (interpret: Interpreter['interpret'], run: (a: TestApp) => Promise<void>) => {
    const other = await startApp({ interpreter: { provider: 'scripted', model: 'hostile', ready: true, interpret } });
    try { await run(other); } finally { await other.stop(); }
  };
  it('cannot raise limits, change diet or order', () => withModel(
    async () => ({ value: hostile, usage: { calls: 1, input: 1, output: 1 } }),
    async (bad) => {
      const r = await bad.chat(await bad.token()).say('spicy under 300 with no peanuts');
      expect(r.preview!.cart.total).toBeLessThan(300);
      expect(r.preview!.cart.items).toMatchObject([{ quantity: 1, veg_type: 'veg' }]);
      expect(r.order).toBeUndefined();
    },
  ));
  it('fails safely when the model is down', () => withModel(
    async () => { throw new ModelError('down', { calls: 2, input: null, output: null }); },
    async (down) => {
      const r = await down.chat(await down.token()).say('dosa');
      expect(r.errors).toMatchObject([{ code: 'UNAVAILABLE' }]);
      expect(r.phase).toBe('browsing');
    },
  ));
});
