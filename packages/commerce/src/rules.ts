/** Pure eligibility, money and ETA rules. No I/O, so every boundary is unit-testable. */
import {
  ALLERGENS, DIETS,
  type Allergen, type Constraints, type ConstraintsInput, type Diet, type ErrorCode, type VegType,
} from '@twiggy/contracts';

export class DomainError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

export const toPaise = (rupees: number) => Math.round(rupees * 100);
export const toRupees = (paise: number) => paise / 100;
export const HIGH_VALUE_PAISE = 200_000;

/* ---------- allergens ---------- */

const ALIASES: Record<string, Allergen[]> = {
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], cheese: ['dairy'], paneer: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'],
  peanut: ['peanut'], groundnut: ['peanut'], moongfali: ['peanut'], mungfali: ['peanut'],
  tree_nut: ['tree_nut'], treenut: ['tree_nut'], cashew: ['tree_nut'], almond: ['tree_nut'],
  walnut: ['tree_nut'], pistachio: ['tree_nut'], kaju: ['tree_nut'], badam: ['tree_nut'],
  // "nuts" is ambiguous, so exclude both families.
  nut: ['peanut', 'tree_nut'],
  egg: ['egg'], anda: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'],
  lobster: ['shellfish'], jhinga: ['shellfish'],
};
export const ALLERGEN_ALIASES = Object.keys(ALIASES);

export function lookupAllergen(word: string): Allergen[] | undefined {
  const key = word.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALIASES[key] ?? ALIASES[key.replace(/s$/, '')];
}

export function normaliseAllergens(words: readonly string[]): Allergen[] {
  const out = new Set<Allergen>();
  for (const word of words) {
    const hit = lookupAllergen(word);
    if (!hit) {
      throw new DomainError('UNKNOWN_ALLERGEN', `The catalogue does not declare "${word.slice(0, 40)}", so it cannot be checked.`, {
        supported: [...ALLERGENS],
      });
    }
    hit.forEach((a) => out.add(a));
  }
  return ALLERGENS.filter((a) => out.has(a));
}

/* ---------- rules ---------- */

const ALLOWED: Record<Diet, readonly VegType[]> = {
  veg: ['veg'],
  jain: ['veg'],
  eggetarian: ['veg', 'egg'],
  nonveg: ['veg', 'egg', 'nonveg'],
};

export interface RuleProfile { diet: Diet; allergens: readonly Allergen[]; budgetPaise: number }
export interface Rules {
  allowed: ReadonlySet<VegType>;
  jain: boolean;
  exclude: ReadonlySet<Allergen>;
  budgetPaise: number;
  budgetExclusive: boolean;
  budgetSource: 'profile' | 'meal';
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
}
export interface RuleDish {
  vegType: VegType; jainFriendly: boolean; spiceLevel: number; allergens: readonly Allergen[]; pricePaise: number;
}
export interface Reason { code: ErrorCode; message: string }

export function resolveRules(profile: RuleProfile, meal: Constraints): Rules {
  const mealAllowed = meal.diet ? ALLOWED[meal.diet] : ALLOWED.nonveg;
  return {
    allowed: new Set(ALLOWED[profile.diet].filter((v) => mealAllowed.includes(v))),
    jain: profile.diet === 'jain' || meal.diet === 'jain',
    exclude: new Set([...profile.allergens, ...(meal.exclude_allergens ?? [])]),
    budgetPaise: meal.max_total === undefined ? profile.budgetPaise : toPaise(meal.max_total),
    budgetExclusive: meal.max_total === undefined ? false : (meal.max_total_exclusive ?? false),
    budgetSource: meal.max_total === undefined ? 'profile' : 'meal',
    maxEta: meal.max_eta_minutes,
    minSpice: meal.min_spice,
    maxSpice: meal.max_spice,
  };
}

export function safetyReasons(dish: RuleDish, rules: Rules): Reason[] {
  const reasons: Reason[] = [];
  if (!rules.allowed.has(dish.vegType)) {
    reasons.push({ code: 'DIET_BLOCKED', message: `It is ${dish.vegType}, which your diet does not allow.` });
  } else if (rules.jain && !dish.jainFriendly) {
    reasons.push({ code: 'DIET_BLOCKED', message: 'It is not marked Jain-friendly.' });
  }
  const hits = ALLERGENS.filter((a) => rules.exclude.has(a)
    // An egg dish is blocked for egg allergy even if its tags omit egg.
    && (dish.allergens.includes(a) || (a === 'egg' && dish.vegType === 'egg')));
  if (hits.length) {
    reasons.push({ code: 'ALLERGEN_BLOCKED', message: `It declares ${hits.join(', ').replaceAll('_', ' ')}, which you exclude.` });
  }
  return reasons;
}

