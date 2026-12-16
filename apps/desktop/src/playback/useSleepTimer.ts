import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import { isActive, playback, type Snapshot } from './gateway';

type Plan = { mode: 'off' | 'track' | 'album' } | { mode: 'countdown'; deadline: number };
export function useSleepTimer(snapshot: Snapshot | null, finish: (id: string) => void, report: (message: string) => void) {
  const [plan, setPlan] = useState<Plan>({ mode: 'off' });
  const current = useRef(plan);
  const version = useRef(0);
  function update(next: Plan) {
    current.current = next;
    setPlan(next);
  }
  async function choose(choice: 'off' | 'track' | 'album' | number) {
    const turn = ++version.current;
    const timed = typeof choice === 'number';
    if (!timed) update({ mode: choice });
    try {
      const deadline = await invoke<number | null>('music_sleep', { minutes: timed ? choice : null });
      if (turn === version.current && timed && deadline != null) update({ mode: 'countdown', deadline });
    } catch (cause) { if (turn === version.current) report(errorMessage(cause)); }
  }
  function complete(id: string) {
    void choose('off');
    finish(id);
  }
  const id = snapshot?.sessionId;
  const phase = snapshot?.phase;
  useEffect(() => {
    if (!snapshot || plan.mode === 'off') return;
    const { source } = snapshot;
    const music = source.mediaToken === 'local-audio' || source.playlist.startsWith('netease-song:') || source.playlist.startsWith('cd-track:');
    if (!music || (!isActive(phase) && phase !== 'ended')) {
      if (music && phase === 'stopped' && plan.mode === 'countdown' && Date.now() >= plan.deadline) finish(snapshot.sessionId);
      void choose('off');
      return;
    }
    if (plan.mode !== 'countdown') return;
    // Cross-check the native deadline when the view wakes up or a new session starts.
    const timer = setTimeout(() => {
      if (current.current !== plan) return;
      if (phase === 'ended') { complete(snapshot.sessionId); return; }
      void playback.snapshot().then(async value => {
        if (current.current !== plan || value?.sessionId !== snapshot.sessionId) return;
        if (isActive(value.phase) && value.phase !== 'stopping') await playback.control(value.sessionId, { action: 'stop' });
        if (current.current === plan) complete(value.sessionId);
      }).catch(cause => report(errorMessage(cause)));
    }, Math.max(0, plan.deadline - Date.now() + 500));
    return () => clearTimeout(timer);
  }, [id, phase, plan]);
  return { plan, planRef: current, choose, complete };
}
export type SleepTimer = ReturnType<typeof useSleepTimer>;
