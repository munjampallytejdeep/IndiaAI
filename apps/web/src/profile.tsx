import { useState, type FormEvent } from 'react';
import { ALLERGENS, CITIES, DIETS, type City, type Diet, type Profile } from '@twiggy/contracts';
import { ApiError, api, type Meta } from './api.ts';
import { Greeter } from './guide.tsx';

export const DIET_LABEL: Record<Diet, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' };
export const allergenLabel = (a: string) => (a === 'tree_nut' ? 'tree nuts' : a);
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

function ProfileFields({ initial, meta }: { initial?: Profile; meta: Meta | null }) {
  const [city, setCity] = useState<City>(initial?.city ?? 'Bengaluru');
  const centre = meta?.city_centres[city];
  const [pin, setPin] = useState<{ lat: string; lng: string }>(initial ? { lat: String(initial.lat), lng: String(initial.lng) } : { lat: '', lng: '' });
  const [note, setNote] = useState('');
  const useCentre = () => { if (centre) setPin({ lat: String(centre.lat), lng: String(centre.lng) }); setNote(`Pin set to central ${city}.`); };
  const locate = () => navigator.geolocation?.getCurrentPosition(
    ({ coords }) => { setPin({ lat: coords.latitude.toFixed(5), lng: coords.longitude.toFixed(5) }); setNote('Pin set to your current location.'); },
    () => setNote('Location is unavailable. Enter coordinates or use the city centre.'),
  );
  return (
    <>
      <label>City
        <select name="city" value={city} onChange={(e) => { setCity(e.target.value as City); setPin({ lat: '', lng: '' }); setNote('Set a new pin for this city.'); }}>
          {CITIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label>Delivery address<input name="address" required minLength={5} maxLength={300} autoComplete="street-address" defaultValue={initial?.address} /></label>
      <fieldset>
        <legend>Map pin, used for delivery time</legend>
        <div className="row">
          <label>Latitude<input name="lat" required inputMode="decimal" value={pin.lat} onChange={(e) => setPin({ ...pin, lat: e.target.value })} /></label>
          <label>Longitude<input name="lng" required inputMode="decimal" value={pin.lng} onChange={(e) => setPin({ ...pin, lng: e.target.value })} /></label>
        </div>
        <div className="row">
          <button type="button" className="quiet" onClick={useCentre} disabled={!centre}>Use city centre</button>
          <button type="button" className="quiet" onClick={locate}>Use my location</button>
        </div>
        <p className="hint" role="status">{note}</p>
      </fieldset>
      <label>Diet
        <select name="diet" defaultValue={initial?.diet ?? 'veg'}>{DIETS.map((d) => <option key={d} value={d}>{DIET_LABEL[d]}</option>)}</select>
      </label>
      <fieldset>
        <legend>Allergens to exclude from every order</legend>
        <div className="checks">
          {ALLERGENS.map((a) => (
            <label key={a} className="check"><input type="checkbox" name="allergens" value={a} defaultChecked={initial?.allergens.includes(a)} />{allergenLabel(a)}</label>
          ))}
        </div>
      </fieldset>
      <label>Usual budget per order (₹)<input name="budget" type="number" min={1} max={100000} required defaultValue={initial?.budget ?? 500} /></label>
    </>
  );
}

function readProfile(form: FormData) {
  return {
    city: form.get('city') as City, diet: form.get('diet') as Diet, allergens: form.getAll('allergens') as string[],
    budget: Number(form.get('budget')), address: String(form.get('address')), lat: Number(form.get('lat')), lng: Number(form.get('lng')),
  };
}

function useSubmit(action: (form: FormData) => Promise<void>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    action(new FormData(e.currentTarget)).catch((err: unknown) => setError(message(err))).finally(() => setBusy(false));
  };
  return { error, busy, onSubmit };
}

export function AuthPage({ meta, onReady }: { meta: Meta | null; onReady: (p: Profile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const { error, busy, onSubmit } = useSubmit(async (form) => {
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    onReady(mode === 'login' ? await api.login(email, password) : await api.signup({ email, password, ...readProfile(form) }));
  });
  return (
    <main className="auth">
      <Greeter text={mode === 'login' ? "Namaste! I'm Genie. Log in and tell me what you feel like eating." : 'Tell me about your diet and allergies once. I will remember them every time.'} />
      <div className="auth-form">
      <h1>Twiggy Genie</h1>
      <p>Tell Genie what you feel like eating. It finds dishes that fit your diet, allergies and budget, and orders only after you approve.</p>
      <form className="card" onSubmit={onSubmit} key={mode}>
        <h2>{mode === 'login' ? 'Log in' : 'Create your account'}</h2>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password{mode === 'signup' && ' (10 characters or more)'}
          <input name="password" type="password" required minLength={mode === 'signup' ? 10 : 1} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />
        </label>
        {mode === 'signup' && <ProfileFields meta={meta} />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
          {mode === 'login' ? 'New here? Create an account' : 'Have an account? Log in'}
        </button>
      </form>
      <p className="hint">This is a demo. Orders are simulated and no food is delivered.</p>
      </div>
    </main>
  );
}

export function ProfileEditor({ profile, meta, onSaved, onClose }: { profile: Profile; meta: Meta | null; onSaved: (p: Profile) => void; onClose: () => void }) {
  const { error, busy, onSubmit } = useSubmit(async (form) => onSaved(await api.saveProfile(readProfile(form))));
  return (
    <form className="stack" onSubmit={onSubmit}>
      <ProfileFields initial={profile} meta={meta} />
      <p className="hint">Saving changes cancels any preview waiting for approval.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save preferences'}</button>
        <button type="button" className="quiet" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}
