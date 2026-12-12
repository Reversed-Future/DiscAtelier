import { useLayoutEffect, useState } from 'react';

type Frame = { scope: string; source: string; translation?: string };

// Keep the last complete live caption briefly while its successor is being
// translated. Timed subtitles instead clear when their cue expires.
export function usePairedCaption(scope: string, source: string, bilingual: boolean,
  translation: string | undefined, failed: boolean, live: boolean) {
  const [previous, setPrevious] = useState<Frame>();
  const pending = bilingual && !!source && !translation && !failed;
  useLayoutEffect(() => {
    if (!source || !live || !bilingual) {
      setPrevious(undefined);
    } else if (!pending) {
      setPrevious({ scope, source, translation });
    }
  }, [scope, source, live, bilingual, pending, translation]);
  useLayoutEffect(() => {
    if (!pending || !live) return;
    const timer = setTimeout(() => setPrevious(undefined), 1500);
    return () => clearTimeout(timer);
  }, [scope, pending, live]);
  if (pending) return live && previous?.scope === scope ? previous : undefined;
  return source ? { source, translation: bilingual ? translation : undefined } : undefined;
}
