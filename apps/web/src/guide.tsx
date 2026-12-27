import { useEffect } from 'react';
import { cartsIn, type Cart, type Order, type OrderStatus, type ToolName } from '@twiggy/contracts';
import type { Meta } from './api.ts';
import { TripMap } from './scene.tsx';
import { TripPanel, type Tracking } from './tracking.tsx';
import { paymentOf } from './cart.tsx';

/** Where the customer is. Worked out from real results, never from what a model says. */
export type Phase = 'start' | 'working' | 'answer' | 'choose' | 'approve' | 'approve_again' | 'stale' | 'tracking' | 'problem';
export interface Activity { phase: Phase; doing?: string; tool?: ToolName }

export const STATUS_LINE: Record<OrderStatus, string> = {
  PLACED: 'Your order is in. You can still cancel it.',
  ACCEPTED: 'The restaurant accepted your order.',
  PREPARING: 'Your food is being cooked.',
  OUT_FOR_DELIVERY: 'Your food is on the way.',
  DELIVERED: 'Your food is here. Enjoy your meal.',
  CANCELLED: 'That order is cancelled.',
};

/** One line that says what to do next. */
export function guidance(a: Activity, cart: Cart | null, order: OrderStatus | null): string {
  switch (a.phase) {
    case 'working': return a.doing ? `${a.doing}…` : 'Thinking…';
    case 'choose': return 'No exact match, but these fit. Choose one.';
    case 'approve': return 'Check the bill, then press Confirm order.';
    case 'approve_again': return 'This is a large order, so confirm once more. Nothing is ordered yet.';
    case 'stale': return 'That bill is out of date. Get a new preview when you are ready.';
    case 'problem': return 'Something went wrong. Your cart is safe, so try again.';
    case 'tracking': if (order) return STATUS_LINE[order]; break;
    case 'answer': case 'start': break;
  }
  return cart && cartsIn(cart).length ? 'Anything else, or shall we check out?' : 'Tell me what you feel like eating.';
}

/** The map side of the page while an order is tracked. */
export function Tracker({ order, others, onPick, onPay, tracking, meta, wide, onWide, onClose }: {
  order: Order; /** Every order still under way, with this one, oldest first. */ others: Order[]; onPick: (id: string) => void; onPay: (id: string) => void; tracking: Tracking | null; meta: Meta | null; wide: boolean; onWide: (wide: boolean) => void; onClose: () => void;
}) {
  useEffect(() => {
    if (!wide) return;
    const leave = (e: KeyboardEvent) => { if (e.key === 'Escape') onWide(false); };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [wide, onWide]);
  return (
    <div className={`tracker${wide ? ' wide' : ''}`}>
      {tracking && meta ? <TripMap trip={tracking.trip} centres={meta.city_centres} wide={wide} onWide={onWide} onClose={onClose} /> : <div className="map" />}
      {others.length > 1 && (
        <div className="pills switcher" role="group" aria-label="Your orders">
          {others.map((o) => <button key={o.order_id} aria-pressed={o.order_id === order.order_id} onClick={() => onPick(o.order_id)}>{o.restaurant_name}</button>)}
        </div>
      )}
      <TripPanel order={order} tracking={tracking} onPay={paymentOf(order) === 'due' ? () => onPay(order.order_id) : null} />
    </div>
  );
}