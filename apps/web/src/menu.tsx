import { useEffect, useState } from 'react';
import { CUISINES, type Cart, type MenuData, type SearchData } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { Counter, DishFacts, inr, useCartEdit } from './cart.tsx';
import { GeniePlace } from './genie.tsx';
import type { MenuStart } from './home.tsx';
import { Photo } from './photo.tsx';

const failure = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not load this. Try again.');
/** Reasons that no change of budget can lift. */
const UNSAFE = new Set(['DIET_BLOCKED', 'ALLERGEN_BLOCKED']);

function Restaurants({ first, onPick }: { /** Cuisine to start with. */ first: string; onPick: (id: string, name: string) => void }) {
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState(first);
  const [found, setFound] = useState<SearchData['restaurants'] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let gone = false;
    const t = setTimeout(() => {
      api.restaurants({ ...(query.trim() ? { query: query.trim() } : {}), ...(cuisine ? { cuisine } : {}) })
        .then((r) => { if (!gone) { setFound(r.restaurants.filter((x) => x.is_open)); setError(''); } })
        .catch((e: unknown) => { if (!gone) setError(failure(e)); });
    }, query ? 250 : 0);
    return () => { gone = true; clearTimeout(t); };
  }, [query, cuisine]);
  return (
    <>
      <div className="menu-find">
        <input type="search" aria-label="Search dishes" placeholder="Search a dish, such as dosa" maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="pills" role="group" aria-label="Cuisine">
          {['', ...CUISINES].map((c) => <button key={c} aria-pressed={cuisine === c} onClick={() => setCuisine(c)}>{c || 'All'}</button>)}
        </div>
      </div>
      <div className="menu-list">
        {error && <p className="error" role="alert">{error}</p>}
        {!found && !error && <p className="hint">Loading…</p>}
        {found?.length === 0 && <p>Nothing here fits your preferences and budget. Try another dish or cuisine.</p>}
        <ul className="places">
          {found?.map((r) => (
            <li key={r.restaurant_id}>
              <button onClick={() => onPick(r.restaurant_id, r.name)}>
                <Photo name={r.matching_dishes[0]?.name ?? ''} /><span className="card-text"><strong>{r.name}</strong><span className="hint">{r.cuisine}, {r.rating.toFixed(1)} rating</span></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Dishes({ id, cart, onCart }: { id: string; cart: Cart | null; onCart: (c: Cart) => void }) {
  const [menu, setMenu] = useState<MenuData | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const { saving, setCount, notice } = useCartEdit(cart, onCart);
  useEffect(() => {
    let gone = false;
    api.menu(id).then((m) => { if (!gone) setMenu(m); }).catch((e: unknown) => { if (!gone) setError(failure(e)); });
    return () => { gone = true; };
  }, [id]);
  if (error) return <div className="menu-list"><p className="error" role="alert">{error}</p></div>;
  if (!menu) return <div className="menu-list"><p className="hint">Loading…</p></div>;
  const safe = menu.dishes.filter((d) => !d.eligibility.reasons.some((r) => UNSAFE.has(r.code)));
  const hidden = menu.dishes.length - safe.length;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = safe.filter((d) => words.every((w) => d.name.toLowerCase().includes(w)))
    .sort((a, b) => a.name.localeCompare(b.name) || a.price - b.price);
  return (
    <>
      <div className="menu-find">
        <input type="search" aria-label={`Search ${menu.name}`} placeholder="Search this menu" value={query} onChange={(e) => setQuery(e.target.value)} />
        {notice}
      </div>
      <div className="menu-list">
        <ul className="dishes">
          {shown.map((d) => (
            <li key={d.dish_id}>
              <Photo name={d.name} />
              <div><strong>{d.name}</strong><DishFacts item={d} /></div>
              <span className="price">{inr(d.price)}</span>
              <Counter name={d.name} count={cart?.items.find((i) => i.dish_id === d.dish_id)?.quantity ?? 0} disabled={saving || !menu.is_open} onCount={(n) => setCount(d.dish_id, n)} />
            </li>
          ))}
        </ul>
        {!shown.length && <p>No dish matches that.</p>}
        {hidden > 0 && <p className="hint">{hidden} {hidden === 1 ? 'dish is' : 'dishes are'} hidden because of your diet or allergies.</p>}
      </div>
    </>
  );
}

/** Browse and fill the cart by hand. Every change goes through the same cart rules as the chat. */
export function MenuBrowser({ start, auto, cart, onCart, onClose, onReview }: { start: MenuStart; auto: boolean; cart: Cart | null; onCart: (c: Cart) => void; onClose: () => void; onReview: () => void }) {
  // Where the customer asked to go, or else the restaurant already in the cart.
  const place0 = start && 'id' in start ? start : start || !cart?.restaurant_id ? null : { id: cart.restaurant_id, name: cart.restaurant_name ?? '' };
  const [place, setPlace] = useState(place0?.id ?? null);
  const [title, setTitle] = useState(place0?.name ?? '');
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  return (
    <>
      <header className="line">
        <div className="with-genie"><GeniePlace shot="bust" /><h2 id="menu-title">{place ? title || 'Menu' : 'Choose a restaurant'}</h2></div>
        <div className="row">
          {place && <button className="link" onClick={() => setPlace(null)}>All restaurants</button>}
          <button className="quiet" onClick={onClose}>Close</button>
        </div>
      </header>
      {place ? <Dishes key={place} id={place} cart={cart} onCart={onCart} /> : <Restaurants first={start && 'cuisine' in start ? start.cuisine : ''} onPick={(id, name) => { setPlace(id); setTitle(name); }} />}
      <footer className="line">
        <strong role="status">{count ? `${count} ${count === 1 ? 'item' : 'items'}, ${inr(cart!.total)}` : 'Nothing added yet'}</strong>
        <button className="primary" disabled={!count} onClick={onReview}>{auto ? 'Order now' : 'Review order'}</button>
      </footer>
    </>
  );
}