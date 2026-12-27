import { useEffect, useMemo, useState } from 'react';
import type { Order, OrderRoute, OrderStatus } from '@twiggy/contracts';
import { api } from './api.ts';
import { inr, paymentOf, shortId } from './cart.tsx';
import type { Trip } from './three/map.ts';

const STOPS: [OrderStatus, string][] = [
  ['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Cooking'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered'],
];
export const isOver = (s: OrderStatus) => s === 'DELIVERED' || s === 'CANCELLED';

export interface Tracking { route: OrderRoute; trip: Trip; /** Server clock minus this device's clock. */ offset: number }

/** Loads the owner's route and turns the order clock into a position. */
export function useTracking(order: Order | null, onOrder: (o: Order) => void): Tracking | null {
  const [got, setGot] = useState<{ route: OrderRoute; offset: number } | null>(null);
  const id = order?.order_id;
  const status = order?.status;
  useEffect(() => {
    if (!id) return;
    let gone = false;
    const load = () => api.route(id).then((route) => { if (!gone) setGot({ route, offset: Date.parse(route.server_time) - Date.now() }); }).catch(() => {});
    void load();
    // The order card has a live stream; this keeps the map right when that card is not on screen.
    const poll = status && !isOver(status) ? setInterval(() => { void api.order(id).then((o) => { if (!gone) onOrder(o); }).catch(() => {}); void load(); }, 5000) : undefined;
    return () => { gone = true; clearInterval(poll); };
  }, [id, status, onOrder]);
  const name = order?.restaurant_name;
  return useMemo(() => {
    if (!got || !id || !status || !name || got.route.order_id !== id) return null;
    const { route, offset } = got;
    const progress = () => {
      if (status === 'DELIVERED') return 1;
      if (status !== 'OUT_FOR_DELIVERY' || !route.departs_at || !route.arrives_at) return 0;
      const [from, to] = [Date.parse(route.departs_at), Date.parse(route.arrives_at)];
      // Never show an arrival before the server records it.
      return Math.min(0.97, Math.max(0, (Date.now() + offset - from) / Math.max(1, to - from)));
    };
    return { route, offset, trip: { id, name, from: route.restaurant, to: route.delivery, status, progress } };
  }, [got, id, status, name]);
}

const wait = (at: string | null, now: number) => {
  const s = Math.ceil((Date.parse(at ?? '') - now) / 1000);
  return s > 1 ? `in ${s >= 60 ? `${Math.floor(s / 60)} min ` : ''}${s % 60} sec` : 'any moment now';
};

export function TripPanel({ order, tracking, onPay }: { order: Order; tracking: Tracking | null; /** Set once the food is here and not paid for. */ onPay: (() => void) | null }) {
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const over = isOver(order.status);
  useEffect(() => {
    if (over) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [over]);
  const route = tracking?.route;
  const clock = now + (tracking?.offset ?? 0);
  const p = tracking?.trip.progress() ?? 0;
  const reached = STOPS.findIndex(([s]) => s === order.status);
  const time = (at: string) => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const timing = order.status === 'CANCELLED' ? ['Status', 'Cancelled'] as const
    : order.status === 'DELIVERED' ? ['Arrived', time(order.updated_at)] as const
      : order.status === 'OUT_FOR_DELIVERY' ? ['Arrives', wait(route?.arrives_at ?? null, clock)] as const : ['Leaves', wait(route?.departs_at ?? null, clock)] as const;
  return (
    <section className="trip" aria-label="Live tracking">
      <dl>
        <div className="big"><dt>{timing[0]}</dt><dd>{timing[1]}</dd></div>
        {onPay ? <div><button className="primary" onClick={onPay}>Pay {inr(order.total)}</button></div> : paymentOf(order) === 'paid' ? <div><dt>Payment</dt><dd>Paid</dd></div> : <div><dt>Demo rider</dt><dd>{route ? `${(route.distance_km * (1 - p)).toFixed(1)} km away` : '…'}</dd></div>}
        <div className="trip-id"><dt>Order</dt><dd><code title={order.order_id}>{shortId(order.order_id)}</code> <button className="link" onClick={() => { void navigator.clipboard?.writeText(order.order_id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {}); }}>{copied ? 'Copied' : 'Copy'}</button></dd></div>
      </dl>
      {order.status !== 'CANCELLED' && (
        <ol className="stops">
          {STOPS.map(([s, text], i) => <li key={s} className={i <= reached ? 'past' : ''} aria-current={i === reached ? 'step' : undefined}>{text}</li>)}
        </ol>
      )}
    </section>
  );
}