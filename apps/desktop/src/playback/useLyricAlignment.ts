import { useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import type { LyricLine } from './lyrics';
import { lyricScrollMs, type LyricCue } from './lyricClock';

export function useLyricAlignment(lines: LyricLine[], cue: LyricCue | null, following: boolean) {
  const list = useRef<HTMLDivElement>(null);
  const positioned = useRef<LyricLine[] | null>(null);
  const reduced = useReducedMotion();
  // Visual emphasis follows the moving line. aria-current stays on the audio clock.
  const index = reduced ? cue?.index : cue?.target;

  useLayoutEffect(() => {
    const root = list.current;
    const disc = root?.closest('.audio-body')?.querySelector('.audio-disc');
    if (!root || !disc || !lines.length || index === undefined) return;

    root.style.setProperty('--lyric-scroll-duration', lyricScrollMs + 'ms');
    const rows = root.querySelector('.lyric-rows');
    const current = rows?.children[index]?.querySelector('span');
    let frame = 0;

    function destination() {
      if (!root || !disc) return 0;
      const viewport = root.getBoundingClientRect();
      const circle = disc.getBoundingClientRect();
      const center = circle.top + circle.height / 2;
      // Rects are in screen CSS pixels, while scrollTop and spacer heights use local pixels.
      const zoom = Number(getComputedStyle(disc.parentElement!).zoom) || 1;
      const inset = Math.max(0, Math.min(viewport.height, center - viewport.top)) / zoom;
      // Leave enough scrollable space to align even the first and last original lines.
      root.style.setProperty('--lyric-leading-space', inset + 'px');
      root.style.setProperty('--lyric-trailing-space', (viewport.height / zoom - inset) + 'px');
      const original = current?.getBoundingClientRect();
      return original ? root.scrollTop + (original.top + original.height / 2 - center) / zoom : 0;
    }

    // Keep the same remaining distance during a cue change, even when all
    // preceding translations expand or collapse partway through the scroll.
    let target = destination();
    let remaining = 0;
    if (following) {
      const distance = target - root.scrollTop;
      const initial = positioned.current !== lines;
      positioned.current = lines;
      if (!initial && !reduced && Math.abs(distance) >= 1) remaining = distance;
      else root.scrollTop = target;
    }
    if (remaining) {
      const distance = remaining;
      // A background window can miss the entire lead-in. Animate the distance
      // still on screen instead of jumping to an expired wall-clock deadline.
      let last = performance.now();
      let elapsed = 0;
      const move = () => {
        const now = performance.now();
        elapsed += Math.min(25, now - last);
        last = now;
        const t = Math.min(1, elapsed / lyricScrollMs);
        remaining = distance * (1 - t * t * (3 - 2 * t));
        root.scrollTop = target - remaining;
        if (t < 1) frame = requestAnimationFrame(move);
      };
      frame = requestAnimationFrame(move);
    }

    const resize = new ResizeObserver(() => {
      target = destination();
      if (following) root.scrollTop = target - remaining;
    });
    resize.observe(root);
    if (rows) resize.observe(rows);
    resize.observe(disc);
    if (current) resize.observe(current);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [lines, index, following, reduced]);

  return { list, target: index };
}
