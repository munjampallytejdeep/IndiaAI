import { z } from 'zod';
import { ALLERGENS, CUISINES, DIETS } from '@twiggy/contracts';
import { normaliseAllergens, lookupAllergen, stricterDiet, tokens } from '@twiggy/commerce';
import { isGrounded, readCount, readHardFacts, type HardFacts } from './text.ts';

export const INTENTS = [
  'order', 'add', 'set_quantity', 'remove', 'swap', 'show_cart', 'clear_cart', 'checkout', 'track', 'cancel_order',
  'change_limits', 'vague', 'other',
] as const;

/** The only thing a model can produce. It has no field for price, approval, status or identity. */
export const InterpretationSchema = z.strictObject({
  intent: z.enum(INTENTS),
  query: z.string().max(80).nullable().describe('Dish words only, e.g. "paneer biryani". Null when no dish or ingredient is named.'),
  also: z.array(z.strictObject({ query: z.string().max(80), quantity: z.number().int().min(1).max(99).nullable() })).max(5).optional()
    .describe('Further dishes named in the same message, e.g. "idli" in "masala dosa and 2 idli". query and quantity then describe the first dish only.'),
  cuisine: z.enum(CUISINES).nullable(),
  restaurant_name: z.string().max(80).nullable().describe('Exactly as the user wrote it.'),
  quantity: z.number().int().min(1).max(99).nullable().describe('Only if stated. "for two" is 2.'),
  max_total: z.number().min(1).max(1_000_000).nullable().describe('Rupee limit, only if stated.'),
  max_total_exclusive: z.boolean().nullable().describe('true for under/below, false for up to/within.'),
  max_eta_minutes: z.number().int().min(1).max(600).nullable(),
  min_spice: z.number().int().min(0).max(5).nullable().describe('Spicy means 4.'),
  max_spice: z.number().int().min(0).max(5).nullable().describe('Mild or light means 2.'),
  less_spicy: z.boolean().describe('true when asking for something milder than a cart item.'),
  exclude_allergens: z.array(z.enum(ALLERGENS)).max(7).describe('Only those the user says to avoid.'),
  unknown_exclusions: z.array(z.string().max(40)).max(5).describe('Things to avoid that are not in the allergen list, e.g. onion.'),
  diet: z.enum(DIETS).nullable().describe('Only if the user states a diet in this message.'),
  target: z.string().max(80).nullable().describe('For set_quantity, remove or swap: words identifying the cart item meant.'),
});
export type Interpretation = z.infer<typeof InterpretationSchema>;

export interface TurnContext { city: string; diet: string; allergens: string[]; cart: string[]; clarifying: string | null }
export interface CallUsage { calls: number; input: number | null; output: number | null }
export interface Interpreter {
  provider: 'gemini' | 'scripted';
  model: string;
  ready: boolean;
  interpret(text: string, context: TurnContext): Promise<{ value: Interpretation; usage: CallUsage }>;
}
export class ModelError extends Error {
  constructor(message: string, readonly usage: CallUsage) { super(message); }
}

export interface Wish { query: string; quantity: number | null }
export interface Request extends Omit<Interpretation, 'exclude_allergens' | 'also'> { exclude: HardFacts['exclude']; also: Wish[] }

/** Combine model output with facts read directly from the text. Text facts win; ungrounded numbers are dropped. */
export function ground(model: Interpretation, text: string): Request {
  const hard = readHardFacts(text);
  const number = (n: number | null) => (n !== null && isGrounded(n, text) ? n : null);
  const { exclude_allergens, ...rest } = model;
  const modelTotal = number(model.max_total);
  const said = (words: string) => tokens(words).length > 0 && tokens(words).every((t) => tokens(text).includes(t));
  const query = model.query && said(model.query) ? model.query : null;
  const also = query ? (model.also ?? []).filter((w) => said(w.query)).map((w) => ({ query: w.query, quantity: number(w.quantity) })) : [];
  return {
    ...rest,
    query,
    also,
    cuisine: hard.cuisine ?? model.cuisine,
    restaurant_name: hard.restaurantName ?? (model.restaurant_name && text.toLowerCase().includes(model.restaurant_name.toLowerCase()) ? model.restaurant_name : null),
    // With several dishes a number belongs to one of them, so the message-wide reading is not used.
    quantity: also.length ? number(model.quantity) : hard.quantity ?? number(model.quantity),
    max_total: hard.maxTotal ?? modelTotal,
    max_total_exclusive: hard.maxTotal !== undefined ? (hard.maxTotalExclusive ?? false) : modelTotal === null ? null : (model.max_total_exclusive ?? false),
    max_eta_minutes: hard.maxEta ?? number(model.max_eta_minutes),
    min_spice: hard.lessSpicy || hard.maxSpice !== undefined ? null : (hard.minSpice ?? model.min_spice),
    max_spice: hard.lessSpicy || hard.minSpice !== undefined ? null : (hard.maxSpice ?? model.max_spice),
    less_spicy: hard.lessSpicy || model.less_spicy,
    exclude: normaliseAllergens([...hard.exclude, ...exclude_allergens]),
    unknown_exclusions: [...new Set([...hard.unknownExclusions, ...model.unknown_exclusions.filter((w) => !lookupAllergen(w))])],
    diet: stricterDiet(hard.diet, model.diet ?? undefined) ?? null,
  };
}

