import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { z } from 'zod';
import {
  CITIES, CartInputSchema, ChatRequestSchema, EvalProfileSchema, FiltersSchema, LoginSchema, OrderRefSchema, PaymentInputSchema,
  PlaceInputSchema, ProfilePatchSchema, SignupSchema, type ErrorCode,
} from '@twiggy/contracts';
import { Commerce, DomainError, Identity, TERMINAL, systemClock, type Clock, type Principal } from '@twiggy/commerce';
import type { Db } from '@twiggy/db';
import type { Config } from '../config.ts';
import { Genie } from '../genie/controller.ts';
import type { Interpreter } from '../genie/interpreter.ts';
import { errorBody, handleMcp } from '../mcp/server.ts';

const COOKIE = 'twiggy_session';
const STATUS: Partial<Record<ErrorCode, number>> = {
  INVALID_INPUT: 400, UNKNOWN_ALLERGEN: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, RATE_LIMITED: 429,
  UNAVAILABLE: 503, INTERNAL: 500,
};

/** Query strings arrive as text; convert only the known numeric, boolean and list filters. */
function queryFilters(query: Request['query']) {
  const out: Record<string, unknown> = { ...query };
  // Vercel adds the /api/:path* rewrite capture to the query string.
  // Keep strict validation for every other key and for non-Vercel requests.
  if (process.env.VERCEL === '1') delete out.path;
  for (const key of ['min_rating', 'max_price', 'max_total', 'max_eta_minutes', 'min_spice', 'max_spice', 'quantity', 'limit']) {
    if (typeof out[key] === 'string' && out[key] !== '') out[key] = Number(out[key]);
  }
  for (const key of ['veg', 'max_total_exclusive']) {
    if (out[key] === 'true' || out[key] === 'false') out[key] = out[key] === 'true';
  }
  if (typeof out.allergens === 'string') out.allergens = out.allergens.split(',').filter(Boolean);
  return FiltersSchema.parse(out);
}

export interface AppDeps { db: Db; config: Config; log: Logger; interpreter: Interpreter; clock?: Clock }

