import type { Order } from '@twiggy/contracts';
import { inr, paymentOf } from './cart.tsx';
import type { Activity } from './guide.tsx';

/** Every stage from a wish to the door, and who does it. */
const STAGES = [['Your wish', 'You'], ['Search', 'Genie'], ['Cart', 'Genie'], ['Bill', 'You'], ['Order', 'Genie'], ['Cooking', 'Restaurant'], ['On the way', 'Rider'], ['Your door', 'Rider'], ['Payment', 'You']] as const;
const DOING: Record<string, number> = {
  search_restaurants: 1, get_menu: 1, add_to_cart: 2, view_cart: 2, preview_order: 3, place_order: 4,
};
interface Now { at: number; who: string; what: string; yours?: boolean; stopped?: boolean }

/** Worked out from real results only: the tool that is running, the cart, and the order's own status. */
function now({ phase, tool, doing }: Activity, items: number, order: Order | null): Now {
  if (phase === 'working') return { at: tool ? DOING[tool] ?? 0 : 0, who: 'Genie is working', what: doing ?? 'Reading your message' };
  if (phase === 'approve') return { at: 3, who: 'Your turn', what: 'Confirm the bill. You pay on arrival', yours: true };
  if (phase === 'approve_again') return { at: 3, who: 'Your turn', what: `Confirm once more, because it is above ${inr(2000)}`, yours: true };
  if (phase === 'stale') return { at: 3, who: 'Your turn', what: 'Get a new bill', yours: true };
  if (phase === 'choose') return { at: 1, who: 'Your turn', what: 'Choose one of the dishes', yours: true };
  switch (order?.status) {
    case 'PLACED': return { at: 4, who: 'Order sent', what: 'The restaurant is accepting it' };
    case 'ACCEPTED': return { at: 4, who: 'Order accepted', what: 'Cooking starts by itself' };
    case 'PREPARING': return { at: 5, who: 'The restaurant is cooking', what: 'Next, the rider collects it' };
    case 'OUT_FOR_DELIVERY': return { at: 6, who: 'The rider is on the way', what: 'Follow the ride on the map' };
    case 'DELIVERED': return paymentOf(order) === 'paid' ? { at: 9, who: 'Delivered and paid', what: 'Enjoy your meal' }
      : { at: 8, who: 'Your food is here', what: `Pay ${inr(order!.total)} by UPI, card or cash`, yours: true };
    case 'CANCELLED': return { at: 4, who: 'Cancelled', what: 'Nothing will be delivered', stopped: true };
    default:
  }
  if (items) return { at: 2, who: 'Your turn', what: 'Add more, or press Review order', yours: true };
  return { at: 0, who: 'Your turn', what: 'Tell Genie what you feel like eating', yours: true };
}

export function Rail({ activity, items, order, onAlerts }: { activity: Activity; items: number; order: Order | null; /** Offered while an order is moving and the browser has not been asked. */ onAlerts: (() => void) | null }) {
  const n = now(activity, items, order);
  return (
    <section className={`rail${n.yours ? ' yours' : ''}${n.stopped ? ' stopped' : ''}`} aria-label="Order progress">
      <div className="rail-now"><strong role="status">{n.who}</strong><span>{n.what}</span></div>
      <ol>
        {STAGES.map(([name, who], i) => (
          <li key={name} className={i < n.at ? 'past' : ''} aria-current={i === n.at ? 'step' : undefined}><strong>{name}</strong><span>{who}</span></li>
        ))}
      </ol>
      {onAlerts && <button className="link" onClick={onAlerts}>Alert me</button>}
    </section>
  );
}
