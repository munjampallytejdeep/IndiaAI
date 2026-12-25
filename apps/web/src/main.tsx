import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Cart, Order, Profile } from '@twiggy/contracts';
import { ApiError, api, type Meta } from './api.ts';
import { CartPanel, inr } from './cart.tsx';
import { Chat } from './chat.tsx';
import { AuthPage, DIET_LABEL, ProfileEditor, allergenLabel } from './profile.tsx';
import { Guide, type Activity } from './guide.tsx';
import { canSpeak, useVoice } from './voice.ts';
import { isOver, useTracking } from './tracking.tsx';
import { WorldProvider } from './world.tsx';
import '@fontsource-variable/anek-latin/index.css';
import '@fontsource/shrikhand/400.css';
import './theme.css';

function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [failure, setFailure] = useState('');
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
  if (profile === null) return <AuthPage meta={meta} onReady={setProfile} />;
  return <Shop profile={profile} setProfile={setProfile} meta={meta} />;
}

function Shop({ profile, setProfile, meta }: { profile: Profile; setProfile: (p: Profile | null) => void; meta: Meta | null }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity>({ phase: 'start' });
  const [orders, setOrders] = useState<Record<string, Order>>({});
  // An order ID the customer opened, 'closed', or null to follow the conversation.
  const [map, setMap] = useState<string | null>(null);
  const [wide, setWide] = useState(false);
  const [draft, setDraft] = useState('');
  const voice = useVoice(setDraft);
  const onOrder = useCallback((next: Order) => setOrders((all) => {
    const old = all[next.order_id];
    return old && (old.updated_at > next.updated_at || old.status === next.status) ? all : { ...all, [next.order_id]: next };
  }), []);
  const onActivity = useCallback((a: Activity) => { setActivity(a); if (a.phase !== 'working') setMap(null); }, []);
  const newest = Object.values(orders).reduce<Order | null>((a, b) => (a && a.created_at > b.created_at ? a : b), null);
  const following = newest && (activity.phase === 'tracking' || (!cart?.items.length && !isOver(newest.status))) ? newest : null;
  const tracked = map === 'closed' ? null : map ? orders[map] ?? null : following;
  const tracking = useTracking(tracked, onOrder);
  const full = wide && tracked !== null;
  const checkout = useRef(() => {});
  const cartDialog = useRef<HTMLDialogElement>(null);
  const profileDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { api.cart().then(setCart).catch(() => {}); }, [profile.version]);
  // Late responses must not overwrite a newer cart.
  const onCart = useCallback((next: Cart) => setCart((old) => (old && old.version > next.version ? old : next)), []);
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const panel = <CartPanel cart={cart} busy={busy} onChange={onCart} onCheckout={() => { cartDialog.current?.close(); checkout.current(); }} />;

  return (
    <div className={`shop${full ? ' full' : ''}`}>
      <header inert={full}>
        <h1 className="brand">Twiggy Genie</h1>
        <div className="prefs" role="group" aria-label="Your preferences">
          <span>{profile.city}</span><span>{DIET_LABEL[profile.diet]}</span>
          {profile.allergens.length > 0 && <span>{`No ${profile.allergens.map(allergenLabel).join(', ')}`}</span>}
          <span>Up to {inr(profile.budget)}</span>
          <button onClick={() => profileDialog.current?.showModal()}>Change</button>
        </div>
        <nav aria-label="Account">
          {meta?.model.provider === 'scripted' && <span className="tag">Scripted demo</span>}
          {meta && !meta.model.ready && <span className="tag">Chat model not configured</span>}
          {canSpeak && <button className="link" aria-pressed={voice.aloud} onClick={voice.toggleAloud}>Read aloud</button>}
          <button className="link" onClick={() => void api.logout().catch(() => {}).then(() => setProfile(null))}>Log out</button>
        </nav>
      </header>
      <main className="columns">
        <div className={tracked ? 'left tracking' : activity.phase.startsWith('approve') ? 'left approving' : 'left'}>
          <Guide activity={activity} cart={cart} tracked={tracked} tracking={tracking} wide={full} onWide={setWide} onClose={() => { setWide(false); setMap('closed'); }} listening={voice.listening} />
          <aside aria-label="Cart" inert={full} className={count ? '' : 'bare'}>{panel}</aside>
        </div>
        <Chat cart={cart} onCart={onCart} busy={busy} setBusy={setBusy} checkoutRef={checkout} activity={activity} onActivity={onActivity}
          onOrder={onOrder} onTrack={setMap} hidden={full} draft={draft} setDraft={setDraft} voice={voice} />
      </main>
      <button className="cart-button primary" inert={full} hidden={!count} onClick={() => cartDialog.current?.showModal()}>Cart, {count} {count === 1 ? 'item' : 'items'}, {inr(cart?.total ?? 0)}</button>
      <dialog ref={cartDialog} className="drawer" aria-labelledby="drawer-title">
        <div className="line"><h2 id="drawer-title">Your cart</h2><button className="quiet" onClick={() => cartDialog.current?.close()}>Close</button></div>
        {panel}
      </dialog>
      <dialog ref={profileDialog} aria-labelledby="profile-title">
        <h2 id="profile-title">Your preferences</h2>
        <ProfileEditor key={profile.version} profile={profile} meta={meta} onClose={() => profileDialog.current?.close()} onSaved={(p) => { setProfile(p); profileDialog.current?.close(); }} />
      </dialog>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><WorldProvider><App /></WorldProvider></StrictMode>);