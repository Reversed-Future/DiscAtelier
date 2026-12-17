import { useLayoutEffect, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';
import { lyricTimeMs, type Clock } from './lyricClock';
import { wordFill, type LyricWord } from './lyricWords';
import type { Snapshot } from './gateway';

// The scroll target can lead the audio by 150 ms. Only paint the actual cue.
// A new playback sample restarts interpolation after a stalled clock.
export function useWordHighlight(list: RefObject<HTMLDivElement | null>, clock: RefObject<Clock | null>,
  words: LyricWord[] | undefined, snapshot: Snapshot | null, offsetMs: number, frozen: boolean) {
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const anchor = clock.current;
    if (!anchor || frozen || !words) return;
    const spans = list.current?.querySelectorAll<HTMLElement>('.lyric-line[aria-current="true"] .lyric-word');
    if (!spans || spans.length !== words.length) return;
    let frame = 0;
    let last = -Infinity;
    const fills: number[] = [];
    const paint = () => {
      const time = lyricTimeMs(anchor, performance.now());
      if (time === last) return;
      last = time;
      let pending = false;
      words.forEach((word, i) => {
        const fill = wordFill(word, time, !!reduced);
        if (fill < 1) pending = true;
        if (fill === fills[i]) return;
        spans[i].style.setProperty('--sung', fill * 100 + '%');
        fills[i] = fill;
      });
      if (pending && anchor.rate) frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [list, clock, words, snapshot, offsetMs, frozen, reduced]);
}
