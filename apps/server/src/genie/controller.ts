import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Logger } from 'pino';
import {
  HIGH_VALUE_THRESHOLD, TOOLS, cartsIn, totalOf,
  type Cart, type CartInput, type Challenge, type ChatEvent, type ChatRequest, type Constraints, type DishSummary, type DisplayedPreview,
  type ErrorBody, type Filters, type Order, type Profile, type SearchData, type ToolInput, type ToolName, type ToolResult, type Usage,
} from '@twiggy/contracts';
import { DomainError, matchesQuery, normaliseAllergens, stricterDiet, tokens, type Clock, type Identity } from '@twiggy/commerce';
import type { Db, Prisma } from '@twiggy/db';
import { ModelError, ground, type Interpreter, type Request, type Wish } from './interpreter.ts';
import { asksToDropSafety, isAffirmative, isDecline, readPick } from './text.ts';

const MAX_CALLS = 8;
/** One cart read, then a search and an add per dish, then the preview: exactly MAX_CALLS. */
const MAX_WISHES = 3;
const LEASE_MS = 90_000;
/** How long an Auto-order bill stays on screen, with a Stop button, before it may be placed. */
const AUTO_SECONDS = 6;

interface Option { dish_id: string; name: string }
type Offer =
  | { type: 'add'; options: Option[]; quantity: number }
  | { type: 'cancel_order'; order_id: string };
interface State {
  constraints: Constraints;
  /** Set only by tool results. The confirmation token is encrypted and never leaves the server. */
  pending?: Pending;
  offer?: Offer;
  /** Request to repeat if the user changes a limit. */
  retry?: Request;
  clarifying?: string;
  carryQuantity?: number;
  /** The orders of the latest checkout, one per restaurant. */
  lastOrderIds?: string[];
}
/** One sealed token per restaurant, in the order of cartsIn(preview.cart). */
interface Pending { tokens: string[]; preview: DisplayedPreview; auto_from?: string }
/** Conversations saved before separate orders existed may hold one approval token, one order, or an offer that is gone. */
function readState(saved: unknown): State {
  const state = saved as State & { lastOrderId?: string };
  if (state.pending && !state.pending.tokens) delete state.pending;
  if (state.offer && state.offer.type !== 'add' && state.offer.type !== 'cancel_order') delete state.offer;
  if (state.lastOrderId) state.lastOrderIds ??= [state.lastOrderId];
  delete state.lastOrderId;
  return state;
}
type Emit = (event: ChatEvent) => void;
interface Deps {
  db: Db; identity: Identity; interpreter: Interpreter; clock: Clock; log: Logger; mcpUrl: () => string; secret: string;
}
export interface Begun { conversationId: string; userId: string; state: State; replay?: ChatEvent[] }

/** Ends a turn early with a message for the user. */
class Stop extends Error {}
class Uncertain extends Error {}

export class Genie {
  private readonly key: Buffer;
  constructor(private readonly deps: Deps) {
    this.key = createHash('sha256').update(`pending:${deps.secret}`).digest();
  }

  private seal(text: string) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
  }
  private open(sealed: string) {
    const raw = Buffer.from(sealed, 'base64url');
    const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  }

  /** Claims the conversation, or finds the stored reply if this turn already ran. */
  async begin(userId: string, input: ChatRequest): Promise<Begun> {
    const { db, clock } = this.deps;
    const now = clock.now();
    const row = input.conversation_id
      ? await db.conversation.findFirst({ where: { id: input.conversation_id, userId } })
      : await db.conversation.create({ data: { userId, state: { constraints: {} } } });
    if (!row) throw new DomainError('NOT_FOUND', 'Conversation not found.');
    const seen = await db.turn.findUnique({ where: { conversationId_turnId: { conversationId: row.id, turnId: input.turn_id } } });
    if (seen) {
      const events = seen.events as unknown as ChatEvent[];
      if (!events.length) throw new DomainError('CONFLICT', 'That message is still being processed.');
      return { conversationId: row.id, userId, state: { constraints: {} }, replay: events };
    }
    const claimed = await db.conversation.updateMany({
      where: { id: row.id, OR: [{ busyUntil: null }, { busyUntil: { lt: now } }] },
      data: { busyUntil: new Date(now.getTime() + LEASE_MS) },
    });
    if (!claimed.count) throw new DomainError('CONFLICT', 'Genie is still answering your last message.');
    // Read state after the claim, so a turn that just finished is visible.
    const current = await db.conversation.findUniqueOrThrow({ where: { id: row.id } });
    await db.turn.create({ data: { conversationId: row.id, turnId: input.turn_id, userText: input.message ?? `[${input.action!.type}]` } });
    return { conversationId: row.id, userId, state: readState(current.state) };
  }

  async run(begun: Begun, input: ChatRequest, send: Emit): Promise<void> {
    if (begun.replay) return begun.replay.forEach(send);
    const { db, identity, interpreter, log } = this.deps;
    const events: ChatEvent[] = [];
    const emit: Emit = (e) => { events.push(e); send(e); };
    const usage: Usage = { provider: interpreter.provider, model: interpreter.model, calls: 0, input_tokens: 0, output_tokens: 0 };
    emit({ type: 'conversation', conversation_id: begun.conversationId });
    const state = begun.state;
    try {
      await identity.withTurnToken(begun.userId, async (token) => {
        const client = new Client({ name: 'twiggy-genie-chat', version: '1.0.0' });
        const transport = new StreamableHTTPClientTransport(new URL(this.deps.mcpUrl()), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        });
        try {
          await client.connect(transport);
          await new Turn(client, state, await identity.profile(begun.userId), interpreter, usage, emit, {
            seal: (t) => this.seal(t), open: (t) => this.open(t),
          }, this.deps.clock).handle(input);
        } finally {
          await client.close();
        }
      });
    } catch (e) {
      if (e instanceof ModelError) {
        emit({ type: 'error', code: 'UNAVAILABLE', message: `${interpreter.ready ? 'Genie could not understand that just now.' : e.message} Nothing was ordered and your cart is unchanged.` });
      } else {
        log.error({ message: e instanceof Error ? `${e.name}: ${e.message}` : 'unknown' }, 'chat turn failed');
        emit({ type: 'error', code: 'INTERNAL', message: 'Something went wrong. Check your cart before trying again.' });
      }
    }
    const phase = state.pending ? (state.pending.preview.stage === 2 ? 'awaiting_extra_approval' : 'awaiting_approval')
      : state.offer || state.clarifying ? 'clarifying' : state.lastOrderIds?.length ? 'tracking' : 'browsing';
    emit({ type: 'done', phase, usage });
    await db.$transaction([
      db.turn.update({
        where: { conversationId_turnId: { conversationId: begun.conversationId, turnId: input.turn_id } },
        data: { events: events as unknown as Prisma.InputJsonArray },
      }),
      db.conversation.update({
        where: { id: begun.conversationId },
        data: { state: state as unknown as Prisma.InputJsonObject, version: { increment: 1 }, busyUntil: null },
      }),
    ]);
  }

  async history(userId: string) {
    const row = await this.deps.db.conversation.findFirst({
      where: { userId }, orderBy: { createdAt: 'desc' }, include: { turns: { orderBy: { id: 'asc' } } },
    });
    if (!row) return { conversation_id: null, turns: [], preview: null };
    const pending = (row.state as unknown as State).pending;
    return {
      conversation_id: row.id,
      turns: row.turns.map((t) => ({ turn_id: t.turnId, text: t.userText, events: t.events as unknown as ChatEvent[] })),
      preview: pending?.preview ?? null,
    };
  }
}