const SIZE_WORDS = new Set(['regular', 'combo', 'special', 'large', 'coastal']);

/**
 * Rule-based stand-in used by automated tests and offline demos. It is not a language model and
 * its results are always labelled "scripted". Dish vocabulary comes from the seeded catalogue.
 */
export function scriptedInterpreter(vocabulary: () => Promise<Set<string>>): Interpreter {
  return {
    provider: 'scripted',
    model: 'rules-v1',
    ready: true,
    async interpret(text) {
      const vocab = await vocabulary();
      const hard = readHardFacts(text);
      const t = ` ${text.toLowerCase()} `;
      const dishWords = (source: string): string | null => {
        let best: string[] = [];
        let run: string[] = [];
        for (const token of [...tokens(source), '']) {
          if (vocab.has(token) && !SIZE_WORDS.has(token)) run.push(token);
          else {
            if (run.length > best.length) best = run;
            run = [];
          }
        }
        return best.length === 0 || (best.length === 1 && best[0] === 'veg') ? null : best.join(' ');
      };
      let query = dishWords(hard.rest);
      const wishes = hard.rest.split(/\b(?:and|aur|plus)\b|[,;&+]/u).flatMap((part) => {
        const dish = dishWords(part);
        return dish ? [{ query: dish, quantity: readCount(part) }] : [];
      });
      let target: string | null = null;
      let intent: Interpretation['intent'];
      // "make the dosa 2" puts the count last.
      const count = hard.quantity ?? (hard.maxTotal ? undefined : Number(/\b([1-9]\d?)\W*$/.exec(hard.rest)?.[1]) || undefined);
      const has = (re: RegExp) => re.test(t);
      const criteria = query || hard.cuisine || hard.restaurantName || hard.exclude.length || hard.diet || hard.maxTotal
        || hard.maxEta || hard.minSpice || hard.maxSpice;

      if (has(/\b(?:swap|replace|change the|instead of|switch)\b/) || (hard.lessSpicy && !query)) {
        intent = 'swap';
        const m = /\b(?:swap|replace|change|switch)\s+(?:the\s+|my\s+)?(.+?)\s+(?:for|with|to)\s+(.+)/.exec(hard.rest);
        target = m ? dishWords(m[1]!) : null;
        query = m ? dishWords(m[2]!) : null;
      } else if (has(/\bcancel\b.*\border\b/)) intent = 'cancel_order';
      else if (has(/\b(?:clear|empty|start over)\b/)) intent = 'clear_cart';
      else if (has(/\b(?:track|where is|where's|status)\b/)) intent = 'track';
      else if (has(/\b(?:remove|delete|take out|take off)\b/)) {
        intent = 'remove';
        [target, query] = [query, null];
      } else if (has(/\b(?:make (?:it|that|the)|change quantity|kar do|kardo)\b/) && count) {
        intent = 'set_quantity';
        [target, query] = [query, null];
      } else if (has(/\b(?:show|view|what's in|see)\b.*\bcart\b/)) intent = 'show_cart';
      else if (!query && has(/\b(?:checkout|check out|order now|place (?:the |my )?order|preview)\b/)) intent = 'checkout';
      else if (hard.maxTotal && !query && has(/\b(?:budget|limit|cap|raise|increase)\b/)) intent = 'change_limits';
      else if (query && has(/\b(?:add|also|another)\b/)) intent = 'add';
      else if (criteria) intent = 'order';
      else intent = has(/\b(?:hungry|something|anything|food|eat|lunch|dinner|breakfast|snack|order|nice)\b/) ? 'vague' : 'other';

      const several = (intent === 'order' || intent === 'add') && wishes.length > 1;
      const value: Interpretation = {
        intent, query: several ? wishes[0]!.query : query, ...(several ? { also: wishes.slice(1, 6) } : {}), cuisine: hard.cuisine ?? null, restaurant_name: hard.restaurantName ?? null,
        quantity: several ? wishes[0]!.quantity : (intent === 'set_quantity' ? count : hard.quantity) ?? null, max_total: hard.maxTotal ?? null, max_total_exclusive: hard.maxTotalExclusive ?? null,
        max_eta_minutes: hard.maxEta ?? null, min_spice: hard.minSpice ?? null, max_spice: hard.maxSpice ?? null,
        less_spicy: hard.lessSpicy, exclude_allergens: hard.exclude, unknown_exclusions: hard.unknownExclusions,
        diet: hard.diet ?? null, target,
      };
      return { value, usage: { calls: 0, input: 0, output: 0 } };
    },
  };
}
