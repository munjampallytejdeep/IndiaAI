import { useEffect, useState } from 'react';
import type { Cart, Order, OrderStatus } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { DIET_LABEL, allergenLabel } from './profile.tsx';

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const VEG = { veg: 'Veg', egg: 'Contains egg', nonveg: 'Non-veg' } as const;

export function Items({ items }: { items: Cart['items'] }) {
  return (
    <ul className="items">
      {items.map((i) => (
        <li key={i.dish_id}>
          <div className="line"><span><strong>{i.quantity} × {i.name}</strong></span><span>{inr(i.line_total)}</span></div>
          <DishFacts item={i} />
        </li>
      ))}
    </ul>
  );
}
export function DishFacts({ item }: { item: Pick<Cart['items'][number], 'veg_type' | 'jain_friendly' | 'spice_level' | 'allergens'> }) {
  return (
    <p className="facts">
      <span className={`veg ${item.veg_type}`}>{VEG[item.veg_type]}{item.jain_friendly ? ', Jain-friendly' : ''}</span>
      {' · '}Spice {item.spice_level}/5{' · '}
      {item.allergens.length ? `Declares ${item.allergens.map(allergenLabel).join(', ')}` : 'No declared allergens'}
    </p>
  );
}

export function CartPanel({ cart, busy, onChange, onCheckout }: {
  cart: Cart | null; busy: boolean; onChange: (c: Cart) => void; onCheckout: () => void;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  if (!cart) return <p className="hint">Loading your cart…</p>;
  const act = (work: () => Promise<Cart>) => {
    setSaving(true);
    setError('');
    work().then(onChange).catch((e: unknown) => {
      setError(e instanceof ApiError ? e.message : 'Could not update the cart.');
      void api.cart().then(onChange).catch(() => {});
    }).finally(() => setSaving(false));
  };
  const locked = busy || saving;
  const c = cart.constraints;
  const limits = [
    c.diet && DIET_LABEL[c.diet], ...(c.exclude_allergens ?? []).map((a) => `no ${allergenLabel(a)}`), c.max_eta_minutes && `within ${c.max_eta_minutes} min`,
    c.min_spice && `spice ${c.min_spice} or more`, c.max_spice !== undefined && c.max_spice < 5 && `spice ${c.max_spice} or less`,
  ].filter(Boolean);
  return (
    <>
      {cart.items.length === 0 ? <p className="empty">Your cart is empty. Ask Genie for something to eat.</p> : (
        <>
          <p className="from">From {cart.restaurant_name}</p>
          <ul className="items">
            {cart.items.map((i) => (
              <li key={i.dish_id}>
                <div className="line"><strong>{i.name}</strong><span>{inr(i.line_total)}</span></div>
                <DishFacts item={i} />
                <div className="qty" role="group" aria-label={`Quantity of ${i.name}`}>
                  <button className="quiet" disabled={locked} aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One fewer ${i.name}`}
                    onClick={() => act(() => api.editCart(i.quantity === 1 ? { dish_id: i.dish_id, action: 'remove' } : { dish_id: i.dish_id, action: 'set', quantity: i.quantity - 1, expected_version: cart.version }))}>−</button>
                  <span>{i.quantity}</span>
                  <button className="quiet" disabled={locked} aria-label={`One more ${i.name}`}
                    onClick={() => act(() => api.editCart({ dish_id: i.dish_id, action: 'set', quantity: i.quantity + 1, expected_version: cart.version }))}>+</button>
                  <span className="hint">{inr(i.unit_price)} each</span>
                  <button className="link" disabled={locked} onClick={() => act(() => api.editCart({ dish_id: i.dish_id, action: 'remove' }))}>Remove<span className="sr"> {i.name}</span></button>
                </div>
              </li>
            ))}
          </ul>
          <dl className="totals">
            <div className="grand"><dt>Total</dt><dd data-testid="cart-total">{inr(cart.total)}</dd></div>
            <div><dt>Limit</dt><dd>{cart.budget.exclusive ? 'under' : 'up to'} {inr(cart.budget.limit)}</dd></div>
            <div><dt>Delivery</dt><dd>about {cart.eta_minutes} min to {cart.delivery_city}</dd></div>
          </dl>
          {limits.length > 0 && <p className="hint">For this meal: {limits.join(', ')}</p>}
          <div className="row">
            <button className="primary" disabled={locked} onClick={onCheckout}>Preview order</button>
            <button className="quiet" disabled={locked} onClick={() => act(api.clearCart)}>Clear cart</button>
          </div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">Allergens are as declared in the catalogue. Restaurants do not guarantee the absence of cross-contact.</p>
    </>
  );
}

const STEPS: [OrderStatus, string][] = [
  ['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Preparing'], ['OUT_FOR_DELIVERY', 'Out for delivery'], ['DELIVERED', 'Delivered'],
];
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

  const reached = new Map(order.history.map((h) => [h.status, h.at]));
  return (
    <section className="card order" aria-label="Order status">
      <h3>{order.restaurant_name}</h3>
      <p className="hint">Order ID <code>{id}</code></p>
      <Items items={order.items} />
      <div className="line"><strong>Total</strong><strong>{inr(order.total)}</strong></div>
      <ol className="steps">
        {(order.status === 'CANCELLED' ? [...STEPS.filter(([s]) => reached.has(s)), ['CANCELLED', 'Cancelled'] as const] : STEPS).map(([s, text]) => (
          <li key={s} className={reached.has(s) ? 'reached' : ''} aria-current={order.status === s ? 'step' : undefined}>
            {text}{reached.has(s) && <time dateTime={reached.get(s)}>{new Date(reached.get(s)!).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>}
          </li>
        ))}
      </ol>
      <p className="hint" role="status">{done ? `This order is ${order.status.toLowerCase()}.` : live ? 'Live status. This demo runs faster than the estimate.' : 'Reconnecting to live status…'}</p>
      <button className="quiet" onClick={() => onTrack(id)}>Track on map</button>
      {(order.status === 'PLACED' || order.status === 'ACCEPTED') && (
        <button className="quiet" onClick={() => void api.cancelOrder(id).then(setOrder).catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'Could not cancel.'))}>Cancel order</button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
