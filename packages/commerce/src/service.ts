import { createHash, randomBytes } from 'node:crypto';
import { Prisma, type Db, type Tx } from '@twiggy/db';
import {
  HIGH_VALUE_THRESHOLD, addressProblem,
  type Allergen, type Cart, type CartInput, type City, type Constraints, type Diet, type DishSummary, type Filters,
  type MenuData, type Order, type OrderRoute, type OrderStatus, type PaymentMethod, type PlaceResult, type Preview, type SearchData, type VegType,
} from '@twiggy/contracts';
import {
  DomainError, HIGH_VALUE_PAISE, distanceKm, etaMinutes, matchesQuery, mergeConstraints, normaliseAllergens,
  resolveRules, safetyReasons, spiceReasons, stricterDiet, toPaise, toRupees, withinBudget, type Reason, type Rules,
} from './rules.ts';

export interface Clock { now(): Date }
export const systemClock: Clock = { now: () => new Date() };

const PREVIEW_TTL_MS = 5 * 60_000;
const CHALLENGE_TTL_MS = 3 * 60_000;
/** Restaurants one customer can fill carts at together. Confirming them all stays within one chat turn. */
const MAX_CARTS = 5;
/** Seconds after placement. This demo clock is independent of the displayed ETA. */
export const TIMELINE: readonly [OrderStatus, number][] = [
  ['PLACED', 0], ['ACCEPTED', 15], ['PREPARING', 45], ['OUT_FOR_DELIVERY', 90], ['DELIVERED', 135],
];
export const TERMINAL: readonly OrderStatus[] = ['DELIVERED', 'CANCELLED'];

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');

const cartInclude = { lines: { include: { dish: { include: { restaurant: true } } }, orderBy: { id: 'asc' } } } satisfies Prisma.CartInclude;
type CartRow = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
type DishRow = CartRow['lines'][number]['dish'];
type ProfileRow = Prisma.ProfileGetPayload<object>;
type RestaurantRow = Prisma.RestaurantGetPayload<object>;
interface Line { dish: DishRow; quantity: number }

const orderInclude = { lines: { orderBy: { id: 'asc' } }, events: { orderBy: { id: 'asc' } } } satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

const ruleDish = (d: Pick<DishRow, 'vegType' | 'jainFriendly' | 'spiceLevel' | 'allergens' | 'pricePaise'>) => ({
  vegType: d.vegType as VegType, jainFriendly: d.jainFriendly, spiceLevel: d.spiceLevel,
  allergens: d.allergens as Allergen[], pricePaise: d.pricePaise,
});
const ruleProfile = (p: ProfileRow) => ({
  diet: p.diet as Diet, allergens: p.allergens as Allergen[], budgetPaise: p.budgetPaise,
});
const byRank = (a: DishSummary, b: DishSummary) =>
  b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.price - b.price || (a.dish_id < b.dish_id ? -1 : 1);

function readCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const n = Number(Buffer.from(cursor, 'base64url').toString());
  if (!Number.isInteger(n) || n < 0 || n > 10_000) throw new DomainError('INVALID_INPUT', 'Unknown cursor.');
  return n;
}
function page<T>(items: T[], cursor: string | undefined, limit: number) {
  const start = readCursor(cursor);
  const next = start + limit < items.length ? Buffer.from(String(start + limit)).toString('base64url') : null;
  return { items: items.slice(start, start + limit), next };
}

export class Commerce {
  constructor(private readonly db: Db, private readonly clock: Clock = systemClock) {}

  /* ---------- shared helpers ---------- */

  private async profile(tx: Tx, userId: string): Promise<ProfileRow> {
    const profile = await tx.profile.findUnique({ where: { userId } });
    if (!profile) throw new DomainError('NOT_FOUND', 'Profile not found.');
    return profile;
  }

  /** The user row is the first lock of every commerce write, which serialises writes per user. */
  private async lockUser(tx: Tx, userId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  }

  /** The current cart comes first. Any others belong to other restaurants and are never empty. */
  private async carts(tx: Tx, userId: string): Promise<CartRow[]> {
    return tx.cart.findMany({ where: { userId }, include: cartInclude, orderBy: [{ active: 'desc' }, { version: 'desc' }] });
  }

