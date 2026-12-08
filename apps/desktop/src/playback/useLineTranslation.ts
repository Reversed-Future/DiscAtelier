import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';

// Keep one spare slot for the current line when the previous response is late.
export function useLineTranslation(session: string, source: string, job?: string) {
  const cache = useRef(new Map<string, string>());
  const pending = useRef(new Map<string, Promise<string>>());
  const [result, setResult] = useState<{ key: string; text?: string; error?: string }>();
  const key = JSON.stringify([session, job, source]);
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
  return source && result?.key === key ? result : undefined;
}
