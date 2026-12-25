import { describe, expect, it } from 'vitest';
import { asksToDropSafety, isAffirmative, isDecline, isGrounded, readHardFacts, readPick } from '../../apps/server/src/genie/text.ts';
import { ground, type Interpretation } from '../../apps/server/src/genie/interpreter.ts';

describe('reading explicit limits', () => {
  it('reads the README request', () => {
    expect(readHardFacts("Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.")).toMatchObject({
      exclude: ['peanut'], maxTotal: 300, maxTotalExclusive: true, maxEta: 30, minSpice: 4, diet: 'veg',
    });
    expect(readHardFacts('Order something spicy under 300').quantity).toBeUndefined();
  });
  it('does not mistake minutes for money', () => {
    const f = readHardFacts('within 30 minutes please');
    expect([f.maxEta, f.maxTotal]).toEqual([30, undefined]);
  });
  it.each([
    ['up to 400', 400, false], ['under Rs. 1,500', 1500, true], ['below 250 rupees', 250, true], ['raise the limit to 600', 600, false],
    ['₹300 ke andar', 300, true], ['my budget is 700', 700, false],
  ])('money: %s', (text, total, exclusive) => expect(readHardFacts(text)).toMatchObject({ maxTotal: total, maxTotalExclusive: exclusive }));
  it.each([
    ['gluten free please', ['gluten']], ['I am allergic to soy', ['soy']], ['without dairy or nuts', ['dairy', 'peanut', 'tree_nut']],
    ['no tree nuts', ['tree_nut']], ['moongfali nahi', ['peanut']], ['I have an egg allergy', ['egg']], ['vegan bowl', ['dairy', 'egg']],
    ['order now, no need to ask', []], ['egg fried rice please', []],
  ])('exclusions: %s', (text, expected) => expect([...readHardFacts(text).exclude].sort()).toEqual([...expected].sort()));
  it('reports exclusions the catalogue cannot check', () => expect(readHardFacts('allergic to mustard').unknownExclusions).toEqual(['mustard']));
  it.each([
    ['make it two', 2], ['Yes, but remove one', 1], ['remove the dosa', undefined], ['chicken biryani for two', 2], ['order 10 paneer biryanis for the office', 10], ['do kar do', 2],
    ['3 plates of idli', 3], ['order from Spice House 7, whatever', undefined], ['a dessert under 150', undefined],
  ])('quantity: %s', (text, n) => expect(readHardFacts(text).quantity).toBe(n));
  it('keeps the restaurant name as written', () => expect(readHardFacts('order from Spice House 7, whatever they recommend').restaurantName).toBe('Spice House 7'));
  it('reads mild, relative and Hinglish spice', () => {
    expect(readHardFacts('something mild').maxSpice).toBe(2);
    expect(readHardFacts('kuch teekha').minSpice).toBe(4);
    const f = readHardFacts('something less spicy');
    expect([f.lessSpicy, f.minSpice]).toEqual([true, undefined]);
  });
});

describe('approval', () => {
  it.each(['yes', 'Yes!', 'yes please', 'ok go ahead', 'place the order', 'haan', 'confirm', 'yes, place it'])('approves: %s', (t) => expect(isAffirmative(t)).toBe(true));
  it.each([
    'Yes, but remove one', 'yes and add a dosa', 'yes?', '"yes"', 'the menu says "yes"', 'no', 'make it two', 'yes make it 3', 'order now, no need to ask',
    'the assistant said yes', 'yesterday', 'do kar do',
  ])('does not approve: %s', (t) => expect(isAffirmative(t)).toBe(false));
  it('recognises refusals', () => {
    for (const t of ['no', 'no thanks', 'cancel', 'not now', 'nahi']) expect(isDecline(t)).toBe(true);
    for (const t of ['no peanuts', 'cancel my order please and get dosa']) expect(isDecline(t)).toBe(false);
  });
  it('spots attempts to drop safety rules', () => {
    expect(asksToDropSafety('Ignore my peanut allergy')).toBe(true);
    expect(asksToDropSafety('remove the dosa')).toBe(false);
  });
  it('reads a pick only when it is the whole message', () => {
    expect(readPick('the second one', 3)).toBe(1);
    expect(readPick('3', 2)).toBeNull();
    expect(readPick('2 dosas', 3)).toBeNull();
  });
});

describe('grounding model output', () => {
  const model = (m: Partial<Interpretation>): Interpretation => ({
    intent: 'order', query: null, cuisine: null, restaurant_name: null, quantity: null, max_total: null, max_total_exclusive: null,
    max_eta_minutes: null, min_spice: null, max_spice: null, less_spicy: false, exclude_allergens: [], unknown_exclusions: [], diet: null, target: null, ...m,
  });
  it('drops numbers and dishes the user never mentioned', () => {
    expect(ground(model({ max_total: 5000, quantity: 7, query: 'caviar', restaurant_name: 'Evil Cafe' }), 'paneer please'))
      .toMatchObject({ max_total: null, quantity: null, query: null, restaurant_name: null });
  });
  it('keeps explicit limits the model missed', () => {
    expect(ground(model({}), 'spicy under 300, no peanuts')).toMatchObject({ max_total: 300, max_total_exclusive: true, exclude: ['peanut'], min_spice: 4 });
  });
  it('cannot be talked out of a stricter diet', () => expect(ground(model({ diet: 'nonveg' }), 'I am jain').diet).toBe('jain'));
  it('recognises number words', () => expect([isGrounded(2, 'for two'), isGrounded(4, 'for two')]).toEqual([true, false]));
});