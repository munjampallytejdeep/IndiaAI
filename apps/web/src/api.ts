import type { Cart, CartInput, ChatEvent, ChatRequest, DisplayedPreview, MenuData, Order, OrderRoute, PaymentMethod, Profile, ProfilePatch, SearchData, Signup } from '@twiggy/contracts';

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly details: Record<string, unknown> = {}) { super(message); }
}
export interface Meta {
  city_centres: Record<string, { lat: number; lng: number }>;
  model: { provider: string; name: string; ready: boolean };
}
export interface History { conversation_id: string | null; turns: { turn_id: string; text: string; events: ChatEvent[] }[]; preview: DisplayedPreview | null }
interface Session { profile: Profile; csrf_token: string }

let csrf = '';

async function send(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch {
    throw new ApiError('OFFLINE', 'Could not reach Twiggy. Check your connection and try again.', 0);
  }
  if (res.ok) return res;
  const error = ((await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: Record<string, unknown> } } | null)?.error;
  throw new ApiError(error?.code ?? 'UNAVAILABLE', error?.message ?? 'Twiggy is not responding. Try again shortly.', res.status, error?.details);
}
const json = async <T>(method: string, path: string, body?: unknown) => (await (await send(method, path, body)).json()) as T;
const session = async (p: Promise<Session>) => {
  const s = await p;
  csrf = s.csrf_token;
  return s.profile;
};

/** Browsing shows every restaurant and dish the diet and allergies allow. The budget is checked when a dish is added. */
const ANY_PRICE = '100000';

export const api = {
  meta: () => json<Meta>('GET', '/api/meta'),
  profile: () => session(json<Session>('GET', '/api/profile')),
  login: (email: string, password: string) => session(json<Session>('POST', '/api/auth/login', { email, password })),
  signup: (body: Signup) => session(json<Session>('POST', '/api/auth/signup', body)),
  logout: async () => { await send('POST', '/api/auth/logout', {}); csrf = ''; },
  saveProfile: async (patch: ProfilePatch) => (await json<{ profile: Profile }>('PATCH', '/api/profile', patch)).profile,
  restaurants: (filters: Record<string, string>) => json<SearchData>('GET', `/api/restaurants?${new URLSearchParams({ max_total: ANY_PRICE, ...filters, limit: '50' })}`),
  menu: (id: string) => json<MenuData>('GET', `/api/restaurants/${id}/menu?limit=50&max_total=${ANY_PRICE}`),
  cart: () => json<Cart>('GET', '/api/cart'),
  /** Dishes from another restaurant start a separate order beside the first. */
  editCart: (input: CartInput) => json<Cart>('POST', '/api/cart/items', { ...input, separate_order: true }),
  clearCart: () => json<Cart>('DELETE', '/api/cart'),
  order: (id: string) => json<Order>('GET', `/api/orders/${id}`),
  route: (id: string) => json<OrderRoute>('GET', `/api/orders/${id}/route`),
  cancelOrder: (id: string) => json<Order>('POST', `/api/orders/${id}/cancel`, {}),
  payOrder: (id: string, method: PaymentMethod) => json<Order>('POST', `/api/orders/${id}/pay`, { method }),
  history: () => json<History>('GET', '/api/chat/latest'),

  async chat(body: ChatRequest, onEvent: (e: ChatEvent) => void): Promise<void> {
    const res = await send('POST', '/api/chat', body);
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let finished = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop()!;
        for (const block of blocks) {
          const line = block.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          const event = JSON.parse(line.slice(6)) as ChatEvent;
          if (event.type === 'done') finished = true;
          onEvent(event);
        }
      }
    } catch { /* handled below */ }
    if (!finished) throw new ApiError('OFFLINE', 'The connection dropped before Genie finished.', 0);
  },
};
