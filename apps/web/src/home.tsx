import { useEffect, useState } from 'react';
import { CUISINES, type Cart, type SearchData } from '@twiggy/contracts';
import { api } from './api.ts';
import { Counter, VegMark, inr, quantityOf, useCartEdit } from './cart.tsx';
import { Photo } from './photo.tsx';

export type MenuStart = { id: string; name: string } | { cuisine: string } | null;
/** A dish that stands for each cuisine in its picture. */
const FACE: Record<string, string> = {
  'South Indian': 'Idli Sambar', Chinese: 'Veg Hakka Noodles', Biryani: 'Veg Dum Biryani', 'Street Food': 'Pani Puri', Healthy: 'Quinoa Salad', Desserts: 'Gulab Jamun', 'North Indian': 'Dal Makhani', Seafood: 'Prawn Curry',
};
const face = (cuisine: string) => FACE[cuisine] ?? 'Veg Thali';
const plain = (name: string) => name.replace(/\s*\(.*\)/, '');

/** Every restaurant in the city, and dishes that fit the budget too. The server has already applied diet and allergies. */
export function Home({ cart, onCart, city, budget, version, onMenu }: { cart: Cart | null; onCart: (c: Cart) => void; city: string; budget: number; /** Profile version, to reload after a change. */ version: number; onMenu: (start: MenuStart) => void }) {
  const [all, setAll] = useState<SearchData['restaurants'] | null>(null);
  const [failed, setFailed] = useState(false);
  const { saving, setCount, notice } = useCartEdit(cart, onCart);
  useEffect(() => {
    let gone = false;
    api.restaurants({}).then((r) => { if (!gone) setAll(r.restaurants); }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [version]);
  const open = all?.filter((r) => r.is_open);
  const closed = (all?.length ?? 0) - (open?.length ?? 0);
  const cuisines = CUISINES.map((c) => [c, open?.filter((r) => r.cuisine === c).length ?? 0] as const).filter(([, n]) => !open || n > 0);
  // One card per dish and at most two per restaurant, so the row shows variety.
  const names = new Set<string>();
  const picks = (open ?? []).flatMap((r) => r.matching_dishes.filter((d) => d.price <= budget).map((d) => ({ d, r }))).sort((a, b) => b.d.rating - a.d.rating)
    .filter(({ d, r }, _i, all) => {
      const key = plain(d.name);
      if (names.has(key) || all.filter((x) => x.r === r && names.has(`${r.restaurant_id}${x.d.dish_id}`)).length >= 2) return false;
      names.add(key).add(`${r.restaurant_id}${d.dish_id}`);
      return true;
    }).slice(0, 8);
  // Each restaurant shows one of its own dishes, and a different one from its neighbours while there are enough.
  const seen = new Map<string, number>();
  const cover = (r: SearchData['restaurants'][number]) => {
    const best = r.matching_dishes.map((d) => plain(d.name)).reduce<string | null>((a, b) => (a !== null && (seen.get(a) ?? 0) <= (seen.get(b) ?? 0) ? a : b), null) ?? face(r.cuisine);
    seen.set(best, (seen.get(best) ?? 0) + 1);
    return best;
  };
  return (
    <div className="home-sections">
      <section aria-labelledby="h-cuisine">
        <h2 id="h-cuisine">Browse by cuisine</h2>
        <ul className="cuisines">{cuisines.map(([c, n]) => <li key={c}><button data-cuisine={c} onClick={() => onMenu({ cuisine: c })}><Photo name={face(c)} /><span>{c}</span>{n > 0 && <span className="hint">{n} open</span>}</button></li>)}</ul>
      </section>
      {failed && <p className="error" role="alert">Restaurants could not be loaded. You can still ask Genie above.</p>}
      {open?.length === 0 && <p className="notice">Nothing open in {city} fits your diet and allergies right now.</p>}
      {notice && <div className="toast">{notice}</div>}
      {picks.length > 0 && (
        <section aria-labelledby="h-dishes">
          <h2 id="h-dishes">Top rated for you</h2>
          <ul className="cards">
            {picks.map(({ d, r }) => (
              <li key={d.dish_id} className="card">
                <Photo name={d.name} />
                <div className="card-text">
                  <h3><VegMark type={d.veg_type} />{plain(d.name)}</h3>
                  <p className="hint">{r.name}</p>
                  <p className="hint">{d.rating.toFixed(1)} rating, {d.eta_minutes} min</p>
                </div>
                <div className="line"><strong>{inr(d.price)}</strong><Counter name={d.name} count={quantityOf(cart, d.dish_id)} disabled={saving} onCount={(n) => setCount(d.dish_id, n)} /></div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {open && open.length > 0 && (
        <section aria-labelledby="h-places">
          <div className="line"><h2 id="h-places">Restaurants in {city}</h2><p className="hint">{open.length} open{closed > 0 && `, ${closed} closed`}</p></div>
          <ul className="cards">
            {all!.map((r) => (
              <li key={r.restaurant_id}>
                <button className="card" disabled={!r.is_open} onClick={() => onMenu({ id: r.restaurant_id, name: r.name })}>
                  <Photo name={cover(r)} />
                  <span className="card-text"><strong>{r.name}</strong><span className="hint">{r.is_open ? `${r.rating.toFixed(1)} rating` : `Closed. Hours ${r.open_hours}`}</span><span className="cuisine" data-cuisine={r.cuisine}>{r.cuisine}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}