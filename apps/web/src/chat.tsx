import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from 'react';
import { HIGH_VALUE_THRESHOLD, totalOf } from '@twiggy/contracts';
import type { Cart, ChatEvent, ChatRequest, DisplayedPreview, Order, OrderStatus } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { DishFacts, Items, OrderCard, byName, inr, linesOf, stateOf } from './cart.tsx';
import { GeniePlace, genie, useTip } from './genie.tsx';
import { guidance, type Activity } from './guide.tsx';
import { Photo } from './photo.tsx';
import { allergenLabel } from './profile.tsx';
import { canListen, canSpeak, type useVoice } from './voice.ts';

interface TurnView { turn_id: string; text: string; events: ChatEvent[]; failed?: { message: string; request: ChatRequest } }
const TOOL_LABEL: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Updating the cart', view_cart: 'Checking the cart',
  preview_order: 'Preparing a preview', place_order: 'Placing the order', track_order: 'Checking the order', cancel_order: 'Cancelling the order',
};
/** Short label, full request, picture. */
const CRAVINGS: [string, string, string][] = [
  ['Spicy, under ₹300', 'Something spicy under ₹300 that arrives in 30 minutes', 'Kadai Paneer'],
  ['Mild South Indian', 'Something mild from a South Indian place', 'Idli Sambar'],
  ['Kuch teekha veg', '₹300 ke andar kuch teekha veg, moongfali nahi', 'Pav Bhaji'],
  ['A crisp dosa', 'mysore masala dosa', 'Masala Dosa'],
];
/** What just happened, for the guide. Based on the events themselves. */
function outcome(events: ChatEvent[], auto: boolean): Activity {
  const has = (type: ChatEvent['type']) => events.some((e) => e.type === type);
  const preview = events.findLast((e) => e.type === 'preview');
  if (has('error')) return { phase: 'problem' };
  if (preview) return { phase: preview.preview.stage === 2 ? 'approve_again' : auto && preview.preview.auto_seconds ? 'auto' : 'approve' };
  if (has('order')) return { phase: 'tracking' };
  return { phase: has('options') ? 'choose' : 'answer' };
}
const CHIPS: Partial<Record<Activity['phase'], string[]>> = {
  tracking: ['Where is my order?'],
};

const ROOMY = window.matchMedia('(min-width: 1180px)');
const onRoomy = (l: () => void) => { ROOMY.addEventListener('change', l); return () => ROOMY.removeEventListener('change', l); };

/** Genie's own voice, off until the customer turns it on. */
function Sound({ voice }: { voice: ReturnType<typeof useVoice> }) {
  if (!canSpeak) return null;
  return (
    <button type="button" className="sound" aria-pressed={voice.aloud} aria-label="Genie's voice" onClick={voice.toggleAloud}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z" />{voice.aloud ? <path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11" /> : <path d="m16 9.500 5 5m0-5-5 5" />}</svg>
      {voice.aloud ? 'Voice on' : 'Voice off'}
    </button>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** The Auto-order countdown. It waits while the customer is typing, talking or looking at something else. */
function Countdown({ seconds, hold, onDone }: { seconds: number; hold: boolean; onDone: () => void }) {
  const [left, setLeft] = useState(seconds);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    if (hold) return;
    if (left <= 0) { done.current(); return; }
    // A dialog on top hides the Stop button, so time stands still under it.
    const t = setTimeout(() => setLeft((n) => (document.querySelector('dialog[open]') ? n : n - 0.25)), 250);
    return () => clearTimeout(t);
  }, [left, hold]);
  return (
    <div className="countdown">
      <strong>{hold ? 'Waiting for you' : `Placing in ${Math.max(1, Math.ceil(left))} sec`}</strong>
      <span className="meter"><i style={{ transform: `scaleX(${Math.max(0, left / seconds)})` }} /></span>
    </div>
  );
}

function PreviewCard({ preview, current, auto, hold, cart, busy, onAnswer, onRefresh, onStale, onMenu }: {
  preview: DisplayedPreview; current: boolean; /** Auto-order is on and this bill arrived just now. */ auto: boolean; hold: boolean; cart: Cart | null; busy: boolean;
  onAnswer: (type: 'confirm' | 'decline' | 'auto') => void; onRefresh: () => void; onStale: () => void; onMenu: () => void;
}) {
  const now = useNow(current);
  const left = Math.max(0, Math.ceil((Date.parse(preview.expires_at) - now) / 1000));
  const changed = cart !== null && stateOf(cart) !== stateOf(preview.cart);
  const usable = current && left > 0 && !changed;
  const carts = byName(preview.cart);
  const total = totalOf(preview.cart);
  const counting = usable && auto && preview.auto_seconds !== undefined;
  const declared = [...new Set(linesOf(preview.cart).flatMap((i) => i.allergens))];
  const stale = current && !usable;
  useEffect(() => { if (stale) onStale(); }, [stale, onStale]);
  return (
    <section className={`bill preview ${usable ? '' : 'spent'}`} aria-label="Order preview">
      <h3>{preview.stage === 2 ? 'Second confirmation' : carts.length > 1 ? `Your ${carts.length} orders` : 'Your order'}</h3>
      {carts.map((c) => (
        <section key={c.restaurant_id} className="from" aria-label={c.restaurant_name!}>
          <div className="line"><p className="hint">{c.restaurant_name}, about {c.eta_minutes} min</p>{carts.length > 1 && <span className="hint">{inr(c.total)}</span>}</div>
          <Items items={c.items} />
        </section>
      ))}
      {usable && preview.requires_extra_confirmation && (
        <p className="notice">{preview.stage === 2 ? `Nothing is ordered yet. ${inr(total)} is above ₹2,000, so please confirm once more.` : 'Orders above ₹2,000 need two confirmations.'}</p>
      )}
      <div className="decide">
        <div className="line grand"><strong>Total</strong><strong>{inr(total)}</strong></div>
        {/* Beside the button, so a long bill cannot scroll it out of sight. */}
        <p className="hint" data-testid="declared">{declared.length ? `Declares ${declared.map(allergenLabel).join(', ')}.` : 'No declared allergens.'} Cross-contact is possible.</p>
        {counting && !busy && <Countdown seconds={preview.auto_seconds!} hold={hold} onDone={() => onAnswer('auto')} />}
        {counting && (
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => onAnswer('decline')}>Stop</button>
            <button className="quiet" disabled={busy} onClick={() => onAnswer('confirm')}>Order now</button>
            <button className="link" disabled={busy} onClick={onMenu}>Add more dishes</button>
          </div>
        )}
        {usable && !counting && (
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => onAnswer('confirm')}>{preview.stage === 2 ? `Yes, place order for ${inr(total)}` : carts.length > 1 ? `Confirm ${carts.length} orders` : 'Confirm order'}</button>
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

export function Chat({ cart, onCart, busy, setBusy, checkoutRef, activity, onActivity, onOrder, onTrack, hidden, draft, setDraft, voice, trace, onMenu, auto, onAuto, order, home }: {
  cart: Cart | null; onCart: (c: Cart) => void; busy: boolean; setBusy: (b: boolean) => void; checkoutRef: RefObject<() => void>;
  activity: Activity; onActivity: (a: Activity) => void; onOrder: (o: Order) => void; onTrack: (id: string) => void; hidden: boolean; draft: string; setDraft: (s: string) => void; voice: ReturnType<typeof useVoice>;
  /** Show the tool calls behind each reply. */ trace: boolean; onMenu: () => void;
  auto: boolean; onAuto: (on: boolean) => Promise<void>; /** Status of the order on the map. */ order: OrderStatus | null; /** Shown under the message box until a conversation starts. */ home: ReactNode;
}) {
  const [turns, setTurns] = useState<TurnView[]>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  /** The bill that arrived in this visit. One restored after a reload never counts down by itself. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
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

  const { tip, tap, clear } = useTip();
  const onStale = useCallback(() => onActivity({ phase: 'stale' }), [onActivity]);
  const run = async (request: ChatRequest, text: string) => {
    voice.hush();
    clear();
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
        if (event.type === 'preview') { setPreview(event.preview.display_id); setFresh(event.preview.display_id); onCart(event.preview.cart); }
        if (event.type === 'text' || event.type === 'error') setStatus(event.type === 'text' ? event.text : event.message);
      });
      onActivity(outcome(seen, auto));
      const reply = seen.flatMap((e) => (e.type === 'text' ? [e.text] : e.type === 'error' ? [e.message] : [])).join(' ');
      if (voice.aloud) voice.speak(reply);
      else genie.say(reply.slice(0, 110));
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
  const flip = () => {
    setSwitching(true);
    onAuto(!auto).then(() => { if (activity.phase === 'auto' || (activity.phase === 'approve' && preview === fresh)) onActivity({ phase: 'approve' }); setFresh(null); }).catch(() => setStatus('Could not change Auto-order. Try again.')).finally(() => setSwitching(false));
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

  const atHome = turns.length === 0 && !order;
  const roomy = useSyncExternalStore(onRoomy, () => ROOMY.matches);
  const beside = !atHome && !order && roomy;
  /** Away from the banner, Genie follows in the corner. */
  const banner = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!atHome || !banner.current) return;
    const o = new IntersectionObserver((e) => setAway(!e.at(-1)!.isIntersecting), { threshold: 0.15 });
    o.observe(banner.current);
    return () => { o.disconnect(); setAway(false); };
  }, [atHome]);
  const greeting = <h2>What would you like to eat?</h2>;
  const wishes = <ul className="wishes">{CRAVINGS.map(([label, wish, dish]) => <li key={label}><button disabled={busy} onClick={() => say(wish)}><Photo name={dish} />{label}</button></li>)}</ul>;
  return (
    <section className={`chat${atHome ? ' home' : beside ? ' beside' : ''}`} aria-label="Chat with Genie" inert={hidden}>
      {atHome ? (
        <>
          <GeniePlace shot="table" />
          <div className="hero" ref={banner}>{greeting}</div>
          <div className="host"><button type="button" className="tap" aria-label="Wave to Genie" onClick={tap} />{tip && <p className="bubble">{tip}</p>}<Sound voice={voice} /></div>
          {away && <button type="button" className="corner" aria-label="Talk to Genie" onClick={() => { window.scrollTo({ top: 0 }); document.getElementById('message')?.focus(); }}><GeniePlace shot="bust" /></button>}
        </>
      ) : (
        <section className="guide" aria-label="Genie guide">
          <div className="host"><GeniePlace key={beside ? 'tall' : 'bust'} shot={beside ? 'tall' : 'bust'} /><button type="button" className="tap" aria-label="Wave to Genie" onClick={tap} /></div>
          <p>{tip || (voice.listening ? 'Listening. Check the text, then press Send.' : guidance(activity, cart, order))}</p>
          <Sound voice={voice} />
          <button type="button" className="link" disabled={busy} onClick={() => { voice.hush(); started.current = true; setTurns([]); setConversation(null); setPreview(null); onActivity({ phase: 'start' }); }}>New chat</button>
        </section>
      )}
      <div className="messages" hidden={atHome}>
        {turns.length === 0 && !atHome && <div className="welcome">{greeting}{wishes}</div>}
        {turns.map((t) => (
          <article key={t.turn_id}>
            <p className="mine">{t.text === '[confirm]' ? 'Confirmed the order' : t.text === '[decline]' ? 'Not now' : t.text === '[auto]' ? 'Auto-order' : t.text}</p>
            <div className="genie">
              {t.events.map((e, i) => {
                if (e.type === 'text') return <p key={i} className="said">{e.text}</p>;
                if (e.type === 'error') return <p key={i} className="error">{e.message}</p>;
                if (e.type === 'options') {
                  const latest = t.turn_id === turns.at(-1)?.turn_id;
                  return (
                    <ul key={i} className="options">
                      {e.dishes.map((d) => (
                        <li key={d.dish_id} className="with-photo">
                          <Photo name={d.name} />
                          <div>
                          <div className="line"><strong>{d.name}</strong><span>{inr(d.price)}, {d.eta_minutes} min</span></div>
                          <DishFacts item={d} />
                          {latest && <button className="quiet" disabled={busy} onClick={() => say(String(e.dishes.indexOf(d) + 1))}>Choose<span className="sr"> {d.name}</span></button>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  );
                }
                if (e.type === 'order') return <OrderCard key={i} initial={e.order} onStatus={onOrder} onTrack={onTrack} />;
                if (e.type === 'preview') {
                  return (
                    <PreviewCard key={i} preview={e.preview} current={e.preview.display_id === preview} auto={auto && e.preview.display_id === fresh} hold={!online || voice.listening || draft.trim() !== ''} cart={cart} busy={busy} onStale={onStale} onMenu={onMenu} onRefresh={() => say('checkout')}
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
        {!busy && CHIPS[activity.phase] && <div className="chips" role="group" aria-label="Suggestions">{CHIPS[activity.phase]!.map((c) => <button key={c} disabled={!online} onClick={() => say(c)}>{c}</button>)}</div>}
        {voice.problem && <p className="notice" role="alert">{voice.problem}</p>}
        <form className="composer" onSubmit={submit}>
          <label className="sr" htmlFor="message">Message to Genie</label>
          <input id="message" value={draft} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => genie.look(e.target)} onBlur={() => genie.look(null)} maxLength={1000} placeholder={voice.listening ? 'Listening…' : 'Spicy paneer under ₹300'} autoComplete="off" />
          {canListen && (
            <button type="button" className="quiet mic" aria-pressed={voice.listening} disabled={busy} onClick={voice.toggleListening} title="Your browser's speech service turns your voice into text">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              <span className="sr">{voice.listening ? 'Stop listening' : 'Speak instead of typing'}</span>
            </button>
          )}
          <button className="primary" disabled={busy || !online || !draft.trim()}>Send</button>
        </form>
        {atHome && wishes}
        <div className="auto">
          <button type="button" role="switch" aria-checked={auto} disabled={switching} onClick={flip}><i />Auto-order</button>
          <p>{auto ? `On. Genie places orders up to ${inr(HIGH_VALUE_THRESHOLD)} for you, and you can stop each one.` : 'Off. Genie asks before every order.'}</p>
        </div>
      </div>
      {atHome && home}
    </section>
  );
}
