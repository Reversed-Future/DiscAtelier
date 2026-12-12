import { useLayoutEffect, useRef } from 'react';
import type { LyricLine } from './lyrics';

export function useLyricAlignment(lines: LyricLine[], index: number, following: boolean) {
  const list = useRef<HTMLDivElement>(null);
  const previousLines = useRef<LyricLine[]>([]);

  useLayoutEffect(() => {
    const root = list.current;
    const disc = root?.closest('.audio-body')?.querySelector('.audio-disc');
    if (!root || !disc || !lines.length) return;

    const current = root.querySelector('[aria-current="true"] > span');
    const sameSong = previousLines.current === lines;
    previousLines.current = lines;
    let lastTarget: number | undefined;

    function align(allowMotion: boolean) {
      if (!root || !disc) return;
      const viewport = root.getBoundingClientRect();
      const circle = disc.getBoundingClientRect();
      const center = circle.top + circle.height / 2;
      // Rects are in screen CSS pixels, while scrollTop and spacer heights use local pixels.
      const zoom = Number(getComputedStyle(disc.parentElement!).zoom) || 1;
      const inset = Math.max(0, Math.min(viewport.height, center - viewport.top)) / zoom;
      // Leave enough scrollable space to align even the first and last original lines.
      root.style.setProperty('--lyric-leading-space', inset + 'px');
      root.style.setProperty('--lyric-trailing-space', (viewport.height / zoom - inset) + 'px');
      if (!following || !current) return;
      const original = current.getBoundingClientRect();
      const target = root.scrollTop + (original.top + original.height / 2 - center) / zoom;
      if (target === lastTarget) return;
      lastTarget = target;
      const smooth = allowMotion && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      root.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'instant' });
    }

    align(sameSong);
    const resize = new ResizeObserver(() => align(false));
    resize.observe(root);
    resize.observe(disc);
    if (current) resize.observe(current);
    return () => resize.disconnect();
  }, [lines, index, following]);

  return list;
}