export function spiceReasons(dish: RuleDish, rules: Rules): Reason[] {
  if ((rules.minSpice !== undefined && dish.spiceLevel < rules.minSpice)
    || (rules.maxSpice !== undefined && dish.spiceLevel > rules.maxSpice)) {
    return [{ code: 'SPICE_MISMATCH', message: `Its spice level is ${dish.spiceLevel}/5, outside the requested range.` }];
  }
  return [];
}

export const withinBudget = (paise: number, rules: Pick<Rules, 'budgetPaise' | 'budgetExclusive'>) =>
  rules.budgetExclusive ? paise < rules.budgetPaise : paise <= rules.budgetPaise;

/* ---------- ETA ---------- */

export interface Point { lat: number; lng: number }
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceKm(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
/** 20 km/h. The epsilon stops float noise turning an exact 12 minutes into 13. */
export const travelMinutes = (km: number) => Math.ceil((60 * km) / 20 - 1e-9);
export const etaMinutes = (prep: readonly number[], km: number) => Math.max(...prep) + travelMinutes(km);

/* ---------- meal constraint merging ---------- */

const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
export const stricterDiet = (a: Diet | undefined, b: Diet | undefined): Diet | undefined => {
  if (!a || !b) return a ?? b;
  return STRICTNESS[a] >= STRICTNESS[b] ? a : b;
};

/**
 * Tightening is always accepted. Loosening an existing meal limit, or exceeding the saved
 * budget, needs user_approved_change. The saved diet and allergens are applied separately
 * by resolveRules, so nothing here can loosen them.
 */
export function mergeConstraints(current: Constraints, input: ConstraintsInput | undefined, profileBudgetPaise: number): Constraints {
  if (!input) return current;
  const approved = input.user_approved_change === true;
  const next: Constraints = { ...current };
  const loosen = (field: string) => {
    if (!approved) {
      throw new DomainError('CONSTRAINT_RELAXATION', `Loosening ${field} needs the user's explicit approval.`, { field });
    }
  };
  if (input.diet) next.diet = stricterDiet(current.diet, input.diet);
  if (input.exclude_allergens) {
    next.exclude_allergens = normaliseAllergens([...(current.exclude_allergens ?? []), ...input.exclude_allergens]);
  }
  if (input.max_total !== undefined) {
    const exclusive = input.max_total_exclusive ?? false;
    const oldLimit = current.max_total === undefined ? profileBudgetPaise : toPaise(current.max_total);
    const oldExclusive = current.max_total === undefined ? false : (current.max_total_exclusive ?? false);
    const limit = toPaise(input.max_total);
    if (limit > oldLimit || (limit === oldLimit && oldExclusive && !exclusive)) loosen('max_total');
    next.max_total = input.max_total;
    next.max_total_exclusive = exclusive;
  }
  if (input.max_eta_minutes !== undefined) {
    if (current.max_eta_minutes !== undefined && input.max_eta_minutes > current.max_eta_minutes) loosen('max_eta_minutes');
    next.max_eta_minutes = input.max_eta_minutes;
  }
  if (input.min_spice !== undefined) {
    if (current.min_spice !== undefined && input.min_spice < current.min_spice) loosen('min_spice');
    next.min_spice = input.min_spice;
  }
  if (input.max_spice !== undefined) {
    if (current.max_spice !== undefined && input.max_spice > current.max_spice) loosen('max_spice');
    next.max_spice = input.max_spice;
  }
  if (next.min_spice !== undefined && next.max_spice !== undefined && next.min_spice > next.max_spice) {
    throw new DomainError('INVALID_INPUT', 'The minimum spice is above the maximum spice.');
  }
  return next;
}

/* ---------- text matching ---------- */

export const tokens = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => (t.length > 3 ? t.replace(/s$/, '') : t));

export function matchesQuery(query: string, dishName: string, restaurantName: string): boolean {
  const wanted = tokens(query);
  if (!wanted.length) return true;
  const dish = new Set(tokens(dishName));
  if (wanted.every((t) => dish.has(t))) return true;
  // One word like "chaat" must not pull in every dish of "Chaat Hub 1".
  const place = new Set(tokens(restaurantName));
  return wanted.length >= 2 && wanted.every((t) => place.has(t));
}

export const isDiet = (v: string): v is Diet => (DIETS as readonly string[]).includes(v);