  private etaFor(dishes: { prepMinutes: number }[], restaurant: RestaurantRow, profile: ProfileRow) {
    return etaMinutes(dishes.map((d) => d.prepMinutes), distanceKm(restaurant, profile));
  }

  private toCart(row: { version: number; constraints: Prisma.JsonValue }, lines: Line[], profile: ProfileRow): Cart {
    const constraints = row.constraints as Constraints;
    const rules = resolveRules(ruleProfile(profile), constraints);
    const restaurant = lines[0]?.dish.restaurant;
    return {
      version: row.version,
      restaurant_id: restaurant?.id ?? null,
      restaurant_name: restaurant?.name ?? null,
      delivery_city: profile.city as City,
      items: lines.map(({ dish, quantity }) => ({
        dish_id: dish.id,
        name: dish.name,
        veg_type: dish.vegType as VegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        allergens: dish.allergens as Allergen[],
        unit_price: toRupees(dish.pricePaise),
        quantity,
        line_total: toRupees(dish.pricePaise * quantity),
      })),
      total: toRupees(totalPaise(lines)),
      currency: 'INR',
      eta_minutes: restaurant ? this.etaFor(lines.map((l) => l.dish), restaurant, profile) : null,
      budget: { limit: toRupees(rules.budgetPaise), exclusive: rules.budgetExclusive, source: rules.budgetSource },
      constraints,
    };
  }

  /** Also stops accounts saved before addresses were checked. The address itself stays out of the message, which agents read. */
  private assertDeliverable(profile: ProfileRow): void {
    if (addressProblem(profile.address, profile.city as City)) {
      throw new DomainError('CITY_MISMATCH', `Your saved delivery address is not in ${profile.city}, so nothing can be ordered. Correct the address or the city in your preferences.`, { field: 'address' });
    }
  }

  /** Full check of a prospective cart. Used by every write, preview and placement. */
  private assertOrderable(lines: Line[], profile: ProfileRow, constraints: Constraints): void {
    const restaurant = lines[0]!.dish.restaurant;
    const conflict = lines.find((l) => l.dish.restaurantId !== restaurant.id);
    if (conflict) {
      throw new DomainError('RESTAURANT_CONFLICT', `Your cart already has dishes from ${restaurant.name}. One order covers one restaurant.`, {
        restaurant_id: restaurant.id,
      });
    }
    if (restaurant.city !== profile.city) {
      throw new DomainError('CITY_MISMATCH', `${restaurant.name} is in ${restaurant.city} and cannot deliver to ${profile.city}.`);
    }
    if (!restaurant.isOpen) throw new DomainError('CLOSED', `${restaurant.name} is closed.`, { restaurant_id: restaurant.id });

    const rules = resolveRules(ruleProfile(profile), constraints);
    for (const { dish } of lines) {
      const reason = [...safetyReasons(ruleDish(dish), rules), ...spiceReasons(ruleDish(dish), rules)][0];
      if (reason) throw new DomainError(reason.code, `${dish.name} cannot be ordered. ${reason.message}`, { dish_id: dish.id });
    }
    const total = totalPaise(lines);
    if (!withinBudget(total, rules)) {
      const limit = toRupees(rules.budgetPaise);
      throw new DomainError(
        'OVER_BUDGET',
        `That comes to ₹${toRupees(total)}, ${rules.budgetExclusive ? 'not under' : 'above'} your ₹${limit} limit.`,
        {
          projected_total: toRupees(total), limit, exclusive: rules.budgetExclusive,
          requires_extra_confirmation: total > HIGH_VALUE_PAISE, extra_confirmation_above: HIGH_VALUE_THRESHOLD,
        },
      );
    }
    const eta = this.etaFor(lines.map((l) => l.dish), restaurant, profile);
    if (rules.maxEta !== undefined && eta > rules.maxEta) {
      throw new DomainError('ETA_EXCEEDED', `Delivery would take ${eta} minutes, over your ${rules.maxEta}-minute limit.`, {
        eta_minutes: eta, limit: rules.maxEta,
      });
    }
  }

  /* ---------- catalogue ---------- */

