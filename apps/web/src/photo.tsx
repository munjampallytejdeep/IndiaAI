import credits from './photos.json';

/** Every photo is of the named dish, not of one restaurant's plate. The credits page says so. */
export interface Credit { dish: string; title: string; author: string; license: string; license_url: string; page: string }
export const CREDITS = credits as Record<string, Credit>;
const slug = (name: string) => name.replace(/\s*\(.*\)/, '').toLowerCase().replace(/[^a-z]+/g, '-');

/** Decoration beside a written dish name, so it is hidden from screen readers. */
export function Photo({ name }: { name: string }) {
  const key = slug(name);
  return key in CREDITS ? <img className="photo" src={`/photos/${key}.webp`} alt="" width={520} height={390} loading="lazy" decoding="async" /> : <span className="photo" />;
}

export function Credits() {
  return (
    <>
      <p>Photos show the dish you see named, not the plate of a particular restaurant. Cropped and resized for this site.</p>
      <ul className="credits">
        {Object.entries(CREDITS).map(([key, c]) => (
          <li key={key}><strong>{c.dish}</strong>: <a href={c.page} target="_blank" rel="noreferrer">{c.title}</a> by {c.author}, {c.license_url ? <a href={c.license_url} target="_blank" rel="noreferrer">{c.license}</a> : c.license}</li>
        ))}
        <li><strong>Streets, water and parks</strong>: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, ODbL. Buildings on the map are illustrative.</li>
        <li><strong>Genie</strong>: figure and movement from <a href="https://github.com/microsoft/Microsoft-Rocketbox" target="_blank" rel="noreferrer">Microsoft Rocketbox</a>, <a href="/genie/LICENSE.txt" target="_blank" rel="noreferrer">MIT</a>. Clothes, turban and smoke were made for this site.</li>
        <li><strong>3D table</strong>: scanned objects and light from <a href="https://polyhaven.com" target="_blank" rel="noreferrer">Poly Haven</a>, CC0</li>
      </ul>
    </>
  );
}