import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';

// Keep one spare slot for the current line when the previous response is late.
export function useLineTranslation(session: string, source: string, job?: string, upcoming = '') {
  const cache = useRef(new Map<string, string>());
  const pending = useRef(new Map<string, Promise<string>>());
  const [result, setResult] = useState<{ key: string; text?: string; error?: string }>();
  const key = JSON.stringify([session, job, source]);
  // Warm one upcoming untranslated lyric. Reuse the request when the clock
  // reaches it. As with dialogue, failed requests never replace a newer line.
  useEffect(() => {
    if (!job || !upcoming || upcoming === source) return;
    const next = JSON.stringify([session, job, upcoming]);
    const requests = pending.current;
    if (cache.current.has(next) || requests.has(next) || requests.size >= 2) return;
    const request = invoke<string[]>('subtitle_translate', {id:job, lines:[upcoming]})
      .then(lines => lines[0]).finally(() => requests.delete(next));
    requests.set(next,request);
    void request.then(text => {
      if(cache.current.size >= 128) cache.current.clear();
      cache.current.set(next,text);
    }).catch(()=>{});
  }, [session, job, source, upcoming]);
  useEffect(() => {
    if (!source) { setResult(undefined); return; }
    let active = true, timer: ReturnType<typeof setTimeout>, attempts = 0;
    const run = async () => {
      if (!active) return;
      const cached = cache.current.get(key);
      if (cached) { setResult({ key, text: cached }); return; }
      const requests = pending.current;
      let request = requests.get(key);
      if (!request) {
        if (requests.size >= 2) { timer = setTimeout(run, 100); return; }
        request = (job
          ? invoke<string[]>('subtitle_translate', { id: job, lines: [source] }).then(lines => lines[0])
          : invoke<string>('subtitle_text_translation', { session, text: source }))
          .finally(() => requests.delete(key));
        requests.set(key, request);
      }
      try {
        const text = await request;
        if (!active) return;
        if (cache.current.size >= 128) cache.current.clear();
        cache.current.set(key, text);
        setResult({ key, text });
      } catch (e) {
        if (!active) return;
        if (++attempts < 2) timer = setTimeout(run, 650);
        else setResult({ key, error: errorMessage(e) });
      }
    };
    void run();
    return () => { active = false; clearTimeout(timer); };
  }, [key, session, source, job]);
  const cached = source && cache.current.get(key);
  return cached ? {key,text:cached} : source && result?.key === key ? result : undefined;
}
