import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ALLERGENS, CITIES, DIETS, MAX_KM_FROM_CENTRE, deliveryProblem, distanceKm, type City, type Diet, type Profile } from '@twiggy/contracts';
import { ApiError, api, type Meta } from './api.ts';
import { GeniePlace, genie } from './genie.tsx';

export const DIET_LABEL: Record<Diet, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' };
export const allergenLabel = (a: string) => (a === 'tree_nut' ? 'tree nuts' : a);
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** Delivery place. The pin starts at the city centre, so nobody has to type coordinates. */
function PlaceFields({ initial, meta }: { initial?: Profile; meta: Meta | null }) {
  const [city, setCity] = useState<City>(initial?.city ?? 'Bengaluru');
  const [own, setOwn] = useState<{ lat: number; lng: number } | null>(initial ? { lat: initial.lat, lng: initial.lng } : null);
  const [note, setNote] = useState('');
  const [address, setAddress] = useState(initial?.address ?? '');
  const problem = deliveryProblem(address, city, initial);
  // Wait until the customer leaves the box, so a half-typed address is not called wrong.
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  // The browser then refuses to go to the next step or to save.
  useEffect(() => box.current?.setCustomValidity(problem ?? ''), [problem]);
  const shown = problem && !typing;
  const pin = own ?? meta?.city_centres[city];
  const locate = () => navigator.geolocation?.getCurrentPosition(
    ({ coords }) => {
      const here = { lat: Number(coords.latitude.toFixed(5)), lng: Number(coords.longitude.toFixed(5)) };
      const inReach = (c: City) => { const centre = meta?.city_centres[c]; return centre !== undefined && distanceKm(here, centre) <= MAX_KM_FROM_CENTRE; };
      const near = CITIES.find(inReach);
      if (meta && !inReach(city)) return setNote(`You are ${near ? `in ${near}` : 'far from every city we serve'}, not in ${city}. Your location was not used.`);
      setOwn(here);
      setNote('Using your current location.');
    },
    () => setNote('Location is unavailable, so I will use the city centre.'),
  );
  return (
    <>
      <fieldset className="pills">
        <legend>City</legend>
        {CITIES.map((c) => <label key={c}><input type="radio" name="city" value={c} checked={city === c} onChange={() => { setCity(c); setOwn(null); setNote(''); }} /><span>{c}</span></label>)}
      </fieldset>
      <label>Delivery address<input ref={box} name="address" required minLength={5} maxLength={300} autoComplete="street-address" placeholder={`Flat, street, area, ${city}`}
        value={address} onChange={(e) => { setAddress(e.target.value); setTyping(true); }} onBlur={() => setTyping(false)}
        onInvalid={(e) => { if (problem) { e.preventDefault(); setTyping(false); e.currentTarget.focus(); } }}
        aria-invalid={shown ? true : undefined} aria-describedby={shown ? 'address-problem' : undefined} /></label>
      {shown && <p className="error" role="alert" id="address-problem">{problem}</p>}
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

/** No option is chosen beforehand: spending without a final question must be the customer's own decision. */
function OrderFields() {
  return (
    <fieldset className="choices">
      <legend className="sr">How should Genie order?</legend>
      <label><input type="radio" name="auto_order" value="on" required /><span><strong>Order it for me</strong>Genie picks the food, shows the bill for 6 seconds and places the order. You can stop it. Above ₹2,000 it always asks.</span></label>
      <label><input type="radio" name="auto_order" value="off" required /><span><strong>Ask me first</strong>Genie prepares everything and waits until you confirm the bill.</span></label>
      <p className="hint">You can switch this at any time.</p>
    </fieldset>
  );
}

const STEPS = [
  ['Create your account', 'It takes four short steps.'],
  ['Where should we deliver?', 'This sets the restaurants and delivery times you see.'],
  ['What do you eat?', 'Every search and every order follows this.'],
  ['How should Genie order?', 'Choose how much you want to do yourself.'],
] as const;
const STEP_NAMES = ['Account', 'Place', 'Food', 'Ordering'];
/** What Genie says beside each step. */
const HOST_LINES = ['Good to meet you. What should I use to log you in?', 'Where should I bring your food?', 'What do you eat? I will follow it on every order.', 'Shall I order by myself, or ask you first?'];

export function AuthPage({ meta, onReady }: { meta: Meta | null; /** The second value is true for a new account. */ onReady: (p: Profile, isNew: boolean) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [step, setStep] = useState(0);
  const [shown, setShown] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { error, busy, submit } = useSubmit(async (data) => {
    const [email, password] = [String(data.get('email')), String(data.get('password'))];
    onReady(mode === 'login' ? await api.login(email, password) : await api.signup({ email, password, auto_order: data.get('auto_order') === 'on', ...(await readProfile(data)) }), mode === 'signup');
  });
  useEffect(() => { if (step > 0) form.current?.querySelector<HTMLElement>('.step.now input')?.focus(); }, [step]);

  const signup = mode === 'signup';
  const spoken = signup ? HOST_LINES[step]! : 'Namaste, I am Genie. Tell me what you feel like eating and I will order it.';
  useEffect(() => { genie.say(spoken); if (step > 0) genie.move(step === 3 ? 'present' : 'nod'); }, [spoken, step]);
  const grade = signup ? step + 1 : 0;
  useEffect(() => genie.grade(grade), [grade]);
  // Genie looks where the customer is typing, and shuts his eyes for a password.
  const watch = (el: EventTarget & Element, on: boolean) => {
    const secret = on && el instanceof HTMLInputElement && el.type === 'password';
    genie.mood(secret ? 'shy' : 'warm');
    genie.look(on && !secret ? el : null);
  };
  useEffect(() => () => { genie.mood('warm'); genie.look(null); }, []);
  const lastStep = !signup || step === STEPS.length - 1;
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (lastStep) submit(e.currentTarget);
    else setStep(step + 1);
  };
  const panel = (i: number) => ({ className: `step${i === step ? ' now' : ''}`, hidden: i !== step, disabled: i !== step && !busy && !lastStep });
  const [title, line] = signup ? STEPS[step]! : ['Log in', 'Welcome back.'];
  return (
    <div className="auth" data-grade={grade}>
      <div className="auth-side">
        <GeniePlace shot="welcome" />
        <p className="brand"><img src="/icon.svg" alt="" width={36} height={36} />Twiggy Genie</p>
        <p className="pitch" key={spoken}>{spoken}</p>
      </div>
      <main className="auth-form">
        <div className="auth-title" key={title}><h1>{title}</h1><p className="lead">{line}</p></div>
        {signup && <ol className="progress" aria-label="Steps">{STEP_NAMES.map((name, i) => <li key={name} className={i < step ? 'past' : ''} aria-current={i === step ? 'step' : undefined}>{name}</li>)}</ol>}
        <form ref={form} className="stack" onSubmit={onSubmit} key={mode} onFocus={(e) => watch(e.target, true)} onBlur={(e) => watch(e.target, false)}>
          <fieldset {...panel(0)}>
            <label>Email<input name="email" type="email" required autoComplete="email" /></label>
            <label>Password{signup && ' (10 characters or more)'}
              <input name="password" type={shown ? 'text' : 'password'} required minLength={signup ? 10 : 1} autoComplete={signup ? 'new-password' : 'current-password'} />
            </label>
            <button type="button" className="link reveal" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'} what I typed</button>
          </fieldset>
          {signup && <fieldset {...panel(1)}><PlaceFields meta={meta} /></fieldset>}
          {signup && <fieldset {...panel(2)}><FoodFields /></fieldset>}
          {signup && <fieldset {...panel(3)}><OrderFields /></fieldset>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{busy ? 'One moment…' : !signup ? 'Log in' : lastStep ? 'Create account' : 'Next'}</button>
          {signup && step > 0
            ? <button type="button" className="link" disabled={busy} onClick={() => setStep(step - 1)}>Back</button>
            : <button type="button" className="link" disabled={busy} onClick={() => { setMode(signup ? 'login' : 'signup'); setStep(0); }}>{signup ? 'Have an account? Log in' : 'New here? Create an account'}</button>}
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
