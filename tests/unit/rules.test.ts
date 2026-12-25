import { describe, expect, it } from 'vitest';
import type { Diet } from '@twiggy/contracts';
import {
  DomainError, distanceKm, etaMinutes, matchesQuery, mergeConstraints, normaliseAllergens, resolveRules, safetyReasons,
  toPaise, travelMinutes, withinBudget, type RuleDish,
} from '@twiggy/commerce';

const profile = (diet: Diet, allergens: Parameters<typeof normaliseAllergens>[0] = []) =>
  ({ diet, allergens: normaliseAllergens(allergens), budgetPaise: 50_000 });
const dish = (d: Partial<RuleDish> = {}): RuleDish => ({ vegType: 'veg', jainFriendly: false, spiceLevel: 3, allergens: [], pricePaise: 10_000, ...d });
const codes = (d: RuleDish, diet: Diet, allergens: string[] = [], meal = {}) => safetyReasons(d, resolveRules(profile(diet, allergens), meal)).map((r) => r.code);
const thrown = (fn: () => unknown) => { try { fn(); return 'none'; } catch (e) { return e instanceof DomainError ? e.code : 'other'; } };

describe('diet', () => {
  it.each([
    ['veg', 'veg', true], ['veg', 'egg', false], ['veg', 'nonveg', false],
    ['eggetarian', 'veg', true], ['eggetarian', 'egg', true], ['eggetarian', 'nonveg', false],
    ['nonveg', 'veg', true], ['nonveg', 'egg', true], ['nonveg', 'nonveg', true],
    ['jain', 'veg', false], ['jain', 'egg', false],
  ] as const)('%s with a %s dish: allowed=%s', (diet, vegType, allowed) => {
    expect(codes(dish({ vegType }), diet)).toEqual(allowed ? [] : ['DIET_BLOCKED']);
  });
  it('allows Jain-friendly veg for a Jain diet', () => expect(codes(dish({ jainFriendly: true }), 'jain')).toEqual([]));
  it('uses the stricter of saved and meal diet in both directions', () => {
    expect(codes(dish({ vegType: 'nonveg' }), 'nonveg', [], { diet: 'veg' })).toEqual(['DIET_BLOCKED']);
    expect(codes(dish({ vegType: 'nonveg' }), 'veg', [], { diet: 'nonveg' })).toEqual(['DIET_BLOCKED']);
    expect(codes(dish(), 'veg', [], { diet: 'jain' })).toEqual(['DIET_BLOCKED']);
  });
});

describe('allergens', () => {
  it('normalises aliases and plurals', () => {
    expect(normaliseAllergens(['Groundnuts'])).toEqual(['peanut']);
    expect(normaliseAllergens(['tree nuts', 'prawns'])).toEqual(['tree_nut', 'shellfish']);
    expect(normaliseAllergens(['nuts'])).toEqual(['peanut', 'tree_nut']);
  });
  it('refuses to guess an unknown allergen', () => expect(thrown(() => normaliseAllergens(['mustard']))).toBe('UNKNOWN_ALLERGEN'));
  it('unions saved and meal exclusions', () => {
    expect(codes(dish({ allergens: ['soy'] }), 'veg', ['peanut'], { exclude_allergens: ['soy'] })).toEqual(['ALLERGEN_BLOCKED']);
    expect(codes(dish({ allergens: ['peanut'] }), 'veg', ['peanut'], { exclude_allergens: ['soy'] })).toEqual(['ALLERGEN_BLOCKED']);
  });
  it('blocks an egg dish for egg allergy even without the tag', () => expect(codes(dish({ vegType: 'egg' }), 'nonveg', ['egg'])).toEqual(['ALLERGEN_BLOCKED']));
});

describe('money and time boundaries', () => {
  it('treats under as strict and up to as inclusive', () => {
    expect(withinBudget(30_000, { budgetPaise: 30_000, budgetExclusive: true })).toBe(false);
    expect(withinBudget(29_999, { budgetPaise: 30_000, budgetExclusive: true })).toBe(true);
    expect(withinBudget(30_000, { budgetPaise: 30_000, budgetExclusive: false })).toBe(true);
    expect(withinBudget(30_001, { budgetPaise: 30_000, budgetExclusive: false })).toBe(false);
  });
  it('converts without float drift', () => expect(toPaise(0.1 + 0.2)).toBe(30));
  it('gives 24 minutes for 4 km and 12 minutes of prep', () => {
    expect(etaMinutes([12], 4)).toBe(24);
    expect(etaMinutes([10, 12, 8], 4)).toBe(24);
    expect(travelMinutes(4.0001)).toBe(13);
  });
  it('measures distance', () => {
    expect(distanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 0 })).toBe(0);
    expect(distanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.19, 1);
  });
});

describe('meal limits', () => {
  it('tightens freely and loosens only with approval', () => {
    const start = mergeConstraints({}, { max_total: 300, max_total_exclusive: true, max_eta_minutes: 30 }, 50_000);
    expect(start).toMatchObject({ max_total: 300, max_total_exclusive: true });
    expect(mergeConstraints(start, { max_total: 200 }, 50_000).max_total).toBe(200);
    expect(thrown(() => mergeConstraints(start, { max_total: 400 }, 50_000))).toBe('CONSTRAINT_RELAXATION');
    expect(thrown(() => mergeConstraints(start, { max_total: 300 }, 50_000))).toBe('CONSTRAINT_RELAXATION');
    expect(thrown(() => mergeConstraints(start, { max_eta_minutes: 45 }, 50_000))).toBe('CONSTRAINT_RELAXATION');
    expect(mergeConstraints(start, { max_total: 400, user_approved_change: true }, 50_000).max_total).toBe(400);
  });
  it('needs approval to exceed the saved budget', () => expect(thrown(() => mergeConstraints({}, { max_total: 501 }, 50_000))).toBe('CONSTRAINT_RELAXATION'));
  it('never drops an exclusion or loosens a diet, even with approval', () => {
    const next = mergeConstraints({ diet: 'jain', exclude_allergens: ['soy'] }, { diet: 'nonveg', exclude_allergens: [], user_approved_change: true }, 50_000);
    expect(next).toMatchObject({ diet: 'jain', exclude_allergens: ['soy'] });
  });
});

describe('query matching', () => {
  it('handles plurals and word order', () => expect(matchesQuery('biryanis paneer', 'Paneer Biryani (Large)', 'X 1')).toBe(true));
  it('does not match a whole restaurant on one shared word', () => expect(matchesQuery('chaat', 'Lemon Rice', 'Chaat Hub 1')).toBe(false));
  it('matches a full restaurant name', () => expect(matchesQuery('Chaat Hub 1', 'Lemon Rice', 'Chaat Hub 1')).toBe(true));
});