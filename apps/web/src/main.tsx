import { Component, StrictMode, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { addressProblem, totalOf, type Cart, type Order, type Profile } from '@twiggy/contracts';
import { ApiError, api, type Meta } from './api.ts';
import { CartPanel, countOf, inr, paymentOf, plural } from './cart.tsx';
import { Chat } from './chat.tsx';
import { AuthPage, DIET_LABEL, ProfileEditor, allergenLabel } from './profile.tsx';
import { genie } from './genie.tsx';
import { STATUS_LINE, Tracker, type Activity } from './guide.tsx';
import type { MenuStart } from './ask.tsx';
import { Rail } from './journey.tsx';
import { Logo } from './logo.tsx';
import { PayDialog } from './pay.tsx';
import { Tour, tourSeen } from './tour.tsx';
import { MenuBrowser } from './menu.tsx';
import { Credits } from './photo.tsx';
import { canSpeak, useVoice } from './voice.ts';
import { isOver, useTracking } from './tracking.tsx';
import '@fontsource-variable/anek-latin/standard.css';
import './theme.css';

function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [failure, setFailure] = useState('');
  const [isNew, setIsNew] = useState(false);
  const load = useCallback(() => {
    setFailure('');
    // Sign-up needs the city list, so keep trying.
    const meta = () => { api.meta().then(setMeta).catch(() => setTimeout(meta, 3000)); };
    meta();
    api.profile().then(setProfile).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setProfile(null);
      else setFailure(e instanceof ApiError ? e.message : 'Something went wrong.');
    });
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
  useEffect(load, [load]);
  if (failure) return <main className="plain"><h1>Twiggy Genie</h1><p className="error" role="alert">{failure}</p><button className="primary" onClick={load}>Try again</button></main>;
  if (profile === undefined) return <main className="plain"><p className="sr">Loading</p></main>;
  if (profile === null) return <AuthPage meta={meta} onReady={(p, n) => { setIsNew(n); setProfile(p); }} />;
  return <Shop welcome={isNew || !tourSeen()} profile={profile} setProfile={setProfile} meta={meta} />;
}

/** An order only ever moves forward here, from not due to due to paid. */
const PAY_STEPS = ['not_due', 'due', 'paid'];
const payStep = (o: Order) => PAY_STEPS.indexOf(paymentOf(o) ?? '');

/** Alerts are optional and never asked for before the customer presses the button. */
const mayAlert = () => ('Notification' in window ? Notification.permission : 'denied');

function Shop({ welcome, profile, setProfile, meta }: { /** Start with Genie showing the page. */ welcome: boolean; profile: Profile; setProfile: (p: Profile | null) => void; meta: Meta | null }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity>({ phase: 'start' });
  const [orders, setOrders] = useState<Record<string, Order>>({});
  // An order ID the customer opened, 'closed', or null to follow the conversation.
  const [map, setMap] = useState<string | null>(null);
  const [wide, setWide] = useState(false);
  const [draft, setDraft] = useState('');
  const voice = useVoice(setDraft);
  const [tour, setTour] = useState(welcome);
  const [alerts, setAlerts] = useState(mayAlert);
  /** Counts openings, so the menu starts fresh each time. */
  const [menu, setMenu] = useState<{ n: number; start: MenuStart }>({ n: 0, start: null });
  const onOrder = useCallback((next: Order) => setOrders((all) => {
    const old = all[next.order_id];
    return old && (old.updated_at > next.updated_at || (old.status === next.status && payStep(old) >= payStep(next))) ? all : { ...all, [next.order_id]: next };
  }), []);
  const onActivity = useCallback((a: Activity) => { setActivity(a); if (a.phase !== 'working') setMap(null); }, []);
  const count = countOf(cart);
  const byAge = Object.values(orders).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.order_id.localeCompare(b.order_id));
  const underWay = byAge.filter((o) => !isOver(o.status));
  /** The order whose bill was opened by hand, or has just been paid. */
  const [paying, setPaying] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  // Food that has arrived is paid for straight away, unless the customer is writing or chose to pay later.
  const toPay = paying ? orders[paying] ?? null : draft ? null : byAge.find((o) => paymentOf(o) === 'due' && !later.includes(o.order_id)) ?? null;
  // Several orders placed together: follow one that is still moving.
  const newest = underWay.at(-1) ?? byAge.at(-1) ?? null;
  const following = newest && (activity.phase === 'tracking' || (!count && !isOver(newest.status))) ? newest : null;
  const tracked = map === 'closed' ? null : map ? orders[map] ?? null : following;
  const tracking = useTracking(tracked, onOrder);
  const full = wide && tracked !== null;
  // Accounts saved before addresses were checked can still hold one from another city.
  const misplaced = addressProblem(profile.address, profile.city);
  const checkout = useRef(() => {});
  const cartDialog = useRef<HTMLDialogElement>(null);
  const profileDialog = useRef<HTMLDialogElement>(null);
  const menuDialog = useRef<HTMLDialogElement>(null);
  const creditsDialog = useRef<HTMLDialogElement>(null);
  const openMenu = useCallback((start: MenuStart = null) => { cartDialog.current?.close(); setMenu((m) => ({ n: m.n + 1, start })); menuDialog.current?.showModal(); }, []);
  const browse = useCallback(() => openMenu(), [openMenu]);
  // The login page may have been scrolled.
  useEffect(() => { window.scrollTo(0, 0); }, []);
  useEffect(() => { api.cart().then(setCart).catch(() => {}); }, [profile.version]);
  // Late responses must not overwrite a newer cart.
  const onCart = useCallback((next: Cart) => setCart((old) => (old && old.version > next.version ? old : next)), []);
  const reviewing = activity.phase === 'approve' || activity.phase === 'approve_again';
  // Genie acts out what really happened: a result, a change in the cart, or news of the order.
  const status = tracked?.status ?? null;
  useEffect(() => {
    const { phase } = activity;
    genie.mood(phase === 'working' ? 'thinking' : phase === 'problem' || status === 'CANCELLED' ? 'sorry' : status ? 'glad' : 'warm');
    if (phase === 'working') genie.move('think');
    else if (phase === 'choose' || phase === 'approve' || phase === 'approve_again') genie.move('present');
    else if (status === 'PLACED' || status === 'DELIVERED') genie.move('clap');
    else if (status === 'OUT_FOR_DELIVERY') genie.move('wave');
    else genie.move('idle');
  }, [activity, status]);
  // Genie announces every step of every order that happens while the page is open.
  const known = useRef<Record<string, Order['status']>>({});
  const speaker = useRef(voice);
  useEffect(() => { speaker.current = voice; });
  useEffect(() => {
    for (const o of Object.values(orders)) {
      const old = known.current[o.order_id];
      known.current[o.order_id] = o.status;
      if (!old || old === o.status) continue;
      const line = `${o.restaurant_name}: ${STATUS_LINE[o.status]}`;
      if (speaker.current.aloud) speaker.current.speak(line); else genie.say(line);
      if (document.hidden && mayAlert() === 'granted') { try { new Notification('Twiggy Genie', { body: line, tag: o.order_id, icon: '/icon.svg' }); } catch { /* some phones allow alerts only from installed apps */ } }
    }
  }, [orders]);
  useEffect(() => { document.title = status ? `${STATUS_LINE[status].split('.')[0]} | Twiggy Genie` : 'Twiggy Genie'; }, [status]);
  const before = useRef<number | null>(null);
  useEffect(() => {
    if (cart && before.current !== null && count > before.current && !busy) genie.react('glad', 'nod');
    if (cart) before.current = count;
  }, [cart, count, busy]);
  const review = () => { cartDialog.current?.close(); menuDialog.current?.close(); checkout.current(); };
  const panel = <CartPanel cart={cart} busy={busy} reviewing={reviewing} onChange={onCart} onCheckout={review} onMenu={(place) => openMenu(place ?? null)} />;

  return (
    <div className={`shop${full ? ' full' : ''}${misplaced && !full ? ' misplaced' : ''}`}>
      <header inert={full}>
        <h1 className="brand"><Logo size={38} /></h1>
        <div className="prefs" role="group" aria-label="Your preferences">
          <div><span>{profile.city}</span><span>{DIET_LABEL[profile.diet]}</span>
          {profile.allergens.length > 0 && <span>{`No ${profile.allergens.map(allergenLabel).join(', ')}`}</span>}
          <span>Up to {inr(profile.budget)}</span></div>
          <button onClick={() => profileDialog.current?.showModal()}>Change</button>
        </div>
        <nav aria-label="Account">
          {meta?.model.provider === 'scripted' && <span className="tag">Scripted demo</span>}
          {meta && !meta.model.ready && <span className="tag">Chat model not configured</span>}
          <button className="link" onClick={() => setTour(true)}>Tour</button>
          <button className="link" onClick={() => void api.logout().catch(() => {}).then(() => setProfile(null))}>Log out</button>
        </nav>
      </header>
      {!full && <Rail activity={activity} items={count} order={tracked} onAlerts={tracked && !isOver(tracked.status) && alerts === 'default' ? () => void Notification.requestPermission().then(setAlerts) : null} />}
      {misplaced && !full && <p className="error misplaced-note" role="alert">{misplaced} Nothing can be ordered until this is fixed. <button className="link" onClick={() => profileDialog.current?.showModal()}>Fix address</button></p>}
      <main className={`columns${tracked ? ' tracking' : ''}`}>
        {tracked && <Tracker order={tracked} others={byAge.filter((o) => o === tracked || !isOver(o.status))} onPick={setMap} onPay={setPaying} tracking={tracking} meta={meta} wide={full} onWide={setWide} onClose={() => { setWide(false); setMap('closed'); }} />}
        <Chat cart={cart} onCart={onCart} busy={busy} setBusy={setBusy} checkoutRef={checkout} activity={activity} onActivity={onActivity} onMenu={browse}
          orders={orders} onOrder={onOrder} onPay={setPaying} onTrack={setMap} hidden={full} draft={draft} setDraft={setDraft} voice={voice} order={tracked?.status ?? null}
          city={profile.city} address={profile.address} budget={profile.budget} onCredits={() => creditsDialog.current?.showModal()} />
        {(!tracked || count > 0) && <aside aria-label="Cart" inert={full}><h2>Your cart</h2>{panel}</aside>}
      </main>
      <div className="bar" inert={full}>
        <button className="quiet" onClick={browse}>Menu</button>
        <button className="primary" hidden={!count} onClick={() => cartDialog.current?.showModal()}>Cart, {plural(count, 'item')}, {inr(cart ? totalOf(cart) : 0)}</button>
      </div>
      <dialog ref={menuDialog} className="menu" aria-labelledby="menu-title">
        {menu.n > 0 && <MenuBrowser key={menu.n} start={menu.start} cart={cart} onCart={onCart} onClose={() => menuDialog.current?.close()} onReview={review} />}
      </dialog>
      <dialog ref={cartDialog} className="drawer" aria-labelledby="drawer-title">
        <div className="line"><h2 id="drawer-title">Your cart</h2><button className="quiet" onClick={() => cartDialog.current?.close()}>Close</button></div>
        {panel}
      </dialog>
      <dialog ref={creditsDialog} aria-labelledby="credits-title">
        <div className="line"><h2 id="credits-title">Photo and map credits</h2><button className="quiet" onClick={() => creditsDialog.current?.close()}>Close</button></div>
        <Credits />
      </dialog>
      <dialog ref={profileDialog} aria-labelledby="profile-title">
        <h2 id="profile-title">Your preferences</h2>
        <ProfileEditor key={profile.version} profile={profile} meta={meta} onClose={() => profileDialog.current?.close()} onSaved={(p) => { setProfile(p); profileDialog.current?.close(); }} />
        <fieldset className="switches" hidden={!canSpeak}>
          <legend>Voice</legend>
          {canSpeak && <label><input type="checkbox" checked={voice.aloud} onChange={voice.toggleAloud} />Read replies aloud</label>}
        </fieldset>
      </dialog>
      <PayDialog order={toPay} onPaid={(o) => { setPaying(o.order_id); onOrder(o); }} onClose={() => { if (toPay) setLater((all) => [...all, toPay.order_id]); setPaying(null); }} />
      {tour && <Tour voice={voice} onClose={() => setTour(false)} />}
    </div>
  );
}

/** Without this an unexpected error would leave an empty page. */
class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  override render() {
    if (!this.state.broken) return this.props.children;
    return <main className="plain"><h1>Twiggy Genie</h1><p className="error" role="alert">This page could not be shown. Your orders are safe.</p><button className="primary" onClick={() => window.location.reload()}>Try again</button></main>;
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><Safety><App /></Safety></StrictMode>);