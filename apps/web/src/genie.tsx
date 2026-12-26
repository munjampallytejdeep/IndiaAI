import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Mood, Move, Shot, Stage } from './three/genie.ts';

/**
 * Genie is one 3D figure for the whole visit. Pages offer places to stand; the one in view gets Genie, and an
 * open dialog comes before the page under it. Without 3D, each place shows a still picture instead.
 */
interface Place { host: HTMLElement; shot: Shot; seen: boolean }
const places: Place[] = [];
let stage: Stage | null = null;
let starting = false;
// Optional lightweight demo on laptops without reliable GPU acceleration.
export const liteMode = new URLSearchParams(window.location.search).get('lite') === '1';
let failed = liteMode;
let standing: HTMLElement | null = null;
let after: ReturnType<typeof setTimeout> | undefined;
let base: Mood = 'warm';
let step = 0;
const listeners = new Set<() => void>();
const watcher = new IntersectionObserver((entries) => {
  for (const e of entries) { const p = places.find((x) => x.host === e.target); if (p) p.seen = e.isIntersecting; }
  stand();
}, { threshold: 0.15 });

function stand() {
  const seen = places.filter((p) => p.seen && p.host.isConnected);
  const next = seen.findLast((p) => p.host.closest('dialog')) ?? seen.at(-1);
  if (!stage || !next || next.host === standing) return;
  standing = next.host;
  stage.show(next.host, next.shot);
}
function start() {
  if (starting || liteMode) return;
  starting = true;
  import('./three/genie.ts').then((m) => m.createStage()).then((s) => { stage = s; stand(); s.grade(step); s.move('wave'); })
    .catch(() => { failed = true; listeners.forEach((l) => l()); });
}

/** What Genie acts out. Each call answers something that has already happened on the page. */
export const genie = {
  move: (m: Move) => stage?.move(m),
  /** Colour of the login page. Kept in case the 3D scene is still loading. */
  grade: (n: number) => { step = n; stage?.grade(n); },
  /** The face to keep until told otherwise. */
  mood: (m: Mood) => { base = m; clearTimeout(after); stage?.mood(m); },
  /** A face for a moment. */
  react: (m: Mood, move?: Move) => { clearTimeout(after); stage?.mood(m); if (move) stage?.move(move); after = setTimeout(() => stage?.mood(base), 2600); },
  say: (text: string) => stage?.say(text),
  at: (letter: number) => stage?.at(letter),
  quiet: () => stage?.quiet(),
  look: (el: Element | null) => { const b = el?.getBoundingClientRect(); stage?.look(b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null); },
};

export function GeniePlace({ shot }: { shot: Shot }) {
  const host = useRef<HTMLDivElement>(null);
  const flat = useSyncExternalStore(useCallback((l: () => void) => { listeners.add(l); return () => listeners.delete(l); }, []), () => failed);
  useEffect(() => {
    const el = host.current!;
    const place: Place = { host: el, shot, seen: false };
    places.push(place);
    watcher.observe(el);
    start();
    return () => {
      watcher.unobserve(el);
      places.splice(places.indexOf(place), 1);
      if (standing === el) { standing = null; stand(); }
    };
  }, [shot]);
  return <div className={`stage ${shot}${flat ? ' flat' : ''}`} aria-hidden="true"><div ref={host} className="canvas" /></div>;
}

const TIPS = ['Tell me a taste, a budget or a dish. I will find it.', 'You can say "make it two" or "swap the naan" at any time.', 'Ask me where your order is whenever you like.'];
/** Tapping Genie gets a wave and one useful thing to try. */
export function useTip() {
  const [tip, setTip] = useState({ n: -1, shown: false });
  useEffect(() => {
    if (!tip.shown) return;
    const t = setTimeout(() => setTip((x) => ({ ...x, shown: false })), 7000);
    return () => clearTimeout(t);
  }, [tip]);
  const tap = () => {
    const n = (tip.n + 1) % TIPS.length;
    setTip({ n, shown: true });
    genie.react('glad', 'present');
    genie.say(TIPS[n]!);
  };
  /** Something real is happening, so the tip makes way for it. */
  const clear = useCallback(() => setTip((x) => ({ ...x, shown: false })), []);
  return { tip: tip.shown ? TIPS[tip.n]! : '', tap, clear };
}
