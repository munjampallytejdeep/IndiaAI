import { useEffect, useMemo, useState } from 'react';
import type { Cart, Order, OrderStatus } from '@twiggy/contracts';
import type { Mood } from './three/stage.ts';
import { TripPanel, type Tracking } from './tracking.tsx';
import { useWorld } from './world.tsx';

/** Where the customer is. Worked out from real results, never from what a model says. */
export type Phase = 'start' | 'working' | 'answer' | 'choose' | 'approve' | 'approve_again' | 'stale' | 'tracking' | 'problem';
export interface Activity { phase: Phase; doing?: string }

const TOUR = [
  'Tell me what you crave: a dish, a price, a time. Type it, or press the microphone.',
  'I follow the diet and allergies in your profile. What I pick lands here on my counter.',
  'You see the bill first. Nothing is ordered until you confirm.',
];
const STATUS_LINE: Record<OrderStatus, string> = {
  PLACED: 'Your order is in. You can still cancel.',
  ACCEPTED: 'The restaurant said yes!',
  PREPARING: 'Your food is being cooked now.',
  OUT_FOR_DELIVERY: 'Your food is on the scooter!',
  DELIVERED: 'Delivered! Enjoy your meal.',
  CANCELLED: 'That order is cancelled. Something else?',
};
const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Midnight craving?' : h < 12 ? 'Good morning!' : h < 17 ? 'Good afternoon!' : 'Good evening!';
};

function guidance(a: Activity, cart: Cart | null, order: OrderStatus | null): string {
  switch (a.phase) {
    case 'working': return a.doing ? `${a.doing}…` : 'Let me think…';
    case 'choose': return 'No exact match, but these fit. Press Choose on one.';
    case 'approve': return 'Happy with the bill? Press Confirm order, or tell me what to change.';
    case 'approve_again': return 'This is a big order, so I need one more yes. Nothing is ordered yet.';
    case 'stale': return 'That bill is out of date. Get a new preview when you are ready.';
    case 'problem': return 'Something went wrong. Look in the chat, then try again.';
    case 'tracking': if (order) return STATUS_LINE[order]; break;
    case 'answer': if (!cart?.items.length) return 'Over to you. What do you think?'; break;
    case 'start': break;
  }
  return cart?.items.length ? 'Your dishes are on my counter. Shall we look at the bill?' : `${greeting()} Your wish?`;
}
const moodOf = (phase: Phase, order: OrderStatus | null): Mood =>
  (phase === 'working' ? 'thinking' : phase === 'problem' ? 'worried' : phase === 'tracking' && order !== 'CANCELLED' ? 'happy' : phase === 'start' ? 'idle' : 'talking');

/** The genie's side of the page: his words, and the map tools while an order is tracked. */
export function Guide({ activity, cart, tracked, tracking, wide, onWide, onClose, listening }: {
  activity: Activity; cart: Cart | null; listening: boolean;
  tracked: Order | null; tracking: Tracking | null; wide: boolean; onWide: (wide: boolean) => void; onClose: () => void;
}) {
  const { show, onTap, stage, failed, view } = useWorld();
  const order = tracked?.status ?? null;
  const [tour, setTour] = useState(-1);
  useEffect(() => {
    if (!wide) return;
    const leave = (e: KeyboardEvent) => { if (e.key === 'Escape') onWide(false); };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [wide, onWide]);
  // The genie reacts to a new event for a few seconds, then settles.
  const [calmFor, setCalmFor] = useState<Activity | null>(null);
  useEffect(() => {
    if (activity.phase === 'working') return;
    const t = setTimeout(() => setCalmFor(activity), 4500);
    return () => clearTimeout(t);
  }, [activity]);
  const starting = activity.phase === 'start' && !listening;
  const touring = starting && tour >= 0;
  const text = listening ? "I'm listening. Your browser turns speech into text. Check it, then press Send." : touring ? TOUR[tour]! : guidance(activity, cart, order);
  const mood: Mood = listening ? 'listening' : touring ? 'talking' : calmFor === activity ? 'idle' : moodOf(activity.phase, order);
  const items = cart?.items;
  const dishes = useMemo(() => (items ?? []).map((i) => ({ id: i.dish_id, name: i.name })), [items]);
  const trip = tracking?.trip ?? null;
  useEffect(() => { show({ place: 'kitchen', mood, dishes, trip }); }, [show, mood, dishes, trip]);
  useEffect(() => { onTap(starting ? () => setTour(0) : null); return () => onTap(null); }, [onTap, starting]);

  return (
    <section className={`stage${tracked ? ' tracking' : ''}${wide ? ' wide' : ''}`} aria-label="Genie guide">
      <div className="hole" data-stage="">
        {trip && (
          <div className="map-tools" role="group" aria-label="Map controls">
            {!failed && (
              <span className="views">
                <button aria-pressed={view === 'route'} onClick={() => stage?.look('route')}>Whole route</button>
                <button aria-pressed={view === 'rider'} onClick={() => stage?.look('rider')}>Follow rider</button>
                <button className="square" aria-label="Zoom in" onClick={() => stage?.zoom(0.8)}>+</button>
                <button className="square" aria-label="Zoom out" onClick={() => stage?.zoom(1.25)}>−</button>
              </span>
            )}
            <button onClick={() => onWide(!wide)}>{wide ? 'Smaller map' : 'Full screen'}</button>
            <button onClick={onClose}>Close map</button>
          </div>
        )}
        <div className="bubble" key={text}>
          <p>{text}</p>
          {starting && !tracked && !cart?.items.length && (
            <button className="link" onClick={() => setTour(tour >= TOUR.length - 1 ? -1 : tour + 1)}>{tour < 0 ? 'How it works' : tour < TOUR.length - 1 ? 'Next' : 'Got it'}</button>
          )}
        </div>
      </div>
      {tracked && <TripPanel order={tracked} tracking={tracking} />}
    </section>
  );
}