export function createApp({ db, config, log, interpreter, clock = systemClock }: AppDeps) {
  const commerce = new Commerce(db, clock);
  const identity = new Identity(db, clock);
  const genie = new Genie({ db, identity, interpreter, clock, log, mcpUrl: () => config.mcpUrl, secret: config.secret });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': config.production ? [] : null } },
  }));
  app.use((req, res, next) => {
    res.locals.id = randomUUID();
    res.setHeader('X-Request-Id', res.locals.id);
    const started = performance.now();
    res.on('finish', () => log.info({
      id: res.locals.id, method: req.method, route: req.route?.path ?? 'static', status: res.statusCode,
      ms: Math.round(performance.now() - started),
    }, 'request'));
    next();
  });

  app.get('/healthz', (_req, res) => void res.json({ ok: true }));
  /** One city at a time, so a cold start opens one database connection and not one per city. Cached afterwards. */
  const cityCentres = async () => {
    const centres: Record<string, { lat: number; lng: number }> = {};
    for (const c of CITIES) centres[c] = await identity.cityCentre(c);
    return centres;
  };
  app.get('/readyz', async (_req, res) => {
    try {
      const [restaurants, dishes] = await Promise.all([db.restaurant.count(), db.dish.count()]);
      const ok = restaurants >= 120 && dishes >= 3000;
      if (ok) await cityCentres();
      res.status(ok ? 200 : 503).json({ ok, database: true, seeded: ok });
    } catch {
      res.status(503).json({ ok: false, database: false, seeded: false });
    }
  });

  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  // Serverless instances can freeze between requests. Catch up due transitions
  // on commerce requests and while a customer watches the delivery stream.
  const onDemand = process.env.VERCEL === '1';

  /* ---------- authentication ---------- */

  const csrfFor = (sessionToken: string) => createHmac('sha256', config.secret).update(`csrf:${sessionToken}`).digest('base64url');
  const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const bearer = (req: Request) => /^Bearer ([A-Za-z0-9_-]+)$/i.exec(req.headers.authorization ?? '')?.[1];
  const unauthenticated = () => new DomainError('UNAUTHENTICATED', 'Sign in or send a valid bearer token.');
  const checkOrigin = (req: Request) => {
    const origin = req.headers.origin;
    if (origin && !config.origins.includes(origin)) throw new DomainError('FORBIDDEN', 'Origin not allowed.');
  };

  /** A bearer header always wins; it never falls back to the cookie. */
  const auth = async (req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization !== undefined) {
      const principal = await identity.authenticate(bearer(req));
      if (!principal || principal.kind === 'session') throw unauthenticated();
      res.locals.principal = principal;
      return next();
    }
    const token = (req.cookies as Record<string, string | undefined>)[COOKIE];
    const principal = await identity.authenticate(token);
    if (!principal || principal.kind !== 'session' || !token) throw unauthenticated();
    if (!['GET', 'HEAD'].includes(req.method)) {
      checkOrigin(req);
      if (!sameText(req.get('x-csrf-token') ?? '', csrfFor(token))) throw new DomainError('FORBIDDEN', 'Missing or invalid CSRF token.');
    }
    res.locals.principal = principal;
    res.locals.csrf = csrfFor(token);
    next();
  };
  const user = (res: Response) => (res.locals.principal as Principal).userId;
  const limit = (perMinute: number) => rateLimit({
    windowMs: 60_000, limit: perMinute, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => void res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a minute and try again.' } }),
  });
  const startSession = async (res: Response, token: string, status: number) => {
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: config.production, path: '/', maxAge: 7 * 86_400_000 });
    const principal = (await identity.authenticate(token))!;
    res.status(status).json({ profile: await identity.profile(principal.userId), csrf_token: csrfFor(token) });
  };

  const loginLimit = limit(20);
  app.post('/api/auth/signup', loginLimit, async (req, res) => {
    checkOrigin(req);
    await startSession(res, await identity.signup(SignupSchema.parse(req.body)), 201);
  });
  app.post('/api/auth/login', loginLimit, async (req, res) => {
    checkOrigin(req);
    const { email, password } = LoginSchema.parse(req.body);
    await startSession(res, await identity.login(email, password), 200);
  });
  app.post('/api/auth/logout', auth, async (_req, res) => {
    await identity.revoke((res.locals.principal as Principal).digest);
    res.clearCookie(COOKIE, { path: '/' }).status(204).end();
  });

  if (config.evalTokens) {
    app.post('/api/eval/token', limit(600), async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ token: await identity.createEvalUser(EvalProfileSchema.parse(req.body)) });
    });
  }

  app.get('/api/meta', async (_req, res) => {
    const centres = await cityCentres();
    res.json({ city_centres: centres, model: { provider: interpreter.provider, name: interpreter.model, ready: interpreter.ready } });
  });
  app.get('/api/profile', auth, async (_req, res) => {
    res.json({ profile: await identity.profile(user(res)), csrf_token: res.locals.csrf });
  });
  app.patch('/api/profile', auth, async (req, res) => {
    res.json({ profile: await identity.updateProfile(user(res), ProfilePatchSchema.parse(req.body)) });
  });

  /* ---------- commerce REST, same services as MCP ---------- */

  const param = (req: Request, key: string) => z.string().max(64).parse(req.params[key]);
  app.get('/api/restaurants', auth, async (req, res) => {
    res.json(await commerce.searchRestaurants(user(res), queryFilters(req.query)));
  });
  app.get('/api/restaurants/:id/menu', auth, async (req, res) => {
    res.json(await commerce.getMenu(user(res), param(req, 'id'), queryFilters(req.query)));
  });
  app.get('/api/cart', auth, async (_req, res) => void res.json(await commerce.viewCart(user(res), true)));
  app.post('/api/cart/items', auth, async (req, res) => {
    res.json(await commerce.updateCart(user(res), CartInputSchema.parse(req.body)));
  });
  app.delete('/api/cart', auth, async (_req, res) => void res.json(await commerce.clearCart(user(res))));
  app.post('/api/orders/preview', auth, async (_req, res) => void res.json(await commerce.previewOrder(user(res))));
  app.post('/api/orders', auth, async (req, res) => {
    const result = await commerce.placeOrder(user(res), PlaceInputSchema.parse(req.body).confirmation_id);
    res.status('order_id' in result ? 201 : 200).json(result);
  });
  app.get('/api/orders/:id', auth, async (req, res) => {
    res.json(await commerce.trackOrder(user(res), OrderRefSchema.parse({ order_id: req.params.id }).order_id));
  });
  app.get('/api/orders/:id/route', auth, async (req, res) => {
    res.json(await commerce.orderRoute(user(res), OrderRefSchema.parse({ order_id: req.params.id }).order_id));
  });
  app.post('/api/orders/:id/cancel', auth, async (req, res) => {
    res.json(await commerce.cancelOrder(user(res), OrderRefSchema.parse({ order_id: req.params.id }).order_id));
  });

  app.post('/api/orders/:id/pay', auth, async (req, res) => {
    const { method } = PaymentInputSchema.parse(req.body);
    res.json(await commerce.payOrder(user(res), OrderRefSchema.parse({ order_id: req.params.id }).order_id, method));
  });

  const openStream = (res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
  };
  app.get('/api/orders/:id/events', auth, async (req, res) => {
    const userId = user(res);
    const { order_id } = OrderRefSchema.parse({ order_id: req.params.id });
    await commerce.trackOrder(userId, order_id);
    let last = z.coerce.number().int().min(0).catch(0).parse(req.get('last-event-id') ?? 0);
    openStream(res);
    let open = true;
    res.on('close', () => { open = false; });
    for (let beat = 0; open; beat += 1) {
      try {
        if (onDemand) await commerce.advanceOrders(order_id);
        for (const e of await commerce.orderEvents(userId, order_id, last)) {
          last = e.id;
          res.write(`id: ${e.id}\nevent: status\ndata: ${JSON.stringify({ order_id, status: e.status, at: e.at.toISOString() })}\n\n`);
          if ((TERMINAL as readonly string[]).includes(e.status)) open = false;
        }
      } catch {
        open = false; // The browser reconnects with Last-Event-ID.
      }
      if (open && beat % 15 === 14) res.write(': keep-alive\n\n');
      if (open) await new Promise((r) => setTimeout(r, config.eventPollMs));
    }
    res.end();
  });

  /* ---------- chat ---------- */

  app.post('/api/chat', auth, limit(120), async (req, res) => {
    const input = ChatRequestSchema.parse(req.body);
    const conversation = await genie.begin(user(res), input);
    openStream(res);
    // A dropped connection does not abort the turn; the reply is stored and can be reloaded.
    await genie.run(conversation, input, (event) => {
      if (!res.writableEnded && !res.destroyed) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });
    res.end();
  });
  app.get('/api/chat/latest', auth, async (_req, res) => void res.json(await genie.history(user(res))));

  /* ---------- MCP ---------- */

  app.use('/mcp', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!config.mcpOrigins.includes(origin)) throw new DomainError('FORBIDDEN', 'Origin not allowed.');
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id');
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      if (req.method === 'OPTIONS') return void res.status(204).end();
    }
    next();
  });
  app.all('/mcp', async (req, res) => {
    const principal = await identity.authenticate(bearer(req));
    if (!principal || principal.kind === 'session') {
      res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy-genie"');
      return void res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Missing, invalid or expired bearer token' }, id: null });
    }
    if (req.method !== 'POST') {
      return void res.status(405).setHeader('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
    }
    await handleMcp(req, res, principal.userId, commerce, log.child({ id: res.locals.id as string }));
  });

  /* ---------- web assets and errors ---------- */

  app.use('/api', () => { throw new DomainError('NOT_FOUND', 'No such endpoint.'); });
  if (config.webDir) {
    const dir = config.webDir;
    app.use(express.static(dir, { index: false }));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(dir, 'index.html')));
  }
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return void res.end();
    const http = e as { type?: string; status?: number };
    if (http.type?.startsWith('entity.')) {
      return void res.status(http.status ?? 400).json({ error: { code: 'INVALID_INPUT', message: 'The request body is not valid JSON or is too large.' } });
    }
    const error = errorBody(e, log);
    res.status(STATUS[error.code] ?? 409).json({ error });
  });
  return { app, commerce, identity };
}
