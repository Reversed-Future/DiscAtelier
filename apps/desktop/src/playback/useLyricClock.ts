import { useLayoutEffect, useRef, useState } from 'react';
import type { Snapshot } from './gateway';
import type { LyricLine } from './lyrics';
import { followLyricCue, lyricFrame, sampleLyricClock, type LyricCue } from './lyricClock';

export function useLyricClock(lines: LyricLine[], snapshot: Snapshot | null, frozen: boolean, offsetMs: number) {
  const clock = useRef<ReturnType<typeof sampleLyricClock> | null>(null);
  const [cue, setCue] = useState<LyricCue | null>(null);
  useLayoutEffect(() => {
    if (frozen || !snapshot || !lines.length) {
      clock.current = null;
      return;
    }
    const previous = clock.current;
    const anchor = sampleLyricClock(previous, snapshot, performance.now(), Date.now(), offsetMs);
    clock.current = anchor;
    let timer: number | undefined;
    function schedule() {
      const next = lyricFrame(lines, anchor, performance.now());
      setCue(old => followLyricCue(old, next, previous, anchor));
      if (next.wake) timer = window.setTimeout(schedule, Math.max(1, Math.ceil(next.wake - performance.now())));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [lines, snapshot, frozen, offsetMs]);
  return { cue, clock };
}
