import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Cart, Order, Profile } from '@twiggy/contracts';
import { ApiError, api, type Meta } from './api.ts';
import { CartPanel, inr } from './cart.tsx';
import { Chat } from './chat.tsx';
import { AuthPage, DIET_LABEL, ProfileEditor, allergenLabel } from './profile.tsx';
import { Guide, type Activity } from './guide.tsx';
import { canSpeak, useVoice } from './voice.ts';
import '@fontsource/baloo-2/500.css';
import '@fontsource/baloo-2/700.css';
import '@fontsource/mukta/400.css';
import '@fontsource/mukta/600.css';
import '@fontsource/mukta/700.css';
import './style.css';

function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => {
    setFailure('');
    api.meta().then(setMeta).catch(() => {});
    api.profile().then(setProfile).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setProfile(null);
      else setFailure(e instanceof ApiError ? e.message : 'Something went wrong.');
    });
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
  useEffect(load, [load]);
  if (failure) return <main className="plain"><h1>Twiggy Genie</h1><p className="error" role="alert">{failure}</p><button className="primary" onClick={load}>Try again</button></main>;
  if (profile === undefined) return <main className="plain"><p>Loading…</p></main>;
  if (profile === null) return <AuthPage meta={meta} onReady={setProfile} />;
  return <Shop profile={profile} setProfile={setProfile} meta={meta} />;
}

function Shop({ profile, setProfile, meta }: { profile: Profile; setProfile: (p: Profile | null) => void; meta: Meta | null }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity>({ phase: 'start' });
  const [order, setOrder] = useState<Order | null>(null);
  const [draft, setDraft] = useState('');
  const voice = useVoice(setDraft);
  // Several past orders can be on screen; the scene follows the newest.
  const onOrder = useCallback((next: Order) => setOrder((old) => (old && old.created_at > next.created_at ? old : next)), []);
  const tracked = activity.phase === 'tracking' || !cart?.items.length ? order?.status ?? null : null;
  const checkout = useRef(() => {});
  const cartDialog = useRef<HTMLDialogElement>(null);
  const profileDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { api.cart().then(setCart).catch(() => {}); }, [profile.version]);
  // Late responses must not overwrite a newer cart.
  const onCart = useCallback((next: Cart) => setCart((old) => (old && old.version > next.version ? old : next)), []);
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const panel = <CartPanel cart={cart} busy={busy} onChange={onCart} onCheckout={() => { cartDialog.current?.close(); checkout.current(); }} />;

  return (
    <div className="shop">
      <header>
        <h1>Twiggy Genie</h1>
        <button className="link" onClick={() => void api.logout().catch(() => {}).then(() => setProfile(null))}>Log out</button>
      </header>
      <div className="prefs" aria-label="Your preferences">
        <span>{profile.city}</span><span>{DIET_LABEL[profile.diet]}</span>
        <span>{profile.allergens.length ? `No ${profile.allergens.map(allergenLabel).join(', ')}` : 'No allergens excluded'}</span>
        <span>Up to {inr(profile.budget)}</span>
        <button className="link" onClick={() => profileDialog.current?.showModal()}>Change</button>
        {meta?.model.provider === 'scripted' && <span className="tag">Scripted demo, no AI model</span>}
        {meta && !meta.model.ready && <span className="tag">Chat model not configured</span>}
      </div>
      <main className="columns">
        <div className="left">
          <Guide activity={activity} cart={cart} order={tracked} listening={voice.listening}
            controls={canSpeak && <button aria-pressed={voice.aloud} onClick={voice.toggleAloud}>Read aloud</button>} />
          <aside aria-label="Cart"><h2>Your cart</h2>{panel}</aside>
        </div>
        <Chat cart={cart} onCart={onCart} busy={busy} setBusy={setBusy} checkoutRef={checkout} activity={activity} onActivity={setActivity}
          onOrder={onOrder} draft={draft} setDraft={setDraft} voice={voice} />
      </main>
      <button className="cart-button primary" onClick={() => cartDialog.current?.showModal()}>Cart, {count} {count === 1 ? 'item' : 'items'}, {inr(cart?.total ?? 0)}</button>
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

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
