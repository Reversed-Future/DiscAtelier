import { useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from './gateway';

import type { SmartCaptions } from './concert/useConcertLyrics';
import { keepBlock, upcoming, WINDOW } from './subtitleWindow';
import type { CaptionCue as Cue } from './captionTiming';
import { defaultAppearance, type CaptionAppearance } from './captionAppearance';
interface Started { id: string; bilingual: boolean; progressive: boolean; notice: string; appearance: CaptionAppearance }


export function useVideoSubtitles(snapshot: Snapshot | null, enabled: boolean, smart?: SmartCaptions) {
  const lyrics = useRef(smart);
  lyrics.current = smart;
  const [translationJob,setTranslationJob]=useState<string>();
  const [appearance, setAppearance] = useState(defaultAppearance);
  const [progressive, setProgressive] = useState(false);
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const [pages, setPages] = useState<Map<number, Cue[]>>(new Map());
  const [notice, setNotice] = useState(''), [error, setError] = useState('');
  const session = snapshot?.sessionId, track = snapshot?.selectedAudio;
  const eligible = enabled && snapshot?.source.mediaToken === 'local-video' && ['playing', 'paused', 'buffering'].includes(snapshot.phase);
  useLayoutEffect(() => {
    setTranslationJob(undefined);
    setPages(new Map()); setNotice(''); setError('');
    if (!eligible || !session || track == null) return;
    let disposed = false, job: Started | undefined, timer: ReturnType<typeof setTimeout>;
    const cache = new Map<number, Cue[]>(), translated = new Map<number,Map<Cue,string>>();
    // Recognition may run ahead of translation. Only publish complete pairs
    // to the playback clock, or the original after the final failed attempt.
    const visible = new Map<number, Cue[]>();
    function publish(start: number, rows: Cue[]) {
      visible.set(start, rows);
      setPages(new Map(visible));
    }
    let translating = false;
    const retryAfter = new Map<number, number>();
    const stop = (id: string) => { void invoke('subtitle_stop', { id }).catch(() => {}); };
    async function translate(start: number, rows: Cue[]) {
      if (!job?.bilingual || translating || (retryAfter.get(start) ?? 0) > Date.now() || !rows.length) return;
      translating = true;
      try {
        const complete=translated.get(start) ?? new Map<Cue,string>();
        const dialogue=rows.filter(row=>!complete.has(row) && !lyrics.current?.at((row.start+row.end)/2));
        if(!dialogue.length) return;
        const lines = await invoke<string[]>('subtitle_translate', { id: job.id, lines: dialogue.map(r => r.text) });
        if (!disposed && cache.get(start) === rows) {
          retryAfter.delete(start); setNotice(job.notice);
          dialogue.forEach((row,i)=>complete.set(row,lines[i]));
          translated.set(start,complete);
          publish(start,rows.filter(row=>complete.has(row)).map(row=>({...row,translation:complete.get(row)})));
        }
      } catch (e) {
        if (!disposed && cache.get(start) === rows) {
          if (retryAfter.has(start)) {
            retryAfter.set(start, Infinity);
            setNotice(`此段暂时显示原文。 ${errorMessage(e)}`);
            publish(start, rows.map(row=>({...row,translation:translated.get(start)?.get(row)})));
          } else {
            retryAfter.set(start, Date.now() + 1000);
          }
        }
      }
      finally { translating = false; }
    }
    async function tick() {
      const s = latest.current;
      if (disposed || !job || !s || s.sessionId !== session || s.selectedAudio !== track) return;
      const blocks = upcoming(s.positionSeconds, s.durationSeconds, s.paused);
      for (const old of cache.keys()) if (!keepBlock(old, s.positionSeconds)) { cache.delete(old); visible.delete(old); translated.delete(old); retryAfter.delete(old); }
      try {
        for (const start of blocks) {
          if (lyrics.current?.covers(start, start+WINDOW)) continue;
          let rows = cache.get(start);
          if (!rows) {
            rows = await invoke<Cue[]>('subtitle_recognize', { id: job.id, start });
            if (disposed) return;
            if (!keepBlock(start, latest.current?.positionSeconds ?? 0)) break;
            cache.set(start, rows);
            lyrics.current?.observe(rows);
            publish(start, job.bilingual ? [] : rows);
            void translate(start, rows);
            break;
          }
          lyrics.current?.observe(rows);
          void translate(start, rows);
        }
      } catch (e) { if (!disposed) { setError(errorMessage(e)); stop(job.id); } return; }
      if (!disposed) timer = setTimeout(() => void tick(), 150);
    }
    void invoke<Started>('subtitle_start', { session, trackId: track }).then(value => {
      if (disposed) { stop(value.id); return; }
      if(value.bilingual) setTranslationJob(value.id);
      job = value; setAppearance(value.appearance); setProgressive(value.progressive); setNotice(value.notice); void tick();
    }).catch(e => { if (!disposed) setError(errorMessage(e)); });
    return () => { disposed = true; clearTimeout(timer); if (job) stop(job.id); };
  }, [eligible, session, track, !!smart]);
  return { pages, notice, error, appearance, eligible, progressive, translationJob };
}
