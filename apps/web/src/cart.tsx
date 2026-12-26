import { useEffect, useState } from 'react';
import type { Cart, CartInput, Order, OrderStatus } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { Photo } from './photo.tsx';
import { DIET_LABEL, allergenLabel } from './profile.tsx';

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const VEG = { veg: 'Veg', egg: 'Contains egg', nonveg: 'Non-veg' } as const;

/** The green, brown or red square that Indian menus print beside a dish. */
export const VegMark = ({ type }: { type: keyof typeof VEG }) => <span className={`mark ${type}`}><span className="sr">{VEG[type]} </span></span>;

export function Items({ items }: { items: Cart['items'] }) {
  return (
    <ul className="items">
      {items.map((i) => (
        <li key={i.dish_id} className="with-photo">
          <Photo name={i.name} />
          <div>
            <div className="line"><strong>{i.quantity} × {i.name}</strong><span>{inr(i.line_total)}</span></div>
            <DishFacts item={i} />
          </div>
        </li>
      ))}
    </ul>
  );
}
export function DishFacts({ item }: { item: Pick<Cart['items'][number], 'veg_type' | 'jain_friendly' | 'spice_level' | 'allergens'> }) {
  return (
    <p className="facts">
      <span><span className={`mark ${item.veg_type}`} />{VEG[item.veg_type]}{item.jain_friendly ? ', Jain-friendly' : ''}</span>
      <span>Spice {item.spice_level}/5</span>
      <span>{item.allergens.length ? `Declares ${item.allergens.map(allergenLabel).join(', ')}` : 'No declared allergens'}</span>
    </p>
  );
}

/** Cart writes, with a way forward when one is refused. Commerce still makes every decision. */
export function useCartEdit(cart: Cart | null, onChange: (c: Cart) => void) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ message: string; fix?: { label: string; run: () => Promise<Cart> } } | null>(null);
  const run = (work: () => Promise<Cart>, input?: CartInput) => {
    setSaving(true);
    setProblem(null);
    work().then(onChange).catch((e: unknown) => {
      const error = e instanceof ApiError ? e : null;
      const total = Number(error?.details.projected_total);
      if (input && error?.code === 'OVER_BUDGET' && total) {
        const limit = Math.ceil(total / 100) * 100;
        setProblem({
          message: `That makes ${inr(total)}, over your ${inr(Number(error.details.limit))} limit.`,
          fix: { label: `Raise limit to ${inr(limit)}`, run: () => api.editCart({ ...input, constraints: { max_total: limit, user_approved_change: true } }) },
        });
      } else if (input && error?.code === 'RESTAURANT_CONFLICT') {
        setProblem({
          message: `${error.message}`,
          fix: { label: 'Clear cart and add this', run: async () => { await api.clearCart(); return api.editCart({ dish_id: input.dish_id, action: 'add' }); } },
        });
      } else {
        setProblem({ message: error?.message ?? 'Could not update the cart.' });
        void api.cart().then(onChange).catch(() => {});
      }
    }).finally(() => setSaving(false));
  };
  /** Sets how many of a dish are in the cart. Zero removes it. */
  const setCount = (dish_id: string, count: number) => {
    const input: CartInput = count === 0 ? { dish_id, action: 'remove' } : { dish_id, action: 'set', quantity: count, ...(cart ? { expected_version: cart.version } : {}) };
    run(() => api.editCart(input), count === 0 ? undefined : { dish_id, action: 'set', quantity: count });
  };
  const notice = problem && (
    <div className="notice" role="alert">
      <p>{problem.message}</p>
      {problem.fix && <div className="row"><button className="dark" disabled={saving} onClick={() => run(problem.fix!.run)}>{problem.fix.label}</button><button className="link" onClick={() => setProblem(null)}>Keep my cart</button></div>}
    </div>
  );
  return { saving, setCount, clear: () => run(api.clearCart), notice };
}

export function Counter({ name, count, disabled, onCount }: { name: string; count: number; disabled: boolean; onCount: (n: number) => void }) {
  if (!count) return <button className="add" disabled={disabled} onClick={() => onCount(1)}>Add<span className="sr"> {name}</span></button>;
  return (
    <div className="qty" role="group" aria-label={`Quantity of ${name}`}>
      <button disabled={disabled} aria-label={count === 1 ? `Remove ${name}` : `One fewer ${name}`} onClick={() => onCount(count - 1)}>−</button>
      <span>{count}</span>
      <button disabled={disabled} aria-label={`One more ${name}`} onClick={() => onCount(count + 1)}>+</button>
    </div>
  );
}