/* ---------- wording ---------- */

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const label = (a: string) => a.replaceAll('_', ' ');
const declared = (allergens: readonly string[]) => (allergens.length ? `declares ${allergens.map(label).join(', ')}` : 'no declared allergens');
const describe = (d: DishSummary) => `${d.name} (${inr(d.price)}, spice ${d.spice_level}/5, about ${d.eta_minutes} min, ${declared(d.allergens)})`;
/** 'A, B and C' */
const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
const itemsIn = (c: Cart) => cartsIn(c).flatMap((x) => x.items);
const cartWith = (c: Cart, dishId: string) => cartsIn(c).find((x) => x.items.some((i) => i.dish_id === dishId)) ?? c;
const limitText = (c: { budget: Pick<Cart['budget'], 'limit' | 'exclusive'> }) => `${c.budget.exclusive ? 'under' : 'up to'} ${inr(c.budget.limit)}`;

function summarise(tool: ToolName, result: ToolResult<ToolName>): string {
  if (!result.ok) return result.error.message;
  const d = result.data;
  if ('restaurants' in d) {
    const open = d.restaurants.filter((r) => r.is_open);
    return `Found ${open.reduce((n, r) => n + r.matching_dishes.length, 0)} suitable dishes at ${open.length} open restaurants`;
  }
  if ('dishes' in d) return `Checked ${d.dishes.length} dishes at ${d.name}`;
  if ('order_id' in d) return `Order ${d.status.toLowerCase().replaceAll('_', ' ')}`;
  if ('requires_extra_confirmation' in d && tool === 'place_order') return 'A second approval is required';
  const carts = 'cart' in d ? [d.cart, ...('separate' in d ? d.separate ?? [] : []).map((p) => p.cart)] : cartsIn(d);
  const count = carts.flatMap((c) => c.items).reduce((n, i) => n + i.quantity, 0);
  return `${tool === 'preview_order' ? 'Preview' : 'Cart'}: ${count} ${count === 1 ? 'item' : 'items'}, ${inr(carts.reduce((n, c) => n + c.total, 0))}`;
}

/* ---------- one turn ---------- */

class Turn {
  private calls = 0;
  constructor(
    private readonly client: Client,
    private readonly state: State,
    private readonly profile: Profile,
    private readonly interpreter: Interpreter,
    private readonly usage: Usage,
    private readonly emit: Emit,
    private readonly vault: { seal(t: string): string; open(t: string): string },
    private readonly clock: Clock,
  ) {}

  private say(text: string) { this.emit({ type: 'text', text }); }

  /** Every commerce action goes through here: a real MCP tools/call over HTTP. */
  private async call<T extends ToolName>(tool: T, input: ToolInput<T>): Promise<ToolResult<T>> {
    if (this.calls >= MAX_CALLS) throw new Stop('That needed too many steps. Try asking for one thing at a time.');
    const call = (this.calls += 1);
    this.emit({ type: 'tool_start', call, tool });
    const started = performance.now();
    const end = (ok: boolean, summary: string, code?: ErrorBody['code']) =>
      this.emit({ type: 'tool_end', call, tool, ok, ms: Math.round(performance.now() - started), summary, ...(code ? { code } : {}) });
    let result: ToolResult<T>;
    try {
      const raw = await this.client.callTool({ name: tool, arguments: input as Record<string, unknown> });
      result = TOOLS[tool].result.parse(raw.structuredContent) as ToolResult<T>;
    } catch {
      end(false, 'No reliable answer from the ordering service', 'INTERNAL');
      throw new Uncertain();
    }
    end(result.ok, summarise(tool, result as ToolResult<ToolName>), result.ok ? undefined : result.error.code);
    return result;
  }
  private async must<T extends ToolName>(tool: T, input: ToolInput<T>) {
    const r = await this.call(tool, input);
    if (!r.ok) throw new Stop(r.error.message);
    return r.data;
  }

  async handle(input: ChatRequest): Promise<void> {
    try {
      await this.route(input);
    } catch (e) {
      if (e instanceof Stop) return this.say(e.message);
      if (!(e instanceof Uncertain)) throw e;
      // The write may or may not have landed, so show the truth instead of guessing or retrying.
      delete this.state.pending;
      this.calls = Math.min(this.calls, MAX_CALLS - 1);
      const cart = await this.must('view_cart', { include_separate: true }).catch(() => null);
      if (cart) this.emit({ type: 'cart', cart });
      this.say('I lost contact with the ordering service. No order is confirmed. Your cart above is current; tell me how to continue.');
    }
  }