  private async catalogueRules(userId: string, filters: Filters) {
    const profile = await this.profile(this.db, userId);
    if (filters.city && filters.city !== profile.city) {
      throw new DomainError('CITY_MISMATCH', `Delivery is set to ${profile.city}. Change the profile city to browse ${filters.city}.`);
    }
    const cart = await this.db.cart.findFirst({ where: { userId, active: true } });
    const kept = (cart?.constraints ?? {}) as Constraints;
    const limits: Constraints = {
      // Safety limits already set for this meal carry over to browsing.
      diet: stricterDiet(stricterDiet(kept.diet, filters.diet), filters.veg ? 'veg' : undefined),
      exclude_allergens: normaliseAllergens([...(kept.exclude_allergens ?? []), ...(filters.allergens ?? [])]),
      max_total: filters.max_total ?? kept.max_total,
      max_total_exclusive: filters.max_total === undefined ? kept.max_total_exclusive : filters.max_total_exclusive,
      max_eta_minutes: filters.max_eta_minutes,
      min_spice: filters.min_spice,
      max_spice: filters.max_spice,
    };
    return { profile, rules: resolveRules(ruleProfile(profile), limits) };
  }

  private dishReasons(dish: Prisma.DishGetPayload<object>, eta: number, rules: Rules, filters: Filters): Reason[] {
    const reasons = [...safetyReasons(ruleDish(dish), rules), ...spiceReasons(ruleDish(dish), rules)];
    if (filters.max_price !== undefined && dish.pricePaise > toPaise(filters.max_price)) {
      reasons.push({ code: 'OVER_PRICE', message: `It costs ₹${toRupees(dish.pricePaise)}, above the ₹${filters.max_price} price limit.` });
    }
    if (rules.maxEta !== undefined && eta > rules.maxEta) {
      reasons.push({ code: 'ETA_EXCEEDED', message: `Delivery would take ${eta} minutes, over the ${rules.maxEta}-minute limit.` });
    }
    // Budget comes last, so "over budget" in a search means nothing else was wrong.
    const total = dish.pricePaise * (filters.quantity ?? 1);
    if (!withinBudget(total, rules)) {
      reasons.push({ code: 'OVER_BUDGET', message: `The total would be ₹${toRupees(total)}, over the ₹${toRupees(rules.budgetPaise)} limit.` });
    }
    return reasons;
  }

  private summary(dish: Prisma.DishGetPayload<object>, eta: number): DishSummary {
    return {
      dish_id: dish.id, name: dish.name, price: toRupees(dish.pricePaise), rating: dish.rating,
      veg_type: dish.vegType as VegType, jain_friendly: dish.jainFriendly, spice_level: dish.spiceLevel,
      allergens: dish.allergens as Allergen[], prep_minutes: dish.prepMinutes, eta_minutes: eta,
    };
  }

  async searchRestaurants(userId: string, filters: Filters): Promise<SearchData> {
    const { profile, rules } = await this.catalogueRules(userId, filters);
    const restaurants = await this.db.restaurant.findMany({
      where: { city: profile.city, cuisine: filters.cuisine, rating: { gte: filters.min_rating ?? 0 } },
      include: { dishes: true },
    });
    const excluded = new Map<Reason['code'], { count: number; lowest?: number }>();
    const found = restaurants.flatMap((r) => {
      const matches = filters.query ? r.dishes.filter((d) => matchesQuery(filters.query!, d.name, r.name)) : r.dishes;
      const dishes: DishSummary[] = [];
      for (const d of matches) {
        const eta = this.etaFor([d], r, profile);
        const reason = r.isOpen ? this.dishReasons(d, eta, rules, filters)[0] : { code: 'CLOSED' as const };
        if (!reason) {
          dishes.push(this.summary(d, eta));
          continue;
        }
        const entry = excluded.get(reason.code) ?? { count: 0 };
        entry.count += 1;
        if (reason.code === 'OVER_BUDGET') {
          const total = toRupees(d.pricePaise * (filters.quantity ?? 1));
          entry.lowest = Math.min(entry.lowest ?? total, total);
        }
        excluded.set(reason.code, entry);
      }
      dishes.sort(byRank);
      // Closed places stay visible, without dishes, so nobody has to guess why they are missing.
      if (!dishes.length && (r.isOpen || !matches.length)) return [];
      return [{ r, dishes }];
    });
    found.sort((a, b) => {
      const [x, y] = [a.dishes[0], b.dishes[0]];
      if (x && y) return byRank(x, y);
      return Number(!x) - Number(!y) || (a.r.id < b.r.id ? -1 : 1);
    });
    const { items, next } = page(found, filters.cursor, filters.limit ?? 10);
    return {
      restaurants: items.map(({ r, dishes }) => ({
        restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, is_open: r.isOpen,
        open_hours: r.openHours, matching_dishes: dishes.slice(0, 5),
      })),
      next_cursor: next,
      excluded: [...excluded].map(([code, { count, lowest }]) => ({
        code, count, ...(lowest === undefined ? {} : { lowest_total: lowest }),
      })),
    };
  }

  async getMenu(userId: string, restaurantId: string, filters: Filters): Promise<MenuData> {
    const { profile, rules } = await this.catalogueRules(userId, filters);
    const r = await this.db.restaurant.findUnique({ where: { id: restaurantId }, include: { dishes: true } });
    if (!r || (filters.cuisine && r.cuisine !== filters.cuisine) || r.rating < (filters.min_rating ?? 0)) {
      throw new DomainError('NOT_FOUND', 'No such restaurant.');
    }
    const blocked: Reason[] = [];
    if (r.city !== profile.city) blocked.push({ code: 'CITY_MISMATCH', message: `${r.name} does not deliver to ${profile.city}.` });
    if (!r.isOpen) blocked.push({ code: 'CLOSED', message: `${r.name} is closed.` });
    const dishes = r.dishes
      .filter((d) => !filters.query || matchesQuery(filters.query, d.name, r.name))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((d) => {
        const eta = this.etaFor([d], r, profile);
        const reasons = [...blocked, ...this.dishReasons(d, eta, rules, filters)];
        return { ...this.summary(d, eta), eligibility: { eligible: reasons.length === 0, reasons } };
      });
    const { items, next } = page(dishes, filters.cursor, filters.limit ?? 50);
    return {
      restaurant_id: r.id, name: r.name, cuisine: r.cuisine, is_open: r.isOpen, open_hours: r.openHours,
      dishes: items, next_cursor: next,
    };
  }

  /* ---------- cart ---------- */

  async viewCart(userId: string, includeSeparate = false): Promise<Cart> {
    const profile = await this.profile(this.db, userId);
    const [cart, ...others] = await this.carts(this.db, userId);
    return {
      ...this.toCart(cart ?? { version: 1, constraints: {} }, cart?.lines ?? [], profile),
      ...(includeSeparate ? { separate: others.map((c) => this.toCart(c, c.lines, profile)) } : {}),
    };
  }

  /** The cart a write acts on. Only separate_order, or an empty current cart, can reach another one. */
  private async cartFor(tx: Tx, userId: string, all: CartRow[], input: CartInput, dish: DishRow): Promise<CartRow> {
    const active = all[0]!;
    if (!input.separate_order && active.lines.length) return active;
    const holding = (dishId: string) => all.find((c) => c.lines.some((l) => l.dishId === dishId));
    if (input.action === 'swap') return holding(input.replace_dish_id!) ?? active;
    const same = all.find((c) => c.lines[0]?.dish.restaurantId === dish.restaurantId);
    if (same) return same;
    if (!active.lines.length || input.action === 'remove') return active;
    if (all.length >= MAX_CARTS) throw new DomainError('CONFLICT', `You can order from ${MAX_CARTS} restaurants at a time. Place or remove one first.`);
    return tx.cart.create({ data: { userId, active: false }, include: cartInclude });
  }

  async updateCart(userId: string, input: CartInput): Promise<Cart> {
    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, userId);
      const profile = await this.profile(tx, userId);
      const all = await this.carts(tx, userId);
      if (!all.length) all.push(await tx.cart.create({ data: { userId }, include: cartInclude }));
      const active = all[0]!;
      if (input.expected_version !== undefined && input.expected_version !== active.version) {
        throw new DomainError('STALE_CART', 'The cart changed since you last saw it.', { version: active.version });
      }
      const dish = await tx.dish.findUnique({ where: { id: input.dish_id }, include: { restaurant: true } });
      if (!dish) throw new DomainError('NOT_FOUND', `No dish ${input.dish_id}.`);
      const cart = await this.cartFor(tx, userId, all, input, dish);

