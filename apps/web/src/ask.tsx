import { useEffect, useState } from 'react';
import { inr } from './cart.tsx';
import { genie } from './genie.tsx';
import { Photo } from './photo.tsx';

export type MenuStart = { id: string; name: string } | { cuisine: string } | null;

interface Choice { label: string; words: string; dish?: string }
const TASTES: Choice[] = [
  { label: 'Spicy', words: 'Something spicy', dish: 'Kadai Paneer' }, { label: 'Mild', words: 'Something mild', dish: 'Idli Sambar' },
  { label: 'Sweet', words: 'A dessert', dish: 'Gulab Jamun' }, { label: 'South Indian', words: 'Something South Indian', dish: 'Masala Dosa' },
  { label: 'Chinese', words: 'Something Chinese', dish: 'Veg Hakka Noodles' }, { label: 'North Indian', words: 'Something North Indian', dish: 'Dal Makhani' },
];
const TIMES: Choice[] = [{ label: 'Within 30 minutes', words: 'that arrives in 30 minutes' }, { label: 'Within 45 minutes', words: 'that arrives in 45 minutes' }, { label: 'No hurry', words: '' }];

/** Genie asks, the customer taps. The answers become an ordinary message, shown while it is being written. */
export function Ask({ city, budget, auto, busy, aloud, speak, onSay }: { city: string; budget: number; auto: boolean; busy: boolean; aloud: boolean; speak: (text: string) => void; onSay: (text: string) => void }) {
  const [said, setSaid] = useState<string[]>([]);
  const step = said.length;
  const money: Choice[] = [...[200, 300, 500].filter((n) => n < budget).map((n) => ({ label: `Under ${inr(n)}`, words: `under ₹${n}` })), { label: `My usual, up to ${inr(budget)}`, words: '' }];
  const questions = [
    { ask: 'What would you like to eat?', note: `Pick a taste. I will search every open restaurant in ${city} for you.`, choices: TASTES },
    { ask: 'How much would you like to spend?', note: 'I never go above this without asking you.', choices: money },
    { ask: 'How soon do you want it?', note: auto ? 'Then I order it by myself and follow it to your door.' : 'Then I show you the bill. After your yes, the rest happens by itself.', choices: TIMES },
  ];
  const q = questions[Math.min(step, 2)]!;
  const line = `${q.ask} ${q.note}`;
  useEffect(() => {
    genie.grade([0, 1, 3][step] ?? 0);
    if (step > 0 && aloud) speak(line); else genie.say(line);
    if (step > 0) genie.move('nod');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per question
  }, [step]);
  const sentence = said.filter(Boolean).join(' ');
  const pick = (words: string) => {
    if (step < 2) return setSaid([...said, words]);
    setSaid([]);
    onSay([...said, words].filter(Boolean).join(' '));
  };
  return (
    <section className="ask" aria-label="Genie asks">
      <div className="asked" key={step} aria-live="polite"><h2>{q.ask}</h2><p>{q.note}</p></div>
      <ul className="answers">
        {q.choices.map((c) => <li key={c.label}><button disabled={busy} onClick={() => pick(c.words)}>{c.dish && <Photo name={c.dish} />}{c.label}</button></li>)}
      </ul>
      {step > 0 && <p className="so-far"><span>“{sentence} …”</span><button className="link" onClick={() => setSaid(said.slice(0, -1))}>Back</button></p>}
    </section>
  );
}