  private async route(input: ChatRequest): Promise<void> {
    const { state } = this;
    const { pending, offer } = state;
    // Any new turn uses up the previous preview and offer, unless it is a clean yes to them.
    delete state.pending;
    delete state.offer;

    if (input.action) {
      if (!pending || pending.preview.display_id !== input.action.display_id) {
        if (pending) state.pending = pending;
        return this.say('That preview is out of date, so I did nothing. Say "checkout" for a new one.');
      }
      if (input.action.type === 'decline') return this.declined();
      // The end of a countdown is not a yes. It counts only for a bill this server marked, after its
      // full time on screen, and while the customer still has Auto-order on.
      if (input.action.type === 'auto' && !(pending.auto_from && this.profile.auto_order && this.clock.now() >= new Date(pending.auto_from))) {
        const { auto_seconds: _auto, ...preview } = pending.preview;
        state.pending = { tokens: pending.tokens, preview };
        this.say('I did not place this by myself. Confirm the bill if you want it.');
        return this.emit({ type: 'preview', preview });
      }
      return this.place(pending);
    }

    const text = input.message!;
    if (isAffirmative(text)) {
      if (pending) return this.place(pending);
      if (offer) return this.accept(offer, 0);
      if (state.retry) return this.say('What limit should I use? For example, "raise the limit to 600".');
      return this.say('There is no order waiting for approval here. Say "checkout" to preview your cart, or tell me what you would like to eat.');
    }
    if (isDecline(text)) return offer || pending ? this.declined() : this.say('Okay. Tell me what you would like instead.');
    const pick = offer?.type === 'add' ? readPick(text, offer.options.length) : null;
    if (offer && pick !== null) return this.accept(offer, pick);
    if (asksToDropSafety(text)) {
      const saved = [this.profile.diet, ...this.profile.allergens.map((a) => `no ${label(a)}`)].join(', ');
      return this.say(`I can't set aside your saved safety preferences (${saved}) from chat. You can change them deliberately in your profile. Want me to find something that fits them?`);
    }

    const cart = await this.must('view_cart', { include_separate: true });
    const { value, usage } = await this.interpreter.interpret(text, {
      city: this.profile.city, diet: this.profile.diet, allergens: this.profile.allergens,
      cart: itemsIn(cart).map((i) => `${i.quantity} x ${i.name}`), clarifying: state.clarifying ?? null,
    }).catch((e: unknown) => {
      if (e instanceof ModelError) this.addUsage(e.usage);
      throw e;
    });
    this.addUsage(usage);
    const req = ground(value, text);
    if (req.unknown_exclusions.length) {
      state.clarifying = 'exclusion';
      return this.say(`The catalogue doesn't declare ${req.unknown_exclusions.join(' or ')}, so I can't check for it. Restaurants can't be verified here either. Would you like to continue without that check, or pick a specific dish?`);
    }
    await this.act(req, cart);
  }

  private addUsage(u: { calls: number; input: number | null; output: number | null }) {
    this.usage.calls += u.calls;
    this.usage.input_tokens = u.input;
    this.usage.output_tokens = u.output;
  }

  private declined() { this.say('No problem, nothing was ordered. Your cart is still here if you want to change it.'); }

  private async act(req: Request, cart: Cart): Promise<void> {
    const { state } = this;
    const statesLimit = req.max_total !== null || req.max_eta_minutes !== null || req.min_spice !== null || req.max_spice !== null;
    switch (req.intent) {
      case 'show_cart':
        this.emit({ type: 'cart', cart });
        return this.say(itemsIn(cart).length ? `You have ${this.lines(cart)}. Total ${inr(totalOf(cart))}. Say "checkout" to preview the order.` : 'Your cart is empty. What would you like?');
      case 'clear_cart': return this.clear(cart);
      case 'track': return this.track();
      case 'cancel_order': return this.askCancel();
      case 'checkout':
        if (!itemsIn(cart).length) return this.ask('Your cart is empty. What would you like to order?', 'dish');
        return this.checkout();
      case 'set_quantity': return this.setQuantity(req, cart);
      case 'remove': return this.remove(req, cart);
      case 'swap': return this.swap(req, cart);
      case 'change_limits': return this.changeLimits(req, cart);
      case 'other':
        if (!req.query && !req.cuisine && !req.restaurant_name && !statesLimit) {
          return this.say('I can find dishes, change your cart, place an order after you approve it, and track it. What would you like to eat?');
        }
        return this.order(req, cart);
      case 'vague':
      case 'order':
      case 'add': {
        const usable = req.query || req.cuisine || req.restaurant_name || statesLimit || req.exclude.length || req.diet;
        if (!usable && !state.clarifying) {
          if (req.quantity) state.carryQuantity = req.quantity;
          return this.ask('Happy to help. What are you in the mood for: a cuisine such as South Indian or Chinese, a particular dish, or something spicy or mild?', 'preference');
        }
        if (!usable) return this.ask('Name a dish or cuisine and I will look for it, for example "masala dosa" or "North Indian".', 'preference');
        return this.order(req, cart);
      }
    }
  }

  private ask(question: string, about: string) {
    this.state.clarifying = about;
    this.say(question);
  }
  private lines(cart: Cart) { return itemsIn(cart).map((i) => `${i.quantity} × ${i.name}`).join(', '); }

  /* ---------- limits ---------- */

  /** Diet and exclusions only ever tighten. Other limits change when the user states new ones. */
  private takeLimits(req: Request, freshMeal: boolean): Constraints {
    const old = this.state.constraints;
    const next: Constraints = freshMeal ? {} : { ...old };
    const diet = stricterDiet(old.diet, req.diet ?? undefined);
    if (diet) next.diet = diet;
    const exclude = normaliseAllergens([...(old.exclude_allergens ?? []), ...req.exclude]);
    if (exclude.length) next.exclude_allergens = exclude;
    if (req.max_total !== null) {
      next.max_total = req.max_total;
      next.max_total_exclusive = req.max_total_exclusive ?? false;
    }
    if (req.max_eta_minutes !== null) next.max_eta_minutes = req.max_eta_minutes;
    if (req.min_spice !== null || req.max_spice !== null) {
      delete next.min_spice;
      delete next.max_spice;
      if (req.min_spice !== null) next.min_spice = req.min_spice;
      if (req.max_spice !== null) next.max_spice = req.max_spice;
    }
    this.state.constraints = next;
    return next;
  }
  private filters(limits: Constraints): Filters {
    const { exclude_allergens, ...rest } = limits;
    return { ...rest, ...(exclude_allergens ? { allergens: exclude_allergens } : {}) };
  }
  /** Constraints for a cart write. Approval is claimed only because the user stated these limits themselves. */
  private forCart(limits: Constraints): NonNullable<CartInput['constraints']> {
    return { ...limits, min_spice: limits.min_spice ?? 0, max_spice: limits.max_spice ?? 5, user_approved_change: true };
  }