export function CartPanel({ cart, busy, reviewing, auto, onChange, onCheckout, onMenu }: {
  cart: Cart | null; busy: boolean; /** A bill is already waiting in the chat. */ reviewing: boolean; /** Auto-order is on. */ auto: boolean;
  onChange: (c: Cart) => void; onCheckout: () => void; onMenu: () => void;
}) {
  const { saving, setCount, clear, notice } = useCartEdit(cart, onChange);
  if (!cart) return <p className="hint">Loading your cart…</p>;
  const locked = busy || saving;
  if (!cart.items.length) {
    return <div className="empty"><p>Your cart is empty. Ask Genie, or pick from a menu.</p><button className="quiet" onClick={onMenu}>Browse menu</button></div>;
  }
  const c = cart.constraints;
  const limits = [
    cart.budget.source === 'meal' && `${cart.budget.exclusive ? 'under' : 'up to'} ${inr(cart.budget.limit)}`,
    c.diet && DIET_LABEL[c.diet], ...(c.exclude_allergens ?? []).map((a) => `no ${allergenLabel(a)}`), c.max_eta_minutes && `within ${c.max_eta_minutes} min`,
    c.min_spice && `spice ${c.min_spice} or more`, c.max_spice !== undefined && c.max_spice < 5 && `spice ${c.max_spice} or less`,
  ].filter(Boolean);
  return (
    <>
      <p className="hint">{cart.restaurant_name}</p>
      <ul className="items">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="with-photo">
            <Photo name={i.name} />
            <div>
              <strong>{i.name}</strong>
              {i.allergens.length > 0 && <p className="facts">Declares {i.allergens.map(allergenLabel).join(', ')}</p>}
              <div className="line"><Counter name={i.name} count={i.quantity} disabled={locked} onCount={(n) => setCount(i.dish_id, n)} /><span>{inr(i.line_total)}</span></div>
            </div>
          </li>
        ))}
      </ul>
      <div className="sum">
        {notice}
        <button className="link" disabled={busy} onClick={onMenu}>Add more dishes</button>
        {limits.length > 0 && <p className="hint">This meal: {limits.join(', ')}</p>}
        <div className="line grand"><span>Total</span><span data-testid="cart-total">{inr(cart.total)}</span></div>
        {!reviewing && <button className="primary" disabled={locked} onClick={onCheckout}>{auto ? 'Order now' : 'Review order'}</button>}
        <button className="link" disabled={locked} onClick={clear}>Clear cart</button>
      </div>
    </>
  );
}
const STATUS: Record<OrderStatus, string> = {
  PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Cooking', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered', CANCELLED: 'Cancelled',
};
/** Enough to recognise an order. The full ID is copied from the map panel. */
export const shortId = (id: string) => id.slice(0, 8).toUpperCase();
const finished = (s: OrderStatus) => s === 'DELIVERED' || s === 'CANCELLED';

export function OrderCard({ initial, onStatus, onTrack }: { initial: Order; onStatus: (o: Order) => void; onTrack: (id: string) => void }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState('');
  const [live, setLive] = useState(true);
  const id = initial.order_id;
  const done = finished(order.status);
  useEffect(() => { onStatus(order); }, [order, onStatus]);

  useEffect(() => {
    if (done) return;
    // EventSource reconnects by itself and resends Last-Event-ID, so nothing is missed or repeated.
    const source = new EventSource(`/api/orders/${id}/events`);
    source.addEventListener('status', () => { setLive(true); void api.order(id).then(setOrder).catch(() => {}); });
    source.onerror = () => { setLive(false); void api.order(id).then(setOrder).catch(() => {}); };
    return () => source.close();
  }, [id, done]);

  return (
    <section className="bill order" aria-label="Order status">
      <div className="line"><h3>{order.restaurant_name}</h3><strong>{inr(order.total)}</strong></div>
      <div className="thumbs">{order.items.slice(0, 4).map((i) => <Photo key={i.dish_id} name={i.name} />)}</div>
      <p>{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      <div className="line"><strong data-testid="order-status" role="status">{STATUS[order.status]}</strong><span className="hint">Order <code title={id}>{shortId(id)}</code></span></div>
      {!done && !live && <p className="hint" role="status">Reconnecting to live status…</p>}
      <div className="row">
        <button className="quiet" onClick={() => onTrack(id)}>Track on map</button>
        {(order.status === 'PLACED' || order.status === 'ACCEPTED') && (
          <button className="link" onClick={() => void api.cancelOrder(id).then(setOrder).catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'Could not cancel.'))}>Cancel order</button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}