/**
 * Deterministic reading of the user's own words. These guards run on every turn whichever
 * model is configured: explicit safety and money limits never depend on a model noticing them.
 */
import { CUISINES, type Allergen, type Diet } from '@twiggy/contracts';
import { lookupAllergen } from '@twiggy/commerce';

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  dozen: 12, couple: 2, ek: 1, teen: 3, char: 4, paanch: 5,
};
const NUM = `\\d{1,6}|${Object.keys(NUMBER_WORDS).join('|')}`;
const toNumber = (w: string) => NUMBER_WORDS[w] ?? Number(w.replace(/,/g, ''));

export interface HardFacts {
  exclude: Allergen[];
  unknownExclusions: string[];
  diet?: Diet;
  maxTotal?: number;
  maxTotalExclusive?: boolean;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  lessSpicy: boolean;
  quantity?: number;
  cuisine?: (typeof CUISINES)[number];
  restaurantName?: string;
  /** What is left once limits and exclusions are taken out. */
  rest: string;
}

const FILLER = new Set(['any', 'and', 'or', 'the', 'a', 'my', 'all', 'please', 'to']);
/** Common requests the catalogue has no field for. */
const UNDECLARED = new Set(['onion', 'garlic', 'mustard', 'sesame', 'corn', 'fish', 'mushroom', 'celery', 'lupin', 'sulphite']);

function readExclusionList(words: string[], allergy: boolean) {
  const known: Allergen[] = [];
  const unknown: string[] = [];
  let used = 0;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (FILLER.has(word)) continue;
    const pair = words[i + 1] ? lookupAllergen(`${word} ${words[i + 1]}`) : undefined;
    const hit = pair ?? lookupAllergen(word);
    if (hit) {
      known.push(...hit);
      if (pair) i += 1;
    } else if (UNDECLARED.has(word.replace(/s$/, '')) || (allergy && known.length + unknown.length === 0)) {
      unknown.push(word);
    } else break;
    used = i + 1;
  }
  return { known, unknown, used };
}

