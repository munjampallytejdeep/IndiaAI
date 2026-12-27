import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { genie } from './genie.tsx';
import { canSpeak, type useVoice } from './voice.ts';

const KEY = 'twiggy-tour';
/** A browser that blocks storage simply shows the tour again. */
export const tourSeen = () => { try { return localStorage.getItem(KEY) !== null; } catch { return false; } };
const remember = () => { try { localStorage.setItem(KEY, '1'); } catch { /* shown again next time */ } };

const STEPS: { title: string; text: string; at?: string[] }[] = [
  { title: 'Namaste, I am Genie', text: 'You say what you want. I find it, check it, order it and follow it to your door. Let me show you how this page works.', at: ['.home > .host', '.guide .host'] },
  { title: 'Talk to me here', text: 'Answer my three questions, or type or speak in your own words. I also understand “make it two” and “swap the naan”.', at: ['.ask .asked', '.composer'] },
  { title: 'See what is happening', text: 'This line shows every step and who is working now: you, me, the restaurant or the rider. When it says “Your turn”, I am waiting for you.', at: ['.rail'] },
  { title: 'Review before ordering', text: 'Check the bill, then say yes or press Confirm. Above ₹2,000 I ask twice.', at: ['.consent-note'] },
  { title: 'Your rules', text: 'I follow your diet and allergies in every search and every order. Press Change to edit them.', at: ['.prefs'] },
  { title: 'After you order', text: 'Cooking, the ride and the delivery run by themselves, in about two minutes. You can watch them on the map. When your food is here, you pay by UPI, card or cash. This is a demo, so no real food is sent and no real money moves.' },
];

export function Tour({ voice, onClose }: { voice: ReturnType<typeof useVoice>; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [n, setN] = useState(0);
  const [spot, setSpot] = useState<DOMRect | null>(null);
  const step = STEPS[n]!;
  const say = useRef(voice);
  useEffect(() => { say.current = voice; });
  useEffect(() => { box.current?.showModal(); }, []);
  useLayoutEffect(() => {
    const target = () => (step.at ?? []).map((s) => document.querySelector(s)).find((e) => e?.checkVisibility()) ?? null;
    target()?.scrollIntoView({ block: 'center' });
    const place = () => setSpot((old) => { const b = target()?.getBoundingClientRect() ?? null; return old && b && old.x === b.x && old.y === b.y && old.width === b.width && old.height === b.height ? old : b; });
    place();
    // The page may still be loading around the thing pointed at.
    const t = setInterval(place, 250);
    genie.look(target());
    genie.move(n === 0 ? 'wave' : 'present');
    const line = `${step.title}. ${step.text}`;
    if (say.current.aloud) say.current.speak(line); else genie.say(line);
    return () => clearInterval(t);
  }, [n, step]);
  const done = () => { document.querySelector('.chat.home')?.scrollTo(0, 0); remember(); genie.look(null); voice.hush(); onClose(); };
  const last = n === STEPS.length - 1;

  // The card stands beside a tall part, and otherwise under or over it.
  let card: CSSProperties = {};
  if (spot) {
    const [w, h] = [window.innerWidth, window.innerHeight];
    const width = Math.min(384, w - 24);
    const left = Math.max(12, Math.min(spot.left, w - width - 12));
    const tall = spot.height > h * 0.4;
    if (tall && w - spot.right > width + 32) card = { left: spot.right + 20, top: spot.top + spot.height * 0.25 };
    else if (tall && spot.left > width + 32) card = { left: spot.left - width - 20, top: Math.max(12, spot.top + 24) };
    else if (spot.top + spot.height / 2 < h / 2) card = { left, top: Math.min(spot.bottom + 16, h - 260) };
    else card = { left, bottom: Math.min(h - spot.top + 16, h - 260) };
  }
  // The frame stays inside the window, also around a part as wide as the page.
  const edge = spot && { left: Math.max(4, spot.left - 6), top: Math.max(4, spot.top - 6), right: Math.min(window.innerWidth - 4, spot.right + 6), bottom: Math.min(window.innerHeight - 4, spot.bottom + 6) };
  return (
    <dialog ref={box} className="tour" aria-labelledby="tour-title" onCancel={(e) => { e.preventDefault(); done(); }}>
      <div className="spot" style={edge ? { left: edge.left, top: edge.top, width: edge.right - edge.left, height: edge.bottom - edge.top } : { left: '50%', top: '50%' }} />
      <div className={`tour-card${spot ? '' : ' middle'}`} style={card} key={n}>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.text}</p>
        {n === 0 && canSpeak && <button className="sound" aria-pressed={voice.aloud} onClick={voice.toggleAloud}>{voice.aloud ? 'My voice is on' : 'Turn my voice on'}</button>}
        <div className="line">
          <span className="hint">{n + 1} of {STEPS.length}</span>
          <div className="row">
            {!last && <button className="link" onClick={done}>Skip</button>}
            {n > 0 && <button className="quiet" onClick={() => setN(n - 1)}>Back</button>}
            <button className="primary" autoFocus onClick={() => (last ? done() : setN(n + 1))}>{last ? "Let's order" : n === 0 ? 'Show me' : 'Next'}</button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
