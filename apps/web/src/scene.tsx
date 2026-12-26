import { useEffect, useRef, useState } from 'react';
import type { LiveMap, Trip, View } from './three/map.ts';
import type { Meta } from './api.ts';

/** The 3D table. A photo of the same kind of food stands in until it is ready, or when 3D is unavailable. */
export function TableScene() {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live: { dispose(): void } | null = null;
    let gone = false;
    import('./three/table.ts').then(({ createTable }) => { if (!gone && host.current) live = createTable(host.current); }).catch(() => setFailed(true));
    return () => { gone = true; live?.dispose(); };
  }, []);
  return <div className={`table${failed ? ' flat' : ''}`} aria-hidden="true"><div ref={host} className="canvas" /></div>;
}

function cityOf(trip: Trip, centres: Meta['city_centres']) {
  const gap = (c: { lat: number; lng: number }) => (c.lat - trip.from.lat) ** 2 + (c.lng - trip.from.lng) ** 2;
  return Object.entries(centres).reduce((a, b) => (gap(b[1]) < gap(a[1]) ? b : a))[0];
}

/** The delivery map with its own controls. Everything it shows is also written in the tracking panel. */
export function TripMap({ trip, centres, wide, onWide, onClose }: { trip: Trip; centres: Meta['city_centres']; wide: boolean; onWide: (w: boolean) => void; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<LiveMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>('route');
  const latest = useRef(trip);
  const city = cityOf(trip, centres);
  useEffect(() => { latest.current = trip; map?.update(trip); }, [map, trip]);
  useEffect(() => {
    let live: LiveMap | null = null;
    let gone = false;
    import('./three/map.ts').then(({ createMap }) => createMap(host.current!, city, latest.current, setView)).then((m) => {
      if (gone) { m.dispose(); return; }
      live = m;
      setMap(m);
      if (latest.current.status === 'OUT_FOR_DELIVERY') m.look('rider');
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; live?.dispose(); setMap(null); };
  }, [trip.id, city]);
  return (
    <div className={`map${failed ? ' flat' : ''}`}>
      <div ref={host} className="canvas" aria-hidden="true" />
      {failed && <p className="hint">The map needs 3D graphics, which this browser has switched off. Live status is below.</p>}
      <div className="map-tools" role="group" aria-label="Map controls">
        {!failed && (
          <>
            <button aria-pressed={view === 'route'} onClick={() => map?.look('route')}>Whole route</button>
            <button aria-pressed={view === 'rider'} onClick={() => map?.look('rider')}>Follow rider</button>
            <button className="square" aria-label="Zoom in" onClick={() => map?.zoom(0.75)}>+</button>
            <button className="square" aria-label="Zoom out" onClick={() => map?.zoom(1.33)}>−</button>
          </>
        )}
        <button onClick={() => onWide(!wide)}>{wide ? 'Smaller map' : 'Full screen'}</button>
        <button onClick={onClose}>Close map</button>
      </div>
      <p className="osm">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a></p>
    </div>
  );
}