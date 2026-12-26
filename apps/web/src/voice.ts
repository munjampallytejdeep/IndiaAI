/**
 * Optional voice, using what the browser already has. Speech only ever fills the message box:
 * the customer reads it and presses Send, so nothing heard can order or approve by itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { genie } from './genie.tsx';

interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type Win = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const Recogniser = (window as Win).SpeechRecognition ?? (window as Win).webkitSpeechRecognition;
export const canListen = Boolean(Recogniser);
export const canSpeak = 'speechSynthesis' in window;

/** An Indian voice if there is one, and a man's voice to match Genie where the browser names one. */
function pickVoice() {
  const all = speechSynthesis.getVoices();
  const indian = all.filter((v) => /^en[-_]IN/i.test(v.lang));
  return indian.find((v) => /prabhat|ravi|(^|[^e])male/i.test(v.name)) ?? indian[0] ?? null;
}

export function useVoice(onWords: (text: string) => void) {
  const [aloud, setAloud] = useState(false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState('');
  const active = useRef<Recognition | null>(null);

  const speak = useCallback((text: string) => {
    if (!canSpeak) return;
    // Never listen to our own voice.
    const r = active.current;
    active.current = null;
    r?.abort();
    speechSynthesis.cancel();
    const line = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, '$1 rupees').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'shown on screen'));
    line.lang = 'en-IN';
    line.voice = pickVoice();
    // The lips follow the real voice.
    line.onstart = () => genie.say(line.text);
    line.onboundary = (e) => genie.at(e.charIndex);
    line.onend = () => genie.quiet();
    speechSynthesis.speak(line);
  }, []);
  /** A new message starts: drop late words from the microphone and stop talking. */
  const hush = () => { const r = active.current; active.current = null; r?.abort(); setListening(false); if (canSpeak) speechSynthesis.cancel(); genie.quiet(); };
  const toggleAloud = () => {
    if (aloud) { speechSynthesis.cancel(); genie.quiet(); }
    else speak('Now you can hear me.');
    setAloud(!aloud);
  };
  const toggleListening = () => {
    if (active.current) return active.current.stop();
    if (!Recogniser) return;
    if (canSpeak) speechSynthesis.cancel();
    setProblem('');
    const r = new Recogniser();
    r.lang = 'en-IN';
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => active.current === r && onWords(Array.from(e.results, (x) => x[0]!.transcript).join(' ').trim());
    r.onerror = (e) => {
      if (e.error === 'aborted') return;
      setProblem(e.error === 'not-allowed' ? 'Microphone access is blocked. Allow it in your browser, or type instead.' : "I couldn't hear that. Try again, or type instead.");
    };
    r.onend = () => { if (active.current === r) active.current = null; setListening(false); };
    active.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      active.current = null;
      setProblem('Voice input is not available right now. Please type instead.');
    }
  };
  useEffect(() => () => { active.current?.abort(); if (canSpeak) speechSynthesis.cancel(); }, []);
  return { aloud, toggleAloud, hush, speak, listening, toggleListening, problem };
}
