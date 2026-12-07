import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from '../playback/gateway';

export interface Options {
  enabled: boolean;
  mode: string;
  factor: number;
  height: number;
  adaptive: boolean;
  cuts: boolean;
  duplicates: boolean;
  flash: boolean;
  hold: boolean;
}
interface Status { preferences: Options; remembered: boolean; installed: boolean; canRestore: boolean; runtime: boolean; externalVlc: boolean }

// Serialize writes across rapid changes and component exits. Responses from
// previous views may finish, but cannot replace a newer draft.
let temporary: { sessionId:string; preferences:Options } | undefined;
let pending: Promise<unknown> = Promise.resolve();
export function useEnhancement(video?: Snapshot) {
  const [data, setData] = useState<Status>();
  const [error, setError] = useState('');
  const revision = useRef(0);
  const draft = useRef<Status | undefined>(undefined);
  const copyId = video?.source.mountPoint ?? null;
  const sessionId = video?.sessionId ?? null;
  async function refresh() {
    const ticket = ++revision.current;
    try {
      await pending;
      const next = await invoke<Status>('enhancement_settings', { copyId });
      if (revision.current === ticket) {
        if (sessionId && temporary?.sessionId === sessionId && !next.remembered) {
          next.preferences = temporary.preferences;
        }
        draft.current = next;
        setData(next);
        setError('');
      }
    } catch (cause) { if (revision.current === ticket) setError(errorMessage(cause)); }
  }
  useEffect(() => {
    void refresh();
    return () => { ++revision.current; };
  }, [sessionId, copyId]);
  function change(update: Partial<Options>, remember = draft.current?.remembered ?? false) {
    const current = draft.current;
    if (!current) return;
    const ticket = ++revision.current;
    const preferences = { ...current.preferences, ...update };
    const next = { ...current, preferences, remembered: remember };
    setError('');
    draft.current = next;
    setData(next);
    pending = pending.then(() => invoke<Options>('enhancement_save', { sessionId, preferences, remember }))
      .then(saved => {
        temporary = sessionId && !remember ? { sessionId, preferences:saved } : undefined;
        if (revision.current !== ticket) return;
        draft.current = { ...next, preferences: saved };
        setData(draft.current);
      }).catch(cause => {
        if (revision.current === ticket) {
          draft.current = current;
          setData(current);
          setError(errorMessage(cause));
        }
      });
  }
  const [switching, setSwitching] = useState(false);
  const switchingRef = useRef(false);
  async function switchEngine() {
    if (!sessionId || switchingRef.current) return;
    switchingRef.current = true;
    setSwitching(true);
    setError('');
    try {
      await pending;
      const preferences = draft.current?.preferences;
      if (!preferences) return;
      await invoke('enhancement_switch_vlc', { sessionId, preferences });
      await refresh();
    } catch (cause) {
      await refresh();
      setError(errorMessage(cause));
    } finally {
      switchingRef.current = false;
      setSwitching(false);
    }
  }
  return { data, change, error, refresh, setError, switching, switchEngine };
}

interface Metrics { values: number[]; fps: number | null; sourceFps:number | null }
export const fixedTargets = [30,60,120] as const;
export function rateLabel(code:number) {
  const fixed = fixedTargets[code - 5];
  return fixed ? '目标 ' + fixed + ' FPS' : code + ' 倍';
}
export function useMetrics(visible: boolean, sessionId: string | null = null) {
  const [{ values, fps, sourceFps }, set] = useState<Metrics>({ values:[0,0,0,0,0], fps:null, sourceFps:null });
  useEffect(() => {
    if (!visible) {
      set(previous => previous.fps === null ? previous : { ...previous, fps:null, sourceFps:null });
      return;
    }
    set({values:[0,0,0,0,0], fps:null, sourceFps:null});
    let cancelled = false;
    let timer: number;
    async function read() {
      try {
        const result = await invoke<Metrics>('enhancement_metrics', { sessionId });
        if (!cancelled) set(result);
      } catch { if (!cancelled) set({ values:[4,0,0,0,0], fps:null, sourceFps:null }); }
      if (!cancelled) timer = window.setTimeout(read, 700);
    }
    void read();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [visible, sessionId]);
  const [word, generated, missed, protectedPairs, us] = values;
  const phase = word & 255;
  const description = ['未运行', '正在加载模型', '插帧中', '原帧播放', '推理组件不可用'][phase];
  const rate = (word >> 8) & 7;
  return { phase, fps, sourceFps, generated, missed, protectedPairs, ms: us / 1000,
    label: phase === 2 ? 'RIFE v4.6 · ' + (word >> 12) + 'p · ' + rateLabel(rate) : description };
}
