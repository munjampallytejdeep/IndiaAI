import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Cart, Order, OrderStatus } from '@twiggy/contracts';
import type { Mood, Stage, Trip, View } from './three/stage.ts';
import { TripPanel, type Tracking } from './tracking.tsx';

/** Where the customer is. Worked out from real results, never from what a model says. */
export type Phase = 'start' | 'working' | 'answer' | 'choose' | 'approve' | 'approve_again' | 'stale' | 'tracking' | 'problem';
export interface Activity { phase: Phase; doing?: string }

const TOUR = [
  "Namaste! I'm Genie. I find food that suits you and order it only when you say so. Want a quick look around?",
  'Tell me what you feel like in your own words: a dish, a price, a time. You can type, or press the microphone and speak.',
  'I always respect the diet and allergies in your profile. Dishes I add appear here on my counter and in your cart.',
  'Before ordering I show you the full bill. Nothing is ordered until you press Confirm or reply yes. Then I follow the delivery for you.',
];
const STATUS_LINE: Record<OrderStatus, string> = {
  PLACED: 'Your order is in. The restaurant should accept it in a moment. You can still cancel.',
  ACCEPTED: 'The restaurant said yes! You can cancel until they start cooking.',
  PREPARING: 'Your food is being cooked now.',
  OUT_FOR_DELIVERY: 'Your food is on the scooter and on its way.',
  DELIVERED: 'Delivered! Enjoy your meal. Tell me when you are hungry again.',
  CANCELLED: 'That order is cancelled. Would you like something else?',
};
const STEPS = ['Ask', 'Check', 'Confirm', 'Track'];
const stepOf = (phase: Phase, order: OrderStatus | null) =>
  (phase === 'choose' || phase === 'stale' ? 1 : phase === 'approve' || phase === 'approve_again' ? 2 : order && phase === 'tracking' ? 3 : 0);

function guidance(a: Activity, cart: Cart | null, order: OrderStatus | null): string {
  switch (a.phase) {
    case 'working': return a.doing ? `${a.doing}…` : 'Let me think…';
    case 'choose': return "I couldn't match that exactly, so I found some that fit. Press Choose on the one you like.";
    case 'approve': return 'Check the dish and the total, then press Confirm order. Or tell me what to change.';
    case 'approve_again': return 'This is a large order, so I need one more yes. Nothing is ordered yet.';
    case 'stale': return 'That bill is out of date, so it cannot be used. Get a new preview when you are ready.';
    case 'problem': return 'Something went wrong. Look in the chat to see what happened, then try again.';
    case 'tracking': if (order) return STATUS_LINE[order]; break;
    case 'answer': if (!cart?.items.length) return 'Answer me in the chat, or press one of the suggestions.'; break;
    case 'start': break;
  }
  if (cart?.items.length) return 'Your dishes are on my counter. Press Preview order when you are ready, or ask me to change something.';
  return 'Tell me what you feel like eating. Not sure? Press one of the examples in the chat.';
}
const moodOf = (phase: Phase, order: OrderStatus | null): Mood =>
  (phase === 'working' ? 'thinking' : phase === 'problem' ? 'worried' : phase === 'tracking' && order !== 'CANCELLED' ? 'happy' : phase === 'start' ? 'idle' : 'talking');

/** The 3D canvas. If WebGL is missing the page simply shows the words without it. */
function Scene({ mood, cart, trip, onTap, mapControls }: { mood: Mood; cart: Cart | null; trip: Trip | null; onTap: () => void; mapControls?: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>('route');
  useEffect(() => {
    let live: Stage | null = null;
    let gone = false;
    import('./three/stage.ts').then(({ createStage }) => {
      if (gone || !host.current) return;
      live = createStage(host.current, setView);
      live.wave();
      setStage(live);
    }).catch(() => setFailed(true));
    return () => { gone = true; live?.dispose(); setStage(null); };
  }, []);
  const dishes = cart?.items;
  useEffect(() => { stage?.update({ mood, trip, dishes: (dishes ?? []).map((i) => ({ id: i.dish_id, name: i.name })) }); }, [stage, mood, trip, dishes]);
  return (
    <div className={`scene${failed ? ' flat' : ''}${trip ? ' map' : ''}`}>
      <div ref={host} className="canvas" aria-hidden="true" onClick={() => { if (!trip) { stage?.wave(); onTap(); } }} />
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
          {mapControls}
        </div>
      )}
    </div>
  );
}
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

export function Guide({ activity, cart, tracked, tracking, wide, onWide, onClose, listening, controls }: {
  activity: Activity; cart: Cart | null; listening: boolean; controls: ReactNode;
  tracked: Order | null; tracking: Tracking | null; wide: boolean; onWide: (wide: boolean) => void; onClose: () => void;
}) {
  const order = tracked?.status ?? null;
  useEffect(() => {
    if (!wide) return;
    const leave = (e: KeyboardEvent) => { if (e.key === 'Escape') onWide(false); };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [wide, onWide]);
  const [tour, setTour] = useState(() => (read('genie-tour') ? -1 : 0));
  // The genie reacts to a new event for a few seconds, then settles.
  const [calmFor, setCalmFor] = useState<Activity | null>(null);
  useEffect(() => {
    if (activity.phase === 'working') return;
    const t = setTimeout(() => setCalmFor(activity), 4500);
    return () => clearTimeout(t);
  }, [activity]);
  const touring = tour >= 0 && activity.phase === 'start' && !listening;
  const endTour = () => { setTour(-1); write('genie-tour', 'seen'); };
  const text = listening ? "I'm listening. Your browser turns your speech into text. Check it, then press Send." : touring ? TOUR[tour]! : guidance(activity, cart, order);
  const mood: Mood = listening ? 'listening' : touring ? 'talking' : calmFor === activity ? 'idle' : moodOf(activity.phase, order);
  const step = stepOf(activity.phase, order);
  return (
    <section className={`stage${activity.phase === 'start' ? '' : ' calm'}${tracked ? ' tracking' : ''}${wide ? ' wide' : ''}`} aria-label="Genie guide">
      <Scene mood={mood} cart={cart} trip={tracking?.trip ?? null} onTap={() => { if (activity.phase === 'start') setTour(0); }} mapControls={
        <>
          <button onClick={() => onWide(!wide)}>{wide ? 'Smaller map' : 'Full screen'}</button>
          <button onClick={onClose}>Close map</button>
        </>
      } />
      <div className="bubble">
        <p>{text}</p>
        {touring ? (
          <div className="row">
            {tour < TOUR.length - 1
              ? <button className="small" onClick={() => setTour(tour + 1)}>{tour === 0 ? 'Show me' : 'Next'}</button>
              : <button className="small" onClick={endTour}>Got it</button>}
            {tour < TOUR.length - 1 && <button className="link" onClick={endTour}>Skip</button>}
          </div>
        ) : activity.phase === 'start' && <button className="link" onClick={() => setTour(0)}>How does this work?</button>}
      </div>
      {tracked ? <TripPanel order={tracked} tracking={tracking} controls={controls} /> : <div className="stage-foot">
        <ol className="journey" aria-label="Ordering steps">
          {STEPS.map((s, i) => <li key={s} className={i < step ? 'past' : ''} aria-current={i === step ? 'step' : undefined}>{s}</li>)}
        </ol>
        {controls}
      </div>}
    </section>
  );
}

/** Login page version: same character, no state to explain. */
export function Greeter({ text }: { text: string }) {
  return (
    <section className="stage" aria-label="Genie">
      <Scene mood="talking" cart={null} trip={null} onTap={() => {}} />
      <div className="bubble"><p>{text}</p></div>
    </section>
  );
}
