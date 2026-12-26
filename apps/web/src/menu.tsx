import { useEffect, useState } from 'react';
import { CUISINES, totalOf, type Cart, type DishSummary, type MenuData, type SearchData } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { Counter, DishFacts, countOf, inr, plural, quantityOf, useCartEdit } from './cart.tsx';
import { GeniePlace } from './genie.tsx';
import type { MenuStart } from './home.tsx';
import { Photo } from './photo.tsx';

const failure = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not load this. Try again.');
/** Reasons that no change of budget can lift. */
const UNSAFE = new Set(['DIET_BLOCKED', 'ALLERGEN_BLOCKED']);

function DishRow({ dish: d, count, disabled, onCount }: { dish: DishSummary; count: number; disabled: boolean; onCount: (n: number) => void }) {
  return (
    <li>
      <Photo name={d.name} />
      <div><strong>{d.name}</strong><DishFacts item={d} /></div>
      <span className="price">{inr(d.price)}</span>
      <Counter name={d.name} count={count} disabled={disabled} onCount={onCount} />
    </li>
  );
}

/** Every restaurant in the city. A dish search lists the dishes themselves, ready to add from any of them. */
function Restaurants({ first, cart, onCart, onPick }: { /** Cuisine to start with. */ first: string; cart: Cart | null; onCart: (c: Cart) => void; onPick: (id: string, name: string) => void }) {
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState(first);
  const [all, setAll] = useState<SearchData['restaurants'] | null>(null);
  const [found, setFound] = useState<{ query: string; restaurants: SearchData['restaurants'] } | null>(null);
  const [error, setError] = useState('');
  const { saving, setCount, notice } = useCartEdit(cart, onCart);
  const wanted = query.trim();
  useEffect(() => {
    let gone = false;
    api.restaurants({}).then((r) => { if (!gone) setAll(r.restaurants); }).catch((e: unknown) => { if (!gone) setError(failure(e)); });
    return () => { gone = true; };
  }, []);
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    const t = setTimeout(() => {
      api.restaurants({ query: wanted }).then((r) => { if (!gone) { setFound({ query: wanted, restaurants: r.restaurants.filter((x) => x.is_open) }); setError(''); } })
        .catch((e: unknown) => { if (!gone) setError(failure(e)); });
    }, 250);
    return () => { gone = true; clearTimeout(t); };
  }, [wanted]);
  const here = (list: SearchData['restaurants']) => list.filter((r) => !cuisine || r.cuisine === cuisine);
  const places = here(all ?? []);
  const open = places.filter((r) => r.is_open).length;
  const matches = wanted && found ? here(found.restaurants) : null;
  return (
    <>
      <div className="menu-find">
        <input type="search" aria-label="Search dishes" placeholder="Search a dish, such as dosa" maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="pills" role="group" aria-label="Cuisine">
          {['', ...CUISINES.filter((c) => c === first || all?.some((r) => r.cuisine === c))].map((c) => <button key={c} aria-pressed={cuisine === c} onClick={() => setCuisine(c)}>{c || 'All'}</button>)}
        </div>
        {notice}
      </div>
      <div className="menu-list">
        {error && <p className="error" role="alert">{error}</p>}
        {((!wanted && !all) || (wanted && !found)) && !error && <p className="hint">Loading…</p>}
        {wanted ? matches && (
          <>
            <p className="hint" role="status">{matches.length ? `${plural(matches.length, 'restaurant')} ${matches.length === 1 ? 'has' : 'have'} this. You can add from several.` : 'No open restaurant has this for your diet and allergies. Try another dish or cuisine.'}</p>
            {matches.map((r) => (
              <section key={r.restaurant_id} className="found" aria-label={r.name}>
                <div className="line"><button className="link" onClick={() => onPick(r.restaurant_id, r.name)}>{r.name}</button><span className="cuisine" data-cuisine={r.cuisine}>{r.cuisine}</span></div>
                <ul className="dishes">{r.matching_dishes.map((d) => <DishRow key={d.dish_id} dish={d} count={quantityOf(cart, d.dish_id)} disabled={saving} onCount={(n) => setCount(d.dish_id, n)} />)}</ul>
              </section>
            ))}
          </>
        ) : all && (
          <>
            <p className="hint" role="status">{places.length ? `${open} open now${open < places.length ? `, ${places.length - open} closed` : ''}` : 'No restaurant here fits your diet and allergies. Try another cuisine.'}</p>
            <ul className="places">
              {places.map((r) => (
                <li key={r.restaurant_id}>
                  <button disabled={!r.is_open} onClick={() => onPick(r.restaurant_id, r.name)}>
                    <Photo name={r.matching_dishes[0]?.name ?? 'Veg Thali'} /><span className="card-text"><strong>{r.name}</strong><span className="hint">{r.is_open ? `${r.rating.toFixed(1)} rating` : `Closed. Hours ${r.open_hours}`}</span><span className="cuisine" data-cuisine={r.cuisine}>{r.cuisine}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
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
          {shown.map((d) => <DishRow key={d.dish_id} dish={d} count={quantityOf(cart, d.dish_id)} disabled={saving || !menu.is_open} onCount={(n) => setCount(d.dish_id, n)} />)}
        </ul>
        {!shown.length && <p>No dish matches that.</p>}
        {hidden > 0 && <p className="hint">{hidden} {hidden === 1 ? 'dish is' : 'dishes are'} hidden because of your diet or allergies.</p>}
      </div>
    </>
  );
}

/** Browse and fill the cart by hand. Every change goes through the same cart rules as the chat. */
export function MenuBrowser({ start, auto, cart, onCart, onClose, onReview }: { start: MenuStart; auto: boolean; cart: Cart | null; onCart: (c: Cart) => void; onClose: () => void; onReview: () => void }) {
  const place0 = start && 'id' in start ? start : null;
  const [place, setPlace] = useState(place0?.id ?? null);
  const [title, setTitle] = useState(place0?.name ?? '');
  const count = countOf(cart);
  return (
    <>
      <header className="line">
        <div className="with-genie"><GeniePlace shot="bust" /><h2 id="menu-title">{place ? title || 'Menu' : 'Choose a restaurant'}</h2></div>
        <div className="row">
          {place && <button className="link" onClick={() => setPlace(null)}>All restaurants</button>}
          <button className="quiet" onClick={onClose}>Close</button>
        </div>
      </header>
      {place ? <Dishes key={place} id={place} cart={cart} onCart={onCart} /> : <Restaurants first={start && 'cuisine' in start ? start.cuisine : ''} cart={cart} onCart={onCart} onPick={(id, name) => { setPlace(id); setTitle(name); }} />}
      <footer className="line">
        <strong role="status">{count ? `${plural(count, 'item')}, ${inr(totalOf(cart!))}` : 'Nothing added yet'}</strong>
        <button className="primary" disabled={!count} onClick={onReview}>{auto ? 'Order now' : 'Review order'}</button>
      </footer>
    </>
  );
}