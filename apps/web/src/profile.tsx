import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ALLERGENS, CITIES, DIETS, type City, type Diet, type Profile } from '@twiggy/contracts';
import { ApiError, api, type Meta } from './api.ts';
import type { Mood } from './three/stage.ts';
import { useWorld } from './world.tsx';

export const DIET_LABEL: Record<Diet, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' };
export const allergenLabel = (a: string) => (a === 'tree_nut' ? 'tree nuts' : a);
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** Delivery place. The pin starts at the city centre, so nobody has to type coordinates. */
function PlaceFields({ initial, meta }: { initial?: Profile; meta: Meta | null }) {
  const [city, setCity] = useState<City>(initial?.city ?? 'Bengaluru');
  const [own, setOwn] = useState<{ lat: number; lng: number } | null>(initial ? { lat: initial.lat, lng: initial.lng } : null);
  const [note, setNote] = useState('');
  const pin = own ?? meta?.city_centres[city];
  const locate = () => navigator.geolocation?.getCurrentPosition(
    ({ coords }) => { setOwn({ lat: Number(coords.latitude.toFixed(5)), lng: Number(coords.longitude.toFixed(5)) }); setNote('Using your current location.'); },
    () => setNote('Location is unavailable, so I will use the city centre.'),
  );
  return (
    <>
      <fieldset className="pills">
        <legend>City</legend>
        {CITIES.map((c) => <label key={c}><input type="radio" name="city" value={c} checked={city === c} onChange={() => { setCity(c); setOwn(null); setNote(''); }} /><span>{c}</span></label>)}
      </fieldset>
      <label>Delivery address<input name="address" required minLength={5} maxLength={300} autoComplete="street-address" defaultValue={initial?.address} /></label>
      <input type="hidden" name="lat" value={pin?.lat ?? ''} /><input type="hidden" name="lng" value={pin?.lng ?? ''} />
      <p className="hint" role="status">{note || (own ? 'Delivery times use your saved location.' : `Delivery times are measured from central ${city}.`)} <button type="button" className="link" onClick={locate}>Use my location</button></p>
    </>
  );
}
function FoodFields({ initial }: { initial?: Profile }) {
  const [budget, setBudget] = useState(String(initial?.budget ?? 500));
  return (
    <>
      <fieldset className="pills">
        <legend>I eat</legend>
        {DIETS.map((d) => <label key={d}><input type="radio" name="diet" value={d} defaultChecked={d === (initial?.diet ?? 'veg')} /><span>{DIET_LABEL[d]}</span></label>)}
      </fieldset>
      <fieldset className="pills never">
        <legend>Never serve me</legend>
        {ALLERGENS.map((a) => <label key={a}><input type="checkbox" name="allergens" value={a} defaultChecked={initial?.allergens.includes(a)} /><span>{allergenLabel(a)}</span></label>)}
      </fieldset>
      <label>Usual budget per order (₹)<input name="budget" type="number" inputMode="numeric" min={1} max={100000} required value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
    </>
  );
}

async function readProfile(form: FormData) {
  const city = form.get('city') as City;
  // Without a pin the city list was still loading, so wait for it here instead of sending the customer away.
  const pin = form.get('lat') ? { lat: Number(form.get('lat')), lng: Number(form.get('lng')) } : (await api.meta()).city_centres[city]!;
  return {
    city, diet: form.get('diet') as Diet, allergens: form.getAll('allergens') as string[],
    budget: Number(form.get('budget')), address: String(form.get('address')), ...pin,
  };
}

function useSubmit(action: (form: FormData) => Promise<void>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (form: HTMLFormElement) => {
    setBusy(true);
    setError('');
    action(new FormData(form)).catch((err: unknown) => { setError(message(err)); setBusy(false); });
  };
  return { error, busy, submit };
}

const STEPS = [
  ['Make a wish', 'First, a login so I remember you.'],
  ['Where to?', 'Tell me where the food should land.'],
  ['Your taste', 'I will respect this every single time.'],
] as const;