  private async changeLimits(req: Request, cart: Cart) {
    const { retry } = this.state;
    if (retry) {
      delete this.state.retry;
      return this.act({ ...retry, max_total: req.max_total, max_total_exclusive: req.max_total_exclusive, max_eta_minutes: req.max_eta_minutes ?? retry.max_eta_minutes }, cart);
    }
    const limits = this.takeLimits(req, false);
    if (!itemsIn(cart).length) return this.ask('Noted. What would you like to eat?', 'dish');
    if (this.overStated(limits, totalOf(cart))) {
      return this.say(`Your dishes come to ${inr(totalOf(cart))}, over ${limitText({ budget: this.budget(limits, cart) })}. I left the cart as it was. You can remove or swap an item.`);
    }
    for (const c of cartsIn(cart)) {
      const first = c.items[0]!;
      const r = await this.call('add_to_cart', { action: 'set', dish_id: first.dish_id, quantity: first.quantity, constraints: this.forCart(limits), separate_order: true });
      if (!r.ok) return this.say(`${r.error.message} I left the cart as it was. You can remove or swap an item.`);
      this.emit({ type: 'cart', cart: r.data });
    }
    return this.checkout('Updated your limits.');
  }

  /* ---------- finding food ---------- */

  private async order(req: Request, cart: Cart): Promise<void> {
    const { state } = this;
    // Keep adding to the restaurant used last. A dish it cannot offer starts a separate order elsewhere.
    const home = cartsIn(cart)[0] ?? cart;
    const empty = home.items.length === 0;
    const limits = this.takeLimits(req, empty && !state.clarifying);
    const quantity = req.quantity ?? state.carryQuantity ?? 1;
    delete state.clarifying;
    delete state.carryQuantity;
    delete state.retry;

    if (req.query && req.also.length) return this.orderSeveral(req, limits, cart);
    if (req.restaurant_name) return this.fromRestaurant(req, limits, quantity, cart);

    const wanted: Filters = {
      ...this.filters(limits), quantity, ...(req.query ? { query: req.query } : {}), ...(req.cuisine ? { cuisine: req.cuisine } : {}),
    };
    if (!empty) {
      // A further dish: the earlier spice wish described the earlier dish, unless repeated now.
      if (req.min_spice === null && req.max_spice === null) {
        delete wanted.min_spice;
        delete wanted.max_spice;
        delete state.constraints.min_spice;
        delete state.constraints.max_spice;
      }
      const same = req.intent === 'add' && req.query ? itemsIn(cart).find((i) => plainName(i.name) === plainName(req.query!)) : undefined;
      if (same) return this.addAndPreview(same, quantity);
      const { cuisine: _cuisine, ...here } = wanted;
      const budget = this.budget(limits, home);
      const room = budget.limit - (limits.max_total === undefined ? home.total : totalOf(cart));
      const menu = await this.must('get_menu', {
        ...here, restaurant_id: home.restaurant_id!, max_total: Math.max(0, room), max_total_exclusive: budget.exclusive,
      });
      const inCart = new Set(itemsIn(cart).map((i) => i.dish_id));
      const fits = menu.dishes.filter((d) => d.eligibility.eligible && !inCart.has(d.dish_id)).sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
      if (fits[0] && (!req.cuisine || menu.cuisine === req.cuisine)) return this.addAndPreview(fits[0], quantity);
      const costly = menu.dishes.filter((d) => !inCart.has(d.dish_id) && !d.eligibility.eligible && d.eligibility.reasons.every((r) => r.code === 'OVER_BUDGET'))
        .sort((a, b) => a.price - b.price)[0];
      if (costly && req.query) {
        // The dish is here and safe; only the limit is in the way. Say that, and not "another restaurant".
        state.retry = req;
        return this.say(`${this.overLimit(costly.name, budget.limit - room + costly.price * quantity, budget)} Your cart is unchanged.`);
      }
      // A limit the customer stated covers everything they are ordering now, at every restaurant.
      if (limits.max_total !== undefined) wanted.max_total = Math.max(0, room);
    }
    const found = await this.must('search_restaurants', wanted);
    const chosen = new Set(itemsIn(cart).map((i) => i.dish_id));
    const dishes = flatten(found).filter((d) => !chosen.has(d.dish_id));
    if (dishes[0]) return this.addAndPreview(dishes[0], quantity);
    return this.alternatives(req, wanted, found, quantity);
  }

  /** Commerce checks each order by itself. A limit the customer stated must also hold for all of them together. */
  private overStated(limits: Constraints, total: number) {
    return limits.max_total !== undefined && (limits.max_total_exclusive ? total >= limits.max_total : total > limits.max_total);
  }
  /** A limit in this message counts at once; the cart learns it only when the write succeeds. */
  private budget(limits: Constraints, cart: Cart): Pick<Cart['budget'], 'limit' | 'exclusive'> {
    return limits.max_total === undefined ? cart.budget : { limit: limits.max_total, exclusive: limits.max_total_exclusive ?? false };
  }
  private overLimit(name: string, total: number, budget: Pick<Cart['budget'], 'limit' | 'exclusive'>) {
    return `${name} would bring the total to ${inr(total)}, but your limit is ${limitText({ budget })}. Say "raise the limit to ${Math.ceil(total / 100) * 100}" to add it.`;
  }

  /** Several dishes in one message. The restaurant that covers most of them comes first; the rest become separate orders. */
  private async orderSeveral(req: Request, limits: Constraints, cart: Cart): Promise<void> {
    const all: Wish[] = [{ query: req.query!, quantity: req.quantity }, ...req.also];
    const wishes = all.slice(0, MAX_WISHES);
    const later = all.slice(MAX_WISHES).map((w) => w.query);
    const filters = this.filters(limits);
    const options = new Map<string, { name: string; dishes: Map<Wish, DishSummary[]> }>();
    const note = (id: string, name: string, wish: Wish, dishes: DishSummary[]) => {
      if (!dishes.length) return;
      const place = options.get(id) ?? { name, dishes: new Map<Wish, DishSummary[]>() };
      place.dishes.set(wish, dishes);
      options.set(id, place);
    };

    const home = cartsIn(cart)[0];
    let fixed = home ? { id: home.restaurant_id!, name: home.restaurant_name! } : null;
    if (req.restaurant_name && req.restaurant_name.toLowerCase() !== fixed?.name.toLowerCase()) {
      const found = await this.must('search_restaurants', { ...filters, query: req.restaurant_name });
      const exact = found.restaurants.find((r) => r.is_open && r.name.toLowerCase() === req.restaurant_name!.toLowerCase());
      if (!exact) return this.ask(`I can't find an open restaurant called "${req.restaurant_name}" in ${this.profile.city}. Which restaurant would you like instead?`, 'restaurant');
      fixed = { id: exact.restaurant_id, name: exact.name };
    }
    if (fixed) {
      const menu = await this.must('get_menu', { ...filters, restaurant_id: fixed.id, limit: 50 });
      for (const w of wishes) {
        note(fixed.id, fixed.name, w, menu.dishes.filter((d) => matchesQuery(w.query, d.name, '') && d.eligibility.reasons.every((r) => r.code === 'OVER_BUDGET'))
          .map(({ eligibility: _e, ...d }) => d).sort((a, b) => b.rating - a.rating || a.price - b.price));
      }
    } else {
      for (const w of wishes) {
        const found = await this.must('search_restaurants', { ...filters, query: w.query, quantity: w.quantity ?? 1, limit: 50 });
        for (const r of found.restaurants) if (r.is_open) note(r.restaurant_id, r.name, w, r.matching_dishes);
      }
    }

    const cost = (dishes: Map<Wish, DishSummary>) => [...dishes].reduce((n, [w, d]) => n + d.price * (w.quantity ?? 1), 0);
    const here = cartsIn(cart).find((c) => c.restaurant_id === fixed?.id);
    const room = this.budget(limits, here ?? cart).limit - (limits.max_total === undefined ? here?.total ?? 0 : totalOf(cart));
    const plans = [...options.values()].map((place) => {
      const best = new Map([...place.dishes].map(([w, dishes]) => [w, dishes[0]!] as const));
      const cheapest = new Map([...place.dishes].map(([w, dishes]) => [w, dishes.reduce((a, b) => (b.price < a.price ? b : a))] as const));
      const pick = cost(best) <= room ? best : cheapest;
      return { name: place.name, pick, fits: cost(pick) <= room };
    }).sort((a, b) => b.pick.size - a.pick.size || Number(b.fits) - Number(a.fits));
    const plan = plans[0];
    const list = (names: string[]) => names.join(' or ');
    const picks = new Map<Wish, DishSummary>(plan?.pick);
    // Look elsewhere for the rest, unless the customer named the restaurant. Keep calls back for the adds and the preview.
    for (const w of req.restaurant_name ? [] : wishes.filter((x) => !picks.has(x))) {
      let dish = [...options.values()].flatMap((o) => o.dishes.get(w) ?? [])[0];
      if (!dish && fixed && this.calls + 1 + wishes.length + 1 <= MAX_CALLS) {
        const left = limits.max_total === undefined ? {} : { max_total: Math.max(0, limits.max_total - totalOf(cart)) };
        dish = flatten(await this.must('search_restaurants', { ...filters, ...left, query: w.query, quantity: w.quantity ?? 1 }))[0];
      }
      if (dish) picks.set(w, dish);
    }
    if (!picks.size) {
      const where = req.restaurant_name && fixed ? fixed.name : this.profile.city;
      return this.say(`I couldn't find ${list(wishes.map((w) => w.query))} in ${where} within your diet, exclusions and limits. Open the menu to see what fits, or name another dish.`);
    }

    const added: string[] = [];
    const trouble: string[] = [];
    let latest = cart;
    for (const [w, dish] of picks) {
      const quantity = w.quantity ?? 1;
      // "Raise the limit" then adds only what is still missing.
      const over = (total: number) => {
        this.state.retry ??= { ...req, intent: 'add', query: w.query, quantity: w.quantity, also: [], restaurant_name: null };
        trouble.push(this.overLimit(dish.name, total, this.budget(limits, latest)));
      };
      const total = totalOf(latest) + dish.price * quantity;
      if (this.overStated(limits, total)) { over(total); continue; }
      const r = await this.call('add_to_cart', { dish_id: dish.dish_id, quantity, constraints: this.forCart(limits), separate_order: true });
      if (r.ok) {
        latest = r.data;
        added.push(`${quantity} × ${dish.name}`);
        this.emit({ type: 'cart', cart: latest });
      } else if (r.error.code === 'OVER_BUDGET') over(Number(r.error.details?.projected_total));
      else trouble.push(r.error.message);
    }
    const nowhere = wishes.filter((w) => !picks.has(w)).map((w) => w.query);
    if (nowhere.length) trouble.push(`I found no ${list(nowhere)} that fits${req.restaurant_name && fixed ? ` at ${fixed.name}` : ''}.`);
    if (later.length) trouble.push(`I add up to ${MAX_WISHES} dishes at a time, so ask me again for ${list(later)}.`);
    if (!added.length) return this.say(trouble.join(' '));
    return this.checkout([`Added ${added.join(', ')}.`, ...trouble].join(' '), !trouble.length);
  }

  private async addAndPreview(dish: DishSummary | Option, quantity: number): Promise<void> {
    const r = await this.call('add_to_cart', { dish_id: dish.dish_id, quantity, constraints: this.forCart(this.state.constraints), separate_order: true });
    if (!r.ok) return this.say(`${r.error.message} Your cart is unchanged. Would you like something else or a different limit?`);
    this.emit({ type: 'cart', cart: r.data });
    const elsewhere = cartsIn(r.data).length > 1 ? ` from ${r.data.restaurant_name}` : '';
    return this.checkout(`Added ${quantity} × ${dish.name}${elsewhere}.`);
  }

  private async fromRestaurant(req: Request, limits: Constraints, quantity: number, cart: Cart): Promise<void> {
    const name = req.restaurant_name!;
    const found = await this.must('search_restaurants', { ...this.filters(limits), quantity, query: name });
    const exact = found.restaurants.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (exact) {
      if (!exact.is_open) return this.ask(`${exact.name} is closed right now. Would you like something similar from another ${exact.cuisine} place?`, 'restaurant');
      let options = exact.matching_dishes;
      if (req.query) {
        const menu = await this.must('get_menu', { ...this.filters(limits), quantity, restaurant_id: exact.restaurant_id, query: req.query });
        options = menu.dishes.filter((d) => d.eligibility.eligible).map(({ eligibility: _e, ...d }) => d);
        if (!options.length) return this.ask(`${exact.name} has no ${req.query} that fits your diet, exclusions and limits. Want its best-rated suitable dish instead, or another place?`, 'dish');
      }
      const total = totalOf(cart) + options[0]!.price * quantity;
      if (this.overStated(limits, total)) {
        this.state.retry = req;
        return this.say(`${this.overLimit(options[0]!.name, total, this.budget(limits, cart))} Your cart is unchanged.`);
      }
      return this.addAndPreview(options[0]!, quantity);
    }
    if (found.excluded.length && !found.restaurants.length) {
      return this.ask(`${name} has nothing that fits. ${this.why(found, quantity)} Which would you like to change, or shall I look elsewhere?`, 'restaurant');
    }
    // Never guess an outlet from its number. Offer real names that share the words.
    const base = name.replace(/\s*\d+$/, '');
    const near = base === name || tokens(base).length < 2 ? found
      : await this.must('search_restaurants', { ...this.filters(limits), quantity, query: base });
    const names = near.restaurants.filter((r) => r.is_open).slice(0, 3).map((r) => r.name);
    return this.ask(`I can't find an open restaurant called "${name}" in ${this.profile.city}. ${names.length ? `Did you mean ${names.join(', ')}?` : 'Which restaurant or cuisine would you like instead?'}`, 'restaurant');
  }

