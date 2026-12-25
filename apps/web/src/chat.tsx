import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { Cart, ChatEvent, ChatRequest, DisplayedPreview, Order } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { DishFacts, Items, OrderCard, inr } from './cart.tsx';
import type { Activity } from './guide.tsx';
import { allergenLabel } from './profile.tsx';
import { canListen, type useVoice } from './voice.ts';

interface TurnView { turn_id: string; text: string; events: ChatEvent[]; failed?: { message: string; request: ChatRequest } }
const TOOL_LABEL: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Updating the cart', view_cart: 'Checking the cart',
  preview_order: 'Preparing a preview', place_order: 'Placing the order', track_order: 'Checking the order', cancel_order: 'Cancelling the order',
};
/** Short label, full request. */
const CRAVINGS: [string, string][] = [
  ['Spicy, under ₹300', 'Something spicy under ₹300 that arrives in 30 minutes'],
  ['Mild South Indian', 'Something mild from a South Indian place'],
  ['Kuch teekha veg', '₹300 ke andar kuch teekha veg, moongfali nahi'],
  ['A crisp dosa', 'mysore masala dosa'],
];
/** What just happened, for the guide. Based on the events themselves. */
function outcome(events: ChatEvent[]): Activity {
  const has = (type: ChatEvent['type']) => events.some((e) => e.type === type);
  const preview = events.findLast((e) => e.type === 'preview');
  if (has('error')) return { phase: 'problem' };
  if (preview) return { phase: preview.preview.stage === 2 ? 'approve_again' : 'approve' };
  if (has('order')) return { phase: 'tracking' };
  return { phase: has('options') ? 'choose' : 'answer' };
}
const CHIPS: Partial<Record<Activity['phase'], string[]>> = {
  tracking: ['Where is my order?'],
};

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function PreviewCard({ preview, current, cart, busy, onAnswer, onRefresh, onStale, onMenu }: {
  preview: DisplayedPreview; current: boolean; cart: Cart | null; busy: boolean;
  onAnswer: (type: 'confirm' | 'decline') => void; onRefresh: () => void; onStale: () => void; onMenu: () => void;
}) {
  const now = useNow(current);
  const left = Math.max(0, Math.ceil((Date.parse(preview.expires_at) - now) / 1000));
  const changed = cart !== null && cart.version !== preview.cart.version;
  const usable = current && left > 0 && !changed;
  const { cart: c } = preview;
  const declared = [...new Set(c.items.flatMap((i) => i.allergens))];
  const stale = current && !usable;
  useEffect(() => { if (stale) onStale(); }, [stale, onStale]);
  return (
    <section className={`bill preview ${usable ? '' : 'spent'}`} aria-label="Order preview">
      <h3>{preview.stage === 2 ? 'Second confirmation' : 'Your order'}</h3>
      <p className="hint">{c.restaurant_name}, about {c.eta_minutes} min</p>
      <Items items={c.items} />
      {usable && preview.requires_extra_confirmation && (
        <p className="notice">{preview.stage === 2 ? `Nothing is ordered yet. ${inr(c.total)} is above ₹2,000, so please confirm once more.` : 'Orders above ₹2,000 need two confirmations.'}</p>
      )}
      <div className="decide">
        <div className="line grand"><strong>Total</strong><strong>{inr(c.total)}</strong></div>
        {/* Beside the button, so a long bill cannot scroll it out of sight. */}
        <p className="hint" data-testid="declared">{declared.length ? `Declares ${declared.map(allergenLabel).join(', ')}.` : 'No declared allergens.'} Cross-contact is possible.</p>
        {usable && (
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => onAnswer('confirm')}>{preview.stage === 2 ? `Yes, place order for ${inr(c.total)}` : 'Confirm order'}</button>
            <button className="quiet" disabled={busy} onClick={() => onAnswer('decline')}>Not now</button>
            {preview.stage === 1 && <button className="link" disabled={busy} onClick={onMenu}>Add more dishes</button>}
          </div>
        )}
      </div>
      {usable && left <= 60 && <p className="hint">This bill expires in {left} sec.</p>}
      {current && !usable && (
        <>
          <p className="notice">{changed ? 'Your cart changed after this preview.' : 'This preview expired.'} Nothing was ordered.</p>
          <button className="quiet" disabled={busy} onClick={onRefresh}>Get a new preview</button>
        </>
      )}
    </section>
  );
}