export function AuthPage({ meta, onReady }: { meta: Meta | null; onReady: (p: Profile) => void }) {
  const { show, stage } = useWorld();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [step, setStep] = useState(0);
  /** The slow entrance plays once; moving between steps is quick. */
  const [arriving, setArriving] = useState(true);
  const [shy, setShy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { error, busy, submit } = useSubmit(async (data) => {
    const [email, password] = [String(data.get('email')), String(data.get('password'))];
    const profile = mode === 'login' ? await api.login(email, password) : await api.signup({ email, password, ...(await readProfile(data)) });
    // The form fades while the camera is already moving into the kitchen.
    setLeaving(true);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise((r) => setTimeout(r, 650));
    onReady(profile);
  });
  const mood: Mood = leaving ? 'happy' : error ? 'worried' : shy ? 'shy' : step > 0 ? 'talking' : 'idle';
  useEffect(() => { show({ place: leaving ? 'kitchen' : 'door', mood, dishes: [], trip: null }); }, [show, leaving, mood]);
  useEffect(() => { const t = setTimeout(() => stage?.wave(), 2300); return () => clearTimeout(t); }, [stage]);
  useEffect(() => { if (step > 0) form.current?.querySelector<HTMLElement>('.step.now input')?.focus(); }, [step]);

  const signup = mode === 'signup';
  const lastStep = !signup || step === STEPS.length - 1;
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (lastStep) submit(e.currentTarget);
    else setStep(step + 1);
  };
  const panel = (i: number) => ({ className: `step${i === step ? ' now' : ''}`, hidden: i !== step, disabled: i !== step && !busy && !lastStep });
  const [title, line] = signup ? STEPS[step]! : ['Hungry? Make a wish.', 'Food that fits your diet, your allergies and your budget.'];
  return (
    <div className={`auth${arriving ? ' arriving' : ''}${leaving ? ' leaving' : ''}`}>
      <p className="brand">Twiggy Genie</p>
      <div className="hole" data-stage="" />
      <main className="auth-form">
        <h1 key={title}>{title}</h1>
        <p className="lead">{line}</p>
        <form ref={form} className="stack" onSubmit={onSubmit} key={mode} onFocus={(e) => setShy(e.target instanceof HTMLInputElement && e.target.name === 'password')} onBlur={() => setShy(false)}>
          <fieldset {...panel(0)}>
            <label>Email<input name="email" type="email" required autoComplete="email" /></label>
            <label>Password{signup && ' (10 characters or more)'}
              <input name="password" type="password" required minLength={signup ? 10 : 1} autoComplete={signup ? 'new-password' : 'current-password'} />
            </label>
          </fieldset>
          {signup && <fieldset {...panel(1)}><PlaceFields meta={meta} /></fieldset>}
          {signup && <fieldset {...panel(2)}><FoodFields /></fieldset>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{busy ? 'One moment…' : !signup ? 'Log in' : lastStep ? 'Create account' : 'Next'}</button>
          {signup && step > 0
            ? <button type="button" className="link" disabled={busy} onClick={() => setStep(step - 1)}>Back</button>
            : <button type="button" className="link" disabled={busy} onClick={() => { setArriving(false); setMode(signup ? 'login' : 'signup'); setStep(0); }}>{signup ? 'Have an account? Log in' : 'New here? Create an account'}</button>}
        </form>
        <p className="hint">Demo only. No real food is delivered.</p>
      </main>
    </div>
  );
}

export function ProfileEditor({ profile, meta, onSaved, onClose }: { profile: Profile; meta: Meta | null; onSaved: (p: Profile) => void; onClose: () => void }) {
  const { error, busy, submit } = useSubmit(async (form) => onSaved(await api.saveProfile(await readProfile(form))));
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(e.currentTarget); }}>
      <FoodFields initial={profile} />
      <PlaceFields initial={profile} meta={meta} />
      <p className="hint">Saving cancels any bill waiting for your approval.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save preferences'}</button>
        <button type="button" className="quiet" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}