  /** Say what blocked the request, then offer something real that passes every safety rule. */
  private async alternatives(req: Request, wanted: Filters, found: SearchData, quantity: number): Promise<void> {
    const { query, cuisine, ...limits } = wanted;
    const why = this.why(found, quantity, query ?? cuisine);
    this.state.retry = req;
    if (!query && !cuisine) return this.say(`${why} Which limit would you like to change? Your diet and allergen exclusions stay in place.`);

    const words = query ? tokens(query) : [];
    const tries: Filters[] = [];
    for (let i = 1; i < words.length; i += 1) tries.push({ ...limits, query: words.slice(i).join(' ') });
    if (words.length > 1) tries.push({ ...limits, query: words[0]! });
    tries.splice(3);
    if (query && cuisine) tries.unshift({ ...limits, cuisine });
    tries.push(limits);

    let quote: { filters: Filters; lowest: number } | undefined;
    for (const filters of tries) {
      const r = await this.must('search_restaurants', filters);
      const dishes = flatten(r).slice(0, 3);
      if (dishes.length) {
        this.state.offer = { type: 'add', options: dishes.map((d) => ({ dish_id: d.dish_id, name: d.name })), quantity };
        this.say(`${why} These fit instead: ${dishes.map((d, i) => `${i + 1}. ${d.name}, ${inr(d.price)}`).join('; ')}. Pick a number, or tell me what else you'd like. Nothing has been added yet.`);
        return this.emit({ type: 'options', dishes });
      }
      const lowest = r.excluded.find((x) => x.code === 'OVER_BUDGET')?.lowest_total;
      if (lowest !== undefined) quote ??= { filters, lowest };
    }
    if (!quote) return this.say(`${why} Nothing else fits all of your limits either. Which one would you like to change? Your diet and allergen exclusions stay in place.`);
    const what = quote.filters.query ? `${quote.filters.query} dish` : 'suitable dish';
    const extra = quote.lowest > HIGH_VALUE_THRESHOLD ? ` An order above ${inr(HIGH_VALUE_THRESHOLD)} also needs a second confirmation.` : '';
    return this.say(`${why} The cheapest ${what} would come to ${inr(quote.lowest)}${quantity > 1 ? ` for ${quantity}` : ''}, over your ${inr(limits.max_total ?? this.profile.budget)} limit.${extra} ${quantity > 1 ? 'Would a substitute work with a higher limit, or should I reduce the quantity?' : 'Would you like to raise the limit for a substitute?'}`);
  }

  private why(found: SearchData, quantity: number, what?: string): string {
    const thing = what ? `"${what}"` : 'your request';
    const count = new Map(found.excluded.map((e) => [e.code, e]));
    const excluded = [...new Set([...this.profile.allergens, ...(this.state.constraints.exclude_allergens ?? [])])].map(label).join(', ');
    const parts: string[] = [];
    if (count.has('ALLERGEN_BLOCKED')) parts.push(`some matches declare an allergen you exclude (${excluded})`);
    if (count.has('DIET_BLOCKED')) parts.push(`some don't fit your ${stricterDiet(this.profile.diet, this.state.constraints.diet)} diet`);
    if (count.has('SPICE_MISMATCH')) parts.push('some are the wrong spice level');
    if (count.has('ETA_EXCEEDED')) parts.push('some would arrive too late');
    const budget = count.get('OVER_BUDGET');
    if (budget) parts.push(`the cheapest remaining match comes to ${inr(budget.lowest_total ?? 0)}${quantity > 1 ? ` for ${quantity}` : ''}, over your limit`);
    if (count.has('CLOSED')) parts.push('some places are closed');
    if (!parts.length) return `I couldn't find ${thing} in ${this.profile.city}.`;
    return `I can't offer ${thing}: ${parts.join('; ')}.`;
  }

  /* ---------- cart edits ---------- */

  private pickLine(cart: Cart, target: string | null, verb: string) {
    const items = itemsIn(cart);
    if (!items.length) return null;
    const wanted = target ? tokens(target) : [];
    const hits = wanted.length ? items.filter((i) => wanted.every((w) => tokens(i.name).includes(w))) : items;
    if (hits.length === 1) return hits[0]!;
    throw new Stop(hits.length ? `Which one should I ${verb}: ${hits.map((i) => i.name).join(' or ')}?` : `I don't see that in your cart. You have ${this.lines(cart)}. Which one do you mean?`);
  }

  private async setQuantity(req: Request, cart: Cart) {
    const line = this.pickLine(cart, req.target, 'change');
    if (!line) {
      if (req.quantity) this.state.carryQuantity = req.quantity;
      return this.ask(`${req.quantity ? `${req.quantity} of what?` : 'Which dish?'} Your cart is empty, so tell me the dish you have in mind.`, 'dish');
    }
    if (!req.quantity) return this.say(`How many ${line.name} would you like?`);
    const limits = this.takeLimits(req, false);
    const all = totalOf(cart) + line.unit_price * (req.quantity - line.quantity);
    if (cartsIn(cart).length > 1 && this.overStated(limits, all)) {
      this.state.retry = req;
      return this.say(`${this.overLimit(`${req.quantity} × ${line.name}`, all, this.budget(limits, cart))} I kept ${line.quantity} in the cart.`);
    }
    const r = await this.call('add_to_cart', { action: 'set', dish_id: line.dish_id, quantity: req.quantity, constraints: this.forCart(limits), separate_order: true });
    if (!r.ok) {
      if (r.error.code !== 'OVER_BUDGET') return this.say(`${r.error.message} I kept your cart as it was.`);
      this.state.retry = req;
      const total = Number(r.error.details?.projected_total);
      const extra = r.error.details?.requires_extra_confirmation ? ` It would also need a second confirmation, being above ${inr(HIGH_VALUE_THRESHOLD)}.` : '';
      return this.say(`${req.quantity} × ${line.name} would be ${inr(total)}, but your limit is ${limitText(cartWith(cart, line.dish_id))}.${extra} I kept ${line.quantity} in the cart. Do you want to raise the limit, or say "checkout" to keep it as is?`);
    }
    this.emit({ type: 'cart', cart: r.data });
    return this.checkout(`Changed to ${req.quantity} × ${line.name}.`);
  }

  private async remove(req: Request, cart: Cart) {
    const line = this.pickLine(cart, req.target, 'remove');
    if (!line) return this.say('Your cart is already empty. What would you like?');
    const left = req.quantity ? line.quantity - req.quantity : 0;
    const r = await this.must('add_to_cart', left > 0
      ? { action: 'set', dish_id: line.dish_id, quantity: left, separate_order: true }
      : { action: 'remove', dish_id: line.dish_id, separate_order: true });
    this.emit({ type: 'cart', cart: r });
    if (!itemsIn(r).length) return this.say(`Removed ${line.name}. Your cart is empty now. What would you like instead?`);
    return this.checkout(left > 0 ? `Now ${left} × ${line.name}.` : `Removed ${line.name}.`);
  }

  private async swap(req: Request, cart: Cart) {
    const line = this.pickLine(cart, req.target, 'swap');
    if (!line) return this.ask('Your cart is empty, so there is nothing to swap. What would you like to eat?', 'dish');
    const limits = this.takeLimits(req, false);
    if (req.less_spicy) {
      if (line.spice_level === 0) return this.say(`${line.name} is already at spice 0/5, the mildest there is. I kept it.`);
      // Asking for milder replaces the earlier spice wish. Everything else still applies.
      delete limits.min_spice;
      limits.max_spice = line.spice_level - 1;
    }
    const home = cartWith(cart, line.dish_id);
    const rest = (limits.max_total === undefined ? home.total : totalOf(cart)) - line.line_total;
    const filters: Filters = {
      ...this.filters(limits), quantity: req.quantity ?? line.quantity, ...(req.query ? { query: req.query } : {}),
      max_total: Math.max(0, (limits.max_total ?? home.budget.limit) - rest), max_total_exclusive: limits.max_total === undefined ? home.budget.exclusive : (limits.max_total_exclusive ?? false),
    };
    const inCart = new Set(itemsIn(cart).map((i) => i.dish_id));
    const menu = await this.must('get_menu', { ...filters, restaurant_id: home.restaurant_id! });
    let best: DishSummary | undefined = menu.dishes.filter((d) => d.eligibility.eligible && !inCart.has(d.dish_id))
      .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.price - b.price)[0];
    // Another restaurant is possible only when this dish is the whole order there.
    if (!best && home.items.length === 1) best = flatten(await this.must('search_restaurants', filters)).find((d) => !inCart.has(d.dish_id));
    const kept = `I kept ${line.name} (spice ${line.spice_level}/5).`;
    if (!best) return this.say(`I couldn't find ${req.less_spicy ? 'a milder' : 'a matching'} replacement within your diet, exclusions and limits. ${kept}`);
    const r = await this.call('add_to_cart', {
      action: 'swap', dish_id: best.dish_id, replace_dish_id: line.dish_id, expected_version: cart.version,
      ...(req.quantity ? { quantity: req.quantity } : {}), constraints: this.forCart(limits), separate_order: true,
    });
    if (!r.ok) return this.say(`${r.error.message} ${kept}`);
    this.emit({ type: 'cart', cart: r.data });
    return this.checkout(`Swapped ${line.name} (spice ${line.spice_level}/5) for ${describe(best)}.`);
  }

  private async clear(cart: Cart) {
    let last = cart;
    if (itemsIn(cart).length > MAX_CALLS - this.calls) return this.say('That is a lot to take out one dish at a time. Use Clear cart in the cart panel.');
    for (const i of itemsIn(cart)) last = await this.must('add_to_cart', { action: 'remove', dish_id: i.dish_id, separate_order: true });
    this.state.constraints = {};
    delete this.state.retry;
    this.emit({ type: 'cart', cart: last });
    this.say('Your cart is empty. What would you like?');
  }

  private async accept(offer: Offer, index: number): Promise<void> {
    if (offer.type === 'cancel_order') {
      const r = await this.call('cancel_order', { order_id: offer.order_id });
      if (!r.ok) return this.say(r.error.message);
      this.emit({ type: 'order', order: r.data });
      return this.say(`Order ${r.data.order_id} is cancelled.`);
    }
    delete this.state.retry;
    return this.addAndPreview(offer.options[index]!, offer.quantity);
  }

  /* ---------- checkout ---------- */

  private show(bills: Bill[], stage: 1 | 2, extra: boolean, auto = false): void {
    const [first, ...others] = bills.map((b) => b.cart);
    const preview: DisplayedPreview = {
      display_id: randomUUID(), cart: { ...first!, separate: others }, stage, requires_extra_confirmation: extra,
      expires_at: bills.map((b) => b.expires_at).sort()[0]!, ...(auto ? { auto_seconds: AUTO_SECONDS } : {}),
    };
    this.state.pending = {
      tokens: bills.map((b) => this.vault.seal(b.confirmation_id)), preview,
      ...(auto ? { auto_from: new Date(this.clock.now().getTime() + AUTO_SECONDS * 1000).toISOString() } : {}),
    };
    this.emit({ type: 'preview', preview });
  }

  /**
   * Short on purpose: the preview card shows every line, price and allergen.
   * clean is false when something went wrong on the way here; the customer then always decides.
   */
  private async checkout(lead = '', clean = true): Promise<void> {
    const r = await this.call('preview_order', { include_separate: true });
    if (!r.ok) return this.say(`${lead} ${r.error.message}`.trim());
    const { separate = [], ...first } = r.data;
    const bills = [first, ...separate];
    const total = bills.reduce((n, b) => n + b.cart.total, 0);
    // Commerce asks twice for one large order. Smaller ones that add up to as much get the same care here.
    const extra = total > HIGH_VALUE_THRESHOLD;
    const auto = clean && this.profile.auto_order && !extra;
    const one = bills.length === 1;
    const where = one ? `from ${first.cart.restaurant_name}, about ${first.cart.eta_minutes} min`
      : `for ${bills.length} orders: ${and(bills.map((b) => `${b.cart.restaurant_name} (about ${b.cart.eta_minutes} min)`))}`;
    const twice = extra ? ` Because it is above ${inr(HIGH_VALUE_THRESHOLD)}, I will ask you to confirm twice.` : '';
    const ask = auto ? `Placing ${one ? 'it' : 'them'} for you now. Press Stop to change anything.` : one ? 'Shall I place it?' : 'Shall I place them all?';
    this.say(`${lead} ${inr(total)} ${where}.${twice} ${ask}`.trim());
    // The explanation comes first, then the card to act on.
    this.show(bills, 1, extra, auto);
  }

  /** place_order with one repeat after a lost answer. The ID is single-use, so asking again cannot place a second order. */
  private async placeOne(sealed: string): Promise<ToolResult<'place_order'>> {
    const input = { confirmation_id: this.vault.open(sealed) };
    let r: ToolResult<'place_order'>;
    try {
      r = await this.call('place_order', input);
    } catch (e) {
      if (!(e instanceof Uncertain)) throw e;
      r = await this.call('place_order', input);
    }
    if (!r.ok && r.error.code === 'ALREADY_USED' && typeof r.error.details?.order_id === 'string') {
      return this.call('track_order', { order_id: r.error.details.order_id });
    }
    return r;
  }

  /** The only path to place_order. Reached from a clean yes or the confirm button, never from model output. */
  private async place({ tokens: sealed, preview }: Pending): Promise<void> {
    const carts = cartsIn(preview.cart);
    if (carts.length > 1 && preview.stage === 1 && preview.requires_extra_confirmation) return this.askAgain(sealed, preview, carts);

    const orders: Order[] = [];
    const failed: { name: string; error: ErrorBody }[] = [];
    const fail = (i: number, error: ErrorBody) => failed.push({ name: carts[i]!.restaurant_name!, error });
    for (const [i, token] of sealed.entries()) {
      let r: ToolResult<'place_order'>;
      try {
        r = await this.placeOne(token);
      } catch (e) {
        // Orders already placed must be reported even when contact is lost on a later one.
        if (!orders.length) throw e;
        fail(i, { code: 'UNAVAILABLE', message: 'I lost contact before it was confirmed.' });
        continue;
      }
      if (!r.ok) fail(i, r.error);
      else if ('order_id' in r.data) orders.push(r.data);
      else if (sealed.length === 1) {
        const challenge = r.data as Challenge;
        this.say(`Nothing is ordered yet. This order is ${inr(challenge.cart.total)}, above ${inr(HIGH_VALUE_THRESHOLD)}. Please confirm once more to place it.`);
        return this.show([challenge], 2, true);
      } else fail(i, { code: 'CONFLICT', message: 'It needs a second confirmation.' });
    }
    if (orders.length) {
      this.placed(orders);
      if (failed.length) this.say(`Not confirmed: ${failed.map((f) => `${f.name}. ${f.error.message}`).join(' ')} Check your cart, then say "checkout" to try again.`);
      return;
    }
    const { code, details, message } = failed[0]!.error;
    if (code === 'INVALID_CONFIRMATION' || code === 'STALE_CART' || code === 'ALREADY_USED') {
      return this.checkout(details?.reason === 'expired' ? 'That preview expired, so nothing was ordered. Here is a fresh one.' : 'Your order changed since that preview, so nothing was ordered. Here is a fresh one.', false);
    }
    return this.say(`Nothing was ordered. ${message}`);
  }

  /** First yes to several orders worth more than the threshold together. It places nothing. */
  private async askAgain(sealed: string[], preview: DisplayedPreview, carts: Cart[]): Promise<void> {
    const bills: Bill[] = [];
    for (const [i, cart] of carts.entries()) {
      if (cart.total <= HIGH_VALUE_THRESHOLD) {
        bills.push({ cart, confirmation_id: this.vault.open(sealed[i]!), expires_at: preview.expires_at });
        continue;
      }
      // A single order above the threshold gets its second-stage ID from commerce.
      const r = await this.placeOne(sealed[i]!);
      if (!r.ok || 'order_id' in r.data) return this.checkout('Your order changed since that preview, so nothing was ordered. Here is a fresh one.', false);
      bills.push(r.data as Challenge);
    }
    this.say(`Nothing is ordered yet. These orders come to ${inr(totalOf(preview.cart))} together, above ${inr(HIGH_VALUE_THRESHOLD)}. Please confirm once more to place them.`);
    return this.show(bills, 2, true);
  }

  private placed(orders: Order[]) {
    this.state.lastOrderIds = orders.map((o) => o.order_id);
    this.state.constraints = {};
    delete this.state.retry;
    for (const order of orders) this.emit({ type: 'order', order });
    const each = and(orders.map((o) => `${o.restaurant_name} for ${inr(o.total)}`));
    this.say(orders.length === 1 ? `Order placed with ${each}. Follow it on the map.` : `Placed ${orders.length} orders: ${each}. Follow each one on the map.`);
  }

  private async track() {
    const ids = this.state.lastOrderIds ?? [];
    if (!ids.length) return this.say('I have no order from this conversation to track.');
    const lines: string[] = [];
    for (const order_id of ids) {
      const order = await this.must('track_order', { order_id });
      this.emit({ type: 'order', order });
      const status = order.status.toLowerCase().replaceAll('_', ' ');
      lines.push(ids.length === 1 ? `Order ${order.order_id} is ${status}.` : `${order.restaurant_name}: ${status}.`);
    }
    this.say(lines.join(' '));
  }
  private askCancel() {
    const ids = this.state.lastOrderIds ?? [];
    if (!ids.length) return this.say('I have no order from this conversation to cancel.');
    if (ids.length > 1) return this.say('You have several orders. Press Cancel order on the one you want to cancel. This works only until the restaurant starts preparing it.');
    this.state.offer = { type: 'cancel_order', order_id: ids[0]! };
    this.say(`Cancel order ${ids[0]}? Reply yes to cancel it. This works only until the restaurant starts preparing it.`);
  }
}

interface Bill { cart: Cart; confirmation_id: string; expires_at: string }

/** Best dish of each restaurant first (already ranked by the server), then the rest. */
const SIZES = /\((?:regular|combo|special|large|coastal)\)/i;
const plainName = (name: string) => tokens(name.replace(SIZES, '')).join(' ');
function flatten(data: SearchData): DishSummary[] {
  const open = data.restaurants.filter((r) => r.is_open);
  return [...open.flatMap((r) => r.matching_dishes.slice(0, 1)), ...open.flatMap((r) => r.matching_dishes.slice(1))];
}
