import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Stage, StageState, View } from './three/stage.ts';

interface World { show: (state: StageState) => void; onTap: (fn: (() => void) | null) => void; stage: Stage | null; failed: boolean; view: View }
const WorldContext = createContext<World | null>(null);

/** One 3D canvas behind every page, so moving between pages is a camera move, not a reload. */
export function WorldProvider({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const tap = useRef<(() => void) | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>('route');
  const [state, show] = useState<StageState>({ place: 'door', mood: 'idle', dishes: [], trip: null });
  useEffect(() => {
    let live: Stage | null = null;
    let gone = false;
    import('./three/stage.ts').then(({ createStage }) => {
      if (gone || !host.current) return;
      live = createStage(host.current, setView);
      setStage(live);
    }).catch(() => setFailed(true));
    return () => { gone = true; live?.dispose(); setStage(null); };
  }, []);
  useEffect(() => { stage?.update(state); }, [stage, state]);
  const world = useMemo(() => ({ show, onTap: (fn: (() => void) | null) => { tap.current = fn; }, stage, failed, view }), [stage, failed, view]);
  return (
    <WorldContext value={world}>
      <div className={`world${failed ? ' flat' : ''}${state.trip ? ' map' : ''}`} aria-hidden="true">
        <div ref={host} className="canvas" onClick={() => { if (!state.trip) { stage?.wave(); tap.current?.(); } }} />
      </div>
      {children}
    </WorldContext>
  );
}
export const useWorld = () => useContext(WorldContext)!;