      let kept = cart.constraints as Constraints;
      if (cart.id !== active.id) {
        // Money, time and spice limits belong to one order. Safety limits follow the customer to every order.
        const safety = active.constraints as Constraints;
        const exclude = normaliseAllergens([...(kept.exclude_allergens ?? []), ...(safety.exclude_allergens ?? [])]);
        kept = { ...kept, diet: stricterDiet(kept.diet, safety.diet), ...(exclude.length ? { exclude_allergens: exclude } : {}) };
      }
      let constraints = mergeConstraints(kept, input.constraints, profile.budgetPaise);
      const action = input.action ?? 'add';
      const lines: Line[] = cart.lines.map((l) => ({ dish: l.dish, quantity: l.quantity }));
      const at = lines.findIndex((l) => l.dish.id === dish.id);

      if (action === 'remove') {
        if (at < 0) throw new DomainError('NOT_FOUND', `${dish.name} is not in the cart.`);
        lines.splice(at, 1);
      } else if (action === 'swap') {
        const old = lines.findIndex((l) => l.dish.id === input.replace_dish_id);
        if (old < 0) throw new DomainError('NOT_FOUND', 'The dish to replace is not in the cart.');
        if (at >= 0) throw new DomainError('CONFLICT', `${dish.name} is already in the cart.`);
        lines[old] = { dish, quantity: input.quantity ?? lines[old]!.quantity };
      } else {
        const quantity = (action === 'add' && at >= 0 ? lines[at]!.quantity : 0) + (input.quantity ?? 1);
        if (quantity > 99) throw new DomainError('INVALID_INPUT', 'A line can hold at most 99.');
        if (at >= 0) lines[at] = { dish, quantity };
        else lines.push({ dish, quantity });
      }
      // Removing a line must always be possible, even if the rest needs attention at preview.
      if (action !== 'remove') this.assertOrderable(lines, profile, constraints);
      const others = all.filter((c) => c.id !== cart.id && c.lines.length);
      const restaurantId = lines[0]?.dish.restaurantId ?? null;
      if (others.some((c) => c.restaurantId === restaurantId)) {
        throw new DomainError('CONFLICT', `You already have a cart at ${dish.restaurant.name}. Add ${dish.name} there instead.`);
      }

      // An emptied cart ends the meal: its budget, time and spice limits go, its safety limits stay.
      if (!lines.length) constraints = { diet: constraints.diet, exclude_allergens: constraints.exclude_allergens };