function Trace({ events }: { events: ChatEvent[] }) {
  const ends = events.filter((e) => e.type === 'tool_end');
  const running = events.filter((e) => e.type === 'tool_start').find((s) => !ends.some((e) => e.call === s.call));
  if (!ends.length && !running) return null;
  return (
    <details className="trace">
      <summary>{running ? `${TOOL_LABEL[running.tool]}…` : 'How I did this'}</summary>
      <ol>{ends.map((e) => <li key={e.call} className={e.ok ? '' : 'failed'}><code>{e.tool}</code> {e.summary} <span className="hint">{e.ms} ms</span></li>)}</ol>
    </details>
  );
}

export function Chat({ cart, onCart, busy, setBusy, checkoutRef, activity, onActivity, onOrder, onTrack, hidden, draft, setDraft, voice, trace, onMenu }: {
  cart: Cart | null; onCart: (c: Cart) => void; busy: boolean; setBusy: (b: boolean) => void; checkoutRef: RefObject<() => void>;
  activity: Activity; onActivity: (a: Activity) => void; onOrder: (o: Order) => void; onTrack: (id: string) => void; hidden: boolean; draft: string; setDraft: (s: string) => void; voice: ReturnType<typeof useVoice>;
  /** Show the tool calls behind each reply. */ trace: boolean; onMenu: () => void;
}) {
  const [turns, setTurns] = useState<TurnView[]>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const end = useRef<HTMLDivElement>(null);
  /** Set once the user acts, so slow-loading history cannot replace a live conversation. */
  const started = useRef(false);

  useEffect(() => {
    api.history().then((h) => {
      if (started.current) return;
      setConversation(h.conversation_id);
      setTurns(h.turns);
      setPreview(h.preview?.display_id ?? null);
      if (h.preview) onActivity({ phase: h.preview.stage === 2 ? 'approve_again' : 'approve' });
      else if (h.turns.some((t) => t.events.some((e) => e.type === 'order'))) onActivity({ phase: 'tracking' });
    }).catch(() => setStatus('Could not load earlier messages.'));
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, [onActivity]);
  useEffect(() => {
    if (!turns.length || !end.current) return;
    const box = end.current.parentElement!;
    // A bill taller than the chat is shown from its top, so the dish and total are read before the button.
    const bill = box.querySelector('article:last-of-type .preview');
    if (bill && bill.clientHeight > box.clientHeight - 40) bill.scrollIntoView({ block: 'start' });
    else end.current.scrollIntoView({ block: 'end' });
  }, [turns]);

  const onStale = useCallback(() => onActivity({ phase: 'stale' }), [onActivity]);
  const run = async (request: ChatRequest, text: string) => {
    voice.hush();
    const patch = (change: (t: TurnView) => TurnView) => setTurns((all) => all.map((t) => (t.turn_id === request.turn_id ? change(t) : t)));
    started.current = true;
    setBusy(true);
    setPreview(null);
    setStatus('Genie is working');
    onActivity({ phase: 'working' });
    const seen: ChatEvent[] = [];
    setTurns((all) => [...all.filter((t) => t.turn_id !== request.turn_id), { turn_id: request.turn_id, text, events: [] }]);
    try {
      await api.chat(request, (event) => {
        seen.push(event);
        if (event.type === 'tool_start') onActivity({ phase: 'working', doing: TOOL_LABEL[event.tool] });
        patch((t) => ({ ...t, events: [...t.events, event] }));
        if (event.type === 'conversation') setConversation(event.conversation_id);
        if (event.type === 'cart') onCart(event.cart);
        if (event.type === 'preview') { setPreview(event.preview.display_id); onCart(event.preview.cart); }
        if (event.type === 'text' || event.type === 'error') setStatus(event.type === 'text' ? event.text : event.message);
      });
      onActivity(outcome(seen));
      if (voice.aloud) voice.speak(seen.flatMap((e) => (e.type === 'text' ? [e.text] : e.type === 'error' ? [e.message] : [])).join(' '));
    } catch (e) {
      const message = e instanceof ApiError ? e.message : 'Something went wrong.';
      patch((t) => ({ ...t, failed: { message, request } }));
      setStatus(message);
      onActivity({ phase: 'problem' });
    } finally {
      setBusy(false);
      api.cart().then(onCart).catch(() => {});
    }
  };
  const base = () => ({ turn_id: crypto.randomUUID(), ...(conversation ? { conversation_id: conversation } : {}) });
  const say = (message: string) => void run({ ...base(), message }, message);
  useEffect(() => { checkoutRef.current = () => say('checkout'); });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    say(text);
  };
  // The turn ID is reused, so a retry returns the stored reply instead of acting twice.
  const retry = (t: TurnView) => void run(t.failed!.request, t.text);

  return (
    <section className="chat" aria-label="Chat with Genie" inert={hidden}>
      <div className="messages">
        {turns.length === 0 && (
          <div className="welcome">
            <h2>What would you like to eat?</h2>
            <ul>{CRAVINGS.map(([label, wish]) => <li key={label}><button disabled={busy} onClick={() => say(wish)}>{label}</button></li>)}</ul>
          </div>
        )}
        {turns.map((t) => (
          <article key={t.turn_id}>
            <p className="mine">{t.text === '[confirm]' ? 'Confirmed the order' : t.text === '[decline]' ? 'Not now' : t.text}</p>
            <div className="genie">
              {t.events.map((e, i) => {
                if (e.type === 'text') return <p key={i} className="said">{e.text}</p>;
                if (e.type === 'error') return <p key={i} className="error">{e.message}</p>;
                if (e.type === 'options') {
                  const latest = t.turn_id === turns.at(-1)?.turn_id;
                  return (
                    <ul key={i} className="options">
                      {e.dishes.map((d) => (
                        <li key={d.dish_id} className="bill">
                          <div className="line"><strong>{d.name}</strong><span>{inr(d.price)}, {d.eta_minutes} min</span></div>
                          <DishFacts item={d} />
                          {latest && <button className="quiet" disabled={busy} onClick={() => say(String(e.dishes.indexOf(d) + 1))}>Choose<span className="sr"> {d.name}</span></button>}
                        </li>
                      ))}
                    </ul>
                  );
                }
                if (e.type === 'order') return <OrderCard key={i} initial={e.order} onStatus={onOrder} onTrack={onTrack} />;
                if (e.type === 'preview') {
                  return (
                    <PreviewCard key={i} preview={e.preview} current={e.preview.display_id === preview} cart={cart} busy={busy} onStale={onStale} onMenu={onMenu} onRefresh={() => say('checkout')}
                      onAnswer={(type) => void run({ ...base(), action: { type, display_id: e.preview.display_id } }, `[${type}]`)} />
                  );
                }
                return null;
              })}
              {!t.failed && !t.events.some((e) => e.type === 'done') && <p className="dots" aria-hidden="true"><i /><i /><i /></p>}
              {t.failed && <p className="error">{t.failed.message} <button className="link" disabled={busy} onClick={() => retry(t)}>Try again</button></p>}
              {trace && <Trace events={t.events} />}
            </div>
          </article>
        ))}
        <div ref={end} />
      </div>
      <p className="sr" role="status" aria-live="polite">{status}</p>
      {!online && <p className="notice" role="alert">You are offline. Messages will not send until you reconnect.</p>}
      <div className="bottom">
        {turns.length > 0 && (
          <div className="above">
            <div className="chips" role="group" aria-label="Suggestions">
              {!busy && CHIPS[activity.phase]?.map((c) => <button key={c} disabled={!online} onClick={() => say(c)}>{c}</button>)}
            </div>
            <button type="button" className="link" disabled={busy} onClick={() => { voice.hush(); started.current = true; setTurns([]); setConversation(null); setPreview(null); onActivity({ phase: 'start' }); }}>New chat</button>
          </div>
        )}
        {voice.problem && <p className="notice" role="alert">{voice.problem}</p>}
        <form className="composer" onSubmit={submit}>
          <label className="sr" htmlFor="message">Message to Genie</label>
          <input id="message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder={voice.listening ? 'Listening…' : 'I feel like eating…'} autoComplete="off" />
          {canListen && (
            <button type="button" className="quiet mic" aria-pressed={voice.listening} disabled={busy} onClick={voice.toggleListening} title="Your browser's speech service turns your voice into text">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              <span className="sr">{voice.listening ? 'Stop listening' : 'Speak instead of typing'}</span>
            </button>
          )}
          <button className="primary" disabled={busy || !online || !draft.trim()}>Send</button>
        </form>
      </div>
    </section>
  );
}
