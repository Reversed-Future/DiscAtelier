import { useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from './gateway';

import { keepBlock, upcoming } from './subtitleWindow';
import type { CaptionCue as Cue } from './captionTiming';
import { defaultAppearance, type CaptionAppearance } from './captionAppearance';
interface Started { id: string; bilingual: boolean; progressive: boolean; notice: string; appearance: CaptionAppearance }


export function useVideoSubtitles(snapshot: Snapshot | null, enabled: boolean) {
  const [appearance, setAppearance] = useState(defaultAppearance);
  const [progressive, setProgressive] = useState(false);
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const [pages, setPages] = useState<Map<number, Cue[]>>(new Map());
  const [notice, setNotice] = useState(''), [error, setError] = useState('');
  const session = snapshot?.sessionId, track = snapshot?.selectedAudio;
  const eligible = enabled && snapshot?.source.mediaToken === 'local-video' && ['playing', 'paused', 'buffering'].includes(snapshot.phase);
  useLayoutEffect(() => {
    setPages(new Map()); setNotice(''); setError('');
    if (!eligible || !session || track == null) return;
    let disposed = false, job: Started | undefined, timer: ReturnType<typeof setTimeout>;
    const cache = new Map<number, Cue[]>(), translated = new Set<number>();
    let translating = false;
    const retryAfter = new Map<number, number>();
    const stop = (id: string) => { void invoke('subtitle_stop', { id }).catch(() => {}); };
    async function translate(start: number, rows: Cue[]) {
      if (!job?.bilingual || translating || (retryAfter.get(start) ?? 0) > Date.now() || translated.has(start) || !rows.length) return;
      translating = true;
      try {
        const lines = await invoke<string[]>('subtitle_translate', { id: job.id, lines: rows.map(r => r.text) });
        if (!disposed && cache.get(start) === rows) {
          cache.set(start, rows.map((r, i) => ({ ...r, translation: lines[i] })));
          retryAfter.delete(start); setNotice(job.notice);
          translated.add(start); setPages(new Map(cache));
        }
      } catch (e) {
        if (!disposed && cache.get(start) === rows) {
          retryAfter.set(start, retryAfter.has(start) ? Infinity : Date.now() + 1000);
          setNotice(`此段暂时显示原文。 ${errorMessage(e)}`);
        }
      }
      finally { translating = false; }
    }
    async function tick() {
      const s = latest.current;
      if (disposed || !job || !s || s.sessionId !== session || s.selectedAudio !== track) return;
      const blocks = upcoming(s.positionSeconds, s.durationSeconds, s.paused);
      for (const old of cache.keys()) if (!keepBlock(old, s.positionSeconds)) { cache.delete(old); translated.delete(old); retryAfter.delete(old); }
      try {
        for (const start of blocks) {
          let rows = cache.get(start);
          if (!rows) {
            rows = await invoke<Cue[]>('subtitle_recognize', { id: job.id, start });
            if (disposed) return;
            if (!keepBlock(start, latest.current?.positionSeconds ?? 0)) break;
            cache.set(start, rows); setPages(new Map(cache));
            void translate(start, rows);
            break;
          }
          void translate(start, rows);
        }
      } catch (e) { if (!disposed) { setError(errorMessage(e)); stop(job.id); } return; }
      if (!disposed) timer = setTimeout(() => void tick(), 150);
    }
    void invoke<Started>('subtitle_start', { session, trackId: track }).then(value => {
      if (disposed) { stop(value.id); return; }
      job = value; setAppearance(value.appearance); setProgressive(value.progressive); setNotice(value.notice); void tick();
    }).catch(e => { if (!disposed) setError(errorMessage(e)); });
    return () => { disposed = true; clearTimeout(timer); if (job) stop(job.id); };
  }, [eligible, session, track]);
  return { pages, notice, error, appearance, eligible, progressive };
}