      // The cart just edited becomes the current one.
      if (cart.id !== active.id) {
        if (active.lines.length) await tx.cart.update({ where: { id: active.id }, data: { active: false } });
        else await tx.cart.delete({ where: { id: active.id } });
      }
      await tx.cartLine.deleteMany({ where: { cartId: cart.id } });
      for (const l of lines) await tx.cartLine.create({ data: { cartId: cart.id, dishId: l.dish.id, quantity: l.quantity } });
      const saved = await tx.cart.update({
        where: { id: cart.id },
        data: {
          active: true,
          // Higher than every other cart, so the newest view of the carts can always be told from an older one.
          version: Math.max(cart.version, ...all.map((c) => c.version)) + 1,
          restaurantId,
          constraints: constraints as Prisma.InputJsonObject,
        },
      });
      return {
        ...this.toCart(saved, lines, profile),
        ...(input.separate_order ? { separate: others.map((c) => this.toCart(c, c.lines, profile)) } : {}),
      };
    });
  }

  /** Deliberate "start over" from the cart panel, at every restaurant. Drops meal limits; the saved profile still applies. */
  async clearCart(userId: string): Promise<Cart> {
    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, userId);
      const profile = await this.profile(tx, userId);
      const [cart] = await this.carts(tx, userId);
      if (!cart) return this.toCart({ version: 1, constraints: {} }, [], profile);
      await tx.cart.deleteMany({ where: { userId, active: false } });
      return this.toCart(await this.emptyCart(tx, cart.id), [], profile);
    });
  }
  private async emptyCart(tx: Tx, cartId: string) {
    await tx.cartLine.deleteMany({ where: { cartId } });
    return tx.cart.update({ where: { id: cartId }, data: { version: { increment: 1 }, restaurantId: null, constraints: {} } });
  }

  /* ---------- checkout ---------- */

  private snapshot(cart: CartRow, profile: ProfileRow, eta: number): string {
    return sha256(JSON.stringify([
      cart.userId, cart.id, cart.version, profile.version, profile.city, profile.address, profile.lat, profile.lng,
      profile.diet, [...profile.allergens].sort(), profile.budgetPaise,
      Object.entries(cart.constraints as Constraints).sort(([a], [b]) => (a < b ? -1 : 1)),
      cart.lines.map((l) => [l.dishId, l.quantity, l.dish.pricePaise, l.dish.restaurantId]).sort(),
      totalPaise(cart.lines), eta,
    ]));
  }

  private async issueConfirmation(tx: Tx, cart: CartRow, profile: ProfileRow, hash: string, stage: 1 | 2) {
    const now = this.clock.now();
    await tx.confirmation.updateMany({
      where: { cartId: cart.id, consumedAt: null, revokedAt: null }, data: { revokedAt: now },
    });
    const token = randomToken();
    const expiresAt = new Date(now.getTime() + (stage === 1 ? PREVIEW_TTL_MS : CHALLENGE_TTL_MS));
    await tx.confirmation.create({
      data: {
        digest: sha256(token), userId: cart.userId, cartId: cart.id, cartVersion: cart.version,
        profileVersion: profile.version, snapshotHash: hash, stage, expiresAt,
      },
    });
    return { confirmation_id: token, expires_at: expiresAt.toISOString() };
  }

  /** Without includeSeparate only the current cart is previewed, as it is for a client that never made another. */
  async previewOrder(userId: string, includeSeparate = false): Promise<Preview> {
    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, userId);
      const profile = await this.profile(tx, userId);
      const all = await this.carts(tx, userId);
      const carts = (includeSeparate ? all : all.slice(0, 1)).filter((c) => c.lines.length);
      if (!carts.length) throw new DomainError('EMPTY_CART', 'The cart is empty.');
      this.assertDeliverable(profile);
      await tx.confirmation.updateMany({ where: { userId, consumedAt: null, revokedAt: null }, data: { revokedAt: this.clock.now() } });
      // An exclusion stated for one of these orders is checked on all of them.
      const limits = carts.map((c) => c.constraints as Constraints);
      const diet = limits.map((l) => l.diet).reduce(stricterDiet, undefined);
      const exclude = normaliseAllergens(limits.flatMap((l) => l.exclude_allergens ?? []));
      const previews: Omit<Preview, 'separate'>[] = [];
      for (const [i, cart] of carts.entries()) {
        this.assertOrderable(cart.lines, profile, { ...limits[i], diet, exclude_allergens: exclude });
        const view = this.toCart(cart, cart.lines, profile);
        const issued = await this.issueConfirmation(tx, cart, profile, this.snapshot(cart, profile, view.eta_minutes!), 1);
        previews.push({ cart: view, ...issued, requires_extra_confirmation: totalPaise(cart.lines) > HIGH_VALUE_PAISE });
      }
      return { ...previews[0]!, ...(includeSeparate ? { separate: previews.slice(1) } : {}) };
    });
  }
  async placeOrder(userId: string, confirmationId: string): Promise<PlaceResult> {
    return this.db.$transaction(async (tx) => {
      await this.lockUser(tx, userId);
      const now = this.clock.now();
      const conf = await tx.confirmation.findFirst({
        where: { digest: sha256(confirmationId), userId }, include: { order: { select: { id: true } } },
      });
      const invalid = (reason: string) =>
        new DomainError('INVALID_CONFIRMATION', 'That approval is not valid. Preview the order again.', { reason });
      if (!conf) throw invalid('unknown');
      if (conf.consumedAt) {
        throw new DomainError('ALREADY_USED', 'That approval was already used.', conf.order ? { order_id: conf.order.id } : undefined);
      }
      if (conf.revokedAt) throw invalid('superseded');
      if (conf.expiresAt <= now) throw invalid('expired');

      const profile = await this.profile(tx, userId);
      const read = () => tx.cart.findFirst({ where: { id: conf.cartId, userId }, include: cartInclude });
      const cart = await read();
      const stale = () => new DomainError('STALE_CART', 'Something changed since the preview. Preview the order again.');
      if (!cart?.lines.length || cart.version !== conf.cartVersion || profile.version !== conf.profileVersion) throw stale();
      // Hold catalogue rows so price and availability cannot move before commit.
      await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${cart.restaurantId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM dishes WHERE id IN (${Prisma.join(cart.lines.map((l) => l.dishId))}) ORDER BY id FOR SHARE`;
      const fresh = (await read())!;
      this.assertDeliverable(profile);
      this.assertOrderable(fresh.lines, profile, fresh.constraints as Constraints);
      const view = this.toCart(fresh, fresh.lines, profile);
      const hash = this.snapshot(fresh, profile, view.eta_minutes!);
      if (hash !== conf.snapshotHash) throw stale();

      const total = totalPaise(fresh.lines);
      await tx.confirmation.update({ where: { digest: conf.digest }, data: { consumedAt: now } });
      if (total > HIGH_VALUE_PAISE && conf.stage === 1) {
        const issued = await this.issueConfirmation(tx, fresh, profile, hash, 2);
        return {
          requires_extra_confirmation: true,
          message: `No order was placed. ₹${toRupees(total)} is above ₹${HIGH_VALUE_THRESHOLD}, so the user must approve this total a second time.`,
          cart: view,
          ...issued,
        };
      }
      const restaurant = fresh.lines[0]!.dish.restaurant;
      const order = await tx.order.create({
        data: {
          userId, restaurantId: restaurant.id, restaurantName: restaurant.name, confirmationDigest: conf.digest,
          deliveryCity: profile.city, deliveryAddress: profile.address, deliveryLat: profile.lat, deliveryLng: profile.lng,
          totalPaise: total, etaMinutes: view.eta_minutes!, status: 'PLACED',
          nextTransitionAt: new Date(now.getTime() + TIMELINE[1]![1] * 1000), createdAt: now, updatedAt: now,
          lines: {
            create: fresh.lines.map(({ dish, quantity }) => ({
              dishId: dish.id, name: dish.name, vegType: dish.vegType, jainFriendly: dish.jainFriendly,
              spiceLevel: dish.spiceLevel, allergens: dish.allergens, unitPricePaise: dish.pricePaise, quantity,
            })),
          },
          events: { create: { userId, status: 'PLACED', at: now } },
        },
        include: orderInclude,
      });
      if (fresh.active) await this.emptyCart(tx, fresh.id);
      else await tx.cart.delete({ where: { id: fresh.id } });
      return toOrder(order);
    }, { timeout: 15000 });
  }

  /* ---------- orders ---------- */

  private async catchUp(userId: string, orderId: string) {
    if (process.env.VERCEL !== '1') return;
    const owned = await this.db.order.findFirst({ where: { id: orderId, userId }, select: { id: true } });
    if (!owned) return;
    for (let i = 0; i < TIMELINE.length; i++) {
      if (!await this.advanceOrders(orderId)) break;
    }
  }

  async trackOrder(userId: string, orderId: string): Promise<Order> {
    await this.catchUp(userId, orderId);
    const order = await this.db.order.findFirst({ where: { id: orderId, userId }, include: orderInclude });
    if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
    return toOrder(order);
  }

  /** Map data for the owner. The rider is simulated, so times come from the order clock. */
  async orderRoute(userId: string, orderId: string): Promise<OrderRoute> {
    const o = await this.db.order.findFirst({ where: { id: orderId, userId }, include: { events: true, restaurant: { select: { lat: true, lng: true } } } });
    if (!o) throw new DomainError('NOT_FOUND', 'Order not found.');
    const at = (status: OrderStatus) => {
      if (o.status === 'CANCELLED') return null;
      const seconds = TIMELINE.find(([s]) => s === status)![1];
      return (o.events.find((e) => e.status === status)?.at ?? new Date(o.createdAt.getTime() + seconds * 1000)).toISOString();
    };
    const to = { lat: o.deliveryLat, lng: o.deliveryLng };
    return {
      order_id: o.id, restaurant: o.restaurant, delivery: { address: o.deliveryAddress, ...to },
      distance_km: Number(distanceKm(o.restaurant, to).toFixed(2)),
      departs_at: at('OUT_FOR_DELIVERY'), arrives_at: at('DELIVERED'), server_time: this.clock.now().toISOString(),
    };
  }

  async cancelOrder(userId: string, orderId: string): Promise<Order> {
    await this.catchUp(userId, orderId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id: orderId, userId }, include: orderInclude });
      if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
      if (order.status === 'CANCELLED') return toOrder(order);
      if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
        throw new DomainError('TOO_LATE_TO_CANCEL', 'The restaurant has started preparing this order, so it cannot be cancelled.', { status: order.status });
      }
      const now = this.clock.now();
      return toOrder(await tx.order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED', nextTransitionAt: null, updatedAt: now, events: { create: { userId, status: 'CANCELLED', at: now } } },
        include: orderInclude,
      }));
    });
  }

  /** Payment after delivery. Simulated: nothing is charged. Paying twice returns the first payment. */
  async payOrder(userId: string, orderId: string, method: PaymentMethod): Promise<Order> {
    await this.catchUp(userId, orderId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id: orderId, userId }, include: orderInclude });
      if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
      if (order.paidAt) return toOrder(order);
      if (order.status !== 'DELIVERED') {
        throw new DomainError('CONFLICT', order.status === 'CANCELLED' ? 'This order was cancelled, so there is nothing to pay.' : 'You pay after the order is delivered.', { status: order.status });
      }
      return toOrder(await tx.order.update({
        where: { id: orderId },
        data: { paymentMethod: method, paymentReference: `TG-${randomBytes(4).toString('hex').toUpperCase()}`, paidAt: this.clock.now() },
        include: orderInclude,
      }));
    });
  }

  /**
   * Move due orders forward one step each. SKIP LOCKED lets several workers share the queue.
   * Returns the number moved, so the caller can loop until overdue work is drained.
   */
  async advanceOrders(onlyOrderId?: string): Promise<number> {
    return this.db.$transaction(async (tx) => {
      const now = this.clock.now();
      const only = onlyOrderId ? Prisma.sql`AND id = ${onlyOrderId}::uuid` : Prisma.empty;
      const due = await tx.$queryRaw<{ id: string; user_id: string; status: OrderStatus; created_at: Date }[]>`
        SELECT id, user_id, status, created_at FROM orders
        WHERE next_transition_at <= ${now} AND status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY') ${only}
        ORDER BY next_transition_at LIMIT 50 FOR UPDATE SKIP LOCKED`;
      for (const o of due) {
        const step = TIMELINE.findIndex(([s]) => s === o.status) + 1;
        const [status] = TIMELINE[step]!;
        const after = TIMELINE[step + 1];
        await tx.order.update({
          where: { id: o.id },
          data: {
            status, updatedAt: now,
            nextTransitionAt: after ? new Date(o.created_at.getTime() + after[1] * 1000) : null,
            events: { create: { userId: o.user_id, status, at: now } },
          },
        });
      }
      return due.length;
    });
  }

  async orderEvents(userId: string, orderId: string, afterId: number) {
    return this.db.orderEvent.findMany({ where: { orderId, userId, id: { gt: afterId } }, orderBy: { id: 'asc' } });
  }
}

const totalPaise = (lines: { dish: { pricePaise: number }; quantity: number }[]) =>
  lines.reduce((sum, l) => sum + l.dish.pricePaise * l.quantity, 0);

function toOrder(o: OrderRow): Order {
  return {
    order_id: o.id, restaurant_id: o.restaurantId, restaurant_name: o.restaurantName, delivery_city: o.deliveryCity as City,
    items: o.lines.map((l) => ({
      dish_id: l.dishId, name: l.name, veg_type: l.vegType as VegType, jain_friendly: l.jainFriendly,
      spice_level: l.spiceLevel, allergens: l.allergens as Allergen[], unit_price: toRupees(l.unitPricePaise),
      quantity: l.quantity, line_total: toRupees(l.unitPricePaise * l.quantity),
    })),
    total: toRupees(o.totalPaise), currency: 'INR', eta_minutes: o.etaMinutes, status: o.status as OrderStatus,
    payment: {
      status: o.paidAt ? 'paid' : o.status === 'DELIVERED' ? 'due' : 'not_due',
      method: o.paymentMethod as PaymentMethod | null, reference: o.paymentReference, paid_at: o.paidAt?.toISOString() ?? null,
    },
    created_at: o.createdAt.toISOString(), updated_at: o.updatedAt.toISOString(),
    history: o.events.map((e) => ({ event_id: e.id, status: e.status as OrderStatus, at: e.at.toISOString() })),
  };
}