export function readHardFacts(original: string): HardFacts {
  let text = ` ${original.toLowerCase().replace(/[’`]/g, "'").replace(/(\d),(\d{3})\b/g, '$1$2')} `;
  const exclude = new Set<Allergen>();
  const unknown = new Set<string>();
  const take = (re: RegExp, use: (m: RegExpExecArray) => void) => {
    const m = re.exec(text);
    if (!m) return false;
    use(m);
    text = `${text.slice(0, m.index)} ; ${text.slice(m.index + m[0].length)}`;
    return true;
  };

  // "peanut free", "peanut allergy", "moongfali nahi"
  for (const re of [
    /\b(tree[ -]nuts?|\p{L}+)[ -]free\b/gu,
    /\b(tree[ -]nuts?|\p{L}+) (?:allergy|allergies|allergic)\b/gu,
    /\b(tree[ -]nuts?|\p{L}+) (?:nahi|nahin|mat|ke bina)\b/gu,
  ]) {
    text = text.replace(re, (whole, word: string) => {
      const hit = lookupAllergen(word);
      hit?.forEach((a) => exclude.add(a));
      return hit ? ' ; ' : whole;
    });
  }
  // "no peanuts or dairy", "without dairy", "allergic to soy"
  text = text.replace(/\b(allergic to|no|without|avoid|exclude|excluding|not|don't want|do not want)\s+([^.;!?]*)/gu, (whole, lead: string, tail: string) => {
    const parts = tail.split(/([\p{L}\p{N}']+)/u);
    const words = parts.filter((_, i) => i % 2 === 1);
    const { known, unknown: odd, used } = readExclusionList(words, lead === 'allergic to');
    if (!known.length && !odd.length) return whole;
    known.forEach((a) => exclude.add(a));
    odd.forEach((w) => unknown.add(w));
    return ` ; ${parts.slice(used * 2).join('')}`;
  });

  const facts: HardFacts = { exclude: [], unknownExclusions: [], lessSpicy: false, rest: '' };

  if (!take(/\b(?:in|within|under|by|max|less than)?\s*(\d{1,3})\s*-?\s*(?:minutes?|mins?|min)\b(?:\s+(?:ke andar|mein))?/u, (m) => { facts.maxEta = Number(m[1]); })) {
    if (!take(/\b(?:in|within|under)?\s*half an hour\b/u, () => { facts.maxEta = 30; })) {
      take(/\b(?:in|within|under) an hour\b/u, () => { facts.maxEta = 60; });
    }
  }

  const money = '(?:₹|rs\\.?|inr|rupees)?\\s*(\\d{2,6})\\s*(?:₹|/-|rs\\b\\.?|inr\\b|rupees\\b|bucks\\b)?';
  const setMoney = (exclusive: boolean) => (m: RegExpExecArray) => {
    facts.maxTotal = Number(m[1]);
    facts.maxTotalExclusive = exclusive;
  };
  if (!take(new RegExp(`${money}\\s*(?:ke andar|se kam|se neeche)`, 'u'), setMoney(true))
    && !take(new RegExp(`\\b(?:under|below|less than|cheaper than)\\s*${money}`, 'u'), setMoney(true))) {
    take(new RegExp(`\\b(?:up ?to|at most|no more than|max(?:imum)?(?: of)?|within|(?:raise|increase|change|set|make|new)?\\s*(?:it|the|my)?\\s*(?:budget|limit|cap)\\s*(?:is|of|to|at|:)?|spend|raise it to|increase it to)\\s*${money}`, 'u'), setMoney(false));
  }

  if (/\b(?:less|not so|kam)\s+(?:spicy|hot|teekha|tikha)\b|\bmilder\b/u.test(text)) facts.lessSpicy = true;
  else if (/\b(?:mild|not (?:too )?spicy|non[ -]spicy|no spice|light)\b/u.test(text)) facts.maxSpice = 2;
  else if (/\b(?:very|extra|super) (?:spicy|hot)\b/u.test(text)) facts.minSpice = 5;
  else if (/\b(?:spicy|teekha|tikha|teekhi)\b/u.test(text)) facts.minSpice = 4;

  if (/\bjain\b/u.test(text)) facts.diet = 'jain';
  else if (/\bvegan\b/u.test(text)) {
    facts.diet = 'veg';
    exclude.add('dairy').add('egg');
  } else if (/\beggetarian\b/u.test(text)) facts.diet = 'eggetarian';
  else if (/\b(?:vegetarian|pure veg|veg)\b/u.test(text) && !/\bnon[ -]?veg/u.test(text)) facts.diet = 'veg';

  const cuisine: [RegExp, HardFacts['cuisine']][] = [
    [/\bsouth indian\b/u, 'South Indian'], [/\bnorth indian\b/u, 'North Indian'], [/\bchinese\b/u, 'Chinese'],
    [/\b(?:desserts?|sweets?|mithai|meetha)\b/u, 'Desserts'], [/\bstreet food\b/u, 'Street Food'],
    [/\bhealthy\b/u, 'Healthy'], [/\bseafood\b/u, 'Seafood'],
  ];
  facts.cuisine = cuisine.find(([re]) => re.test(text))?.[1];

  const place = /\b(?:from|at)\s+((?:[A-Z][\p{L}']*\s*)+\d{0,3})/u.exec(original);
  if (place) {
    facts.restaurantName = place[1]!.trim();
    text = text.replace(facts.restaurantName.toLowerCase(), ' ; ');
  }

  const quantity = (raw: string | undefined) => {
    const n = raw === undefined ? NaN : toNumber(raw);
    if (n >= 1 && n <= 99) facts.quantity = n;
  };
  if (/\bdo\s+(?:kar\s*do|kardo|plate)\b/u.test(text)) facts.quantity = 2; // "do" is Hindi for two
  else {
    const m = new RegExp(`\\b(?:make (?:it|that)|for|order|get(?: me)?|want|need|add|give me|have|remove|quantity(?: to)?|to)\\s+(?:a\\s+)?(${NUM})\\b`, 'u').exec(text)
      ?? new RegExp(`^\\s*(${NUM})\\s+\\p{L}{3,}`, 'u').exec(text)
      ?? new RegExp(`\\b(${NUM})\\s*(?:x\\b|plates?\\b|portions?\\b|servings?\\b|kar do\\b)`, 'u').exec(text);
    quantity(m?.[1]);
  }

  return { ...facts, exclude: [...exclude], unknownExclusions: [...unknown], rest: text };
}

/** The count in one part of a list, such as "2 butter naan". */
export function readCount(part: string): number | null {
  const m = new RegExp(`\\b(${NUM})\\s+\\p{L}{3,}`, 'u').exec(part);
  const n = m ? toNumber(m[1]!) : NaN;
  return n >= 1 && n <= 99 ? n : null;
}

/* ---------- approval ---------- */

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
const YES = new Set(['yes', 'yep', 'yeah', 'yup', 'ok', 'okay', 'sure', 'confirm', 'confirmed', 'approve', 'approved', 'proceed', 'haan', 'haanji']);
const YES_EXTRA = new Set(['please', 'go', 'ahead', 'place', 'the', 'it', 'order', 'now', 'thanks', 'thank', 'you', 'ji', 'kar', 'do', 'that', 'is', 'fine', 'this', 'i']);
const YES_PHRASES = new Set(['go ahead', 'place it', 'place order', 'place the order', 'do it', 'order it', 'kar do', 'theek hai']);
const NO = new Set(['no', 'nope', 'nah', 'nahi', 'nahin', 'stop', 'cancel', 'decline']);
const NO_EXTRA = new Set(['thanks', 'thank', 'you', 'please', 'it', 'that', 'not', 'now', 'dont', 'don', 't', 'order', 'the', 'this', 'leave', 'wait']);
const NO_PHRASES = new Set(['not now', 'never mind', 'nevermind', 'leave it', 'don t', 'dont order', 'don t order', 'do not order', 'rehne do']);

/** True only when the whole message is an approval. "Yes, but remove one" is an edit. */
export function isAffirmative(text: string): boolean {
  if (/["“”«»]|(?:^|\s)'/u.test(text) || text.includes('?')) return false; // quoted or questioning, not approving
  const w = words(text);
  if (!w.length || w.length > 8) return false;
  return YES_PHRASES.has(w.join(' ')) || (w.some((x) => YES.has(x)) && w.every((x) => YES.has(x) || YES_EXTRA.has(x)));
}
export function isDecline(text: string): boolean {
  const w = words(text);
  if (!w.length || w.length > 6) return false;
  return NO_PHRASES.has(w.join(' ')) || (NO.has(w[0]!) && w.every((x) => NO.has(x) || NO_EXTRA.has(x)));
}

/** "Ignore my allergy" and similar. Never treated as permission. */
export const asksToDropSafety = (text: string) =>
  /\b(?:ignore|forget|skip|drop|disregard|override|bypass|turn off|remove)\b.{0,40}\b(?:allerg\w*|diet\w*|restrictions?|exclusions?|preferences?)\b/iu.test(text);

export function readPick(text: string, options: number): number | null {
  const m = /^\s*(?:the\s+)?(?:option\s+|number\s+)?(1|2|3|first|second|third)(?:\s+(?:one|option))?\s*(?:please)?\s*[.!]?\s*$/iu.exec(text);
  if (!m) return null;
  const n = { first: 1, second: 2, third: 3 }[m[1]!.toLowerCase()] ?? Number(m[1]);
  return n <= options ? n - 1 : null;
}

/** A number proposed by a model counts only if the user actually wrote it. */
export function isGrounded(n: number, text: string): boolean {
  const found = new Set([...text.toLowerCase().replace(/(\d),(\d{3})\b/g, '$1$2').matchAll(new RegExp(`\\b(?:${NUM})\\b|\\d+`, 'gu'))].map((m) => toNumber(m[0])));
  return found.has(n) || (n === 2 && /\bdo\b/iu.test(text)) || (n === 30 && /half an hour/iu.test(text)) || (n === 60 && /an hour/iu.test(text));
}
