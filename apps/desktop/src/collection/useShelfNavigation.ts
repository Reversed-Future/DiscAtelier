import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';
import type { LibraryCopy } from '../library/types';
import { createShelfWheelReader } from './shelfWheel';

export function useShelfNavigation(root: RefObject<HTMLDivElement | null>, items: LibraryCopy[], index: number, select: (id: string) => void) {
  const currentIndex = useEffectEvent(() => index);
  const move = useEffectEvent((position: number, focus: boolean) => {
    const item = items[position];
    if (!item) return;
    if (focus) root.current?.querySelector<HTMLButtonElement>(`[data-collection-id="${CSS.escape(item.id)}"]`)?.focus({ preventScroll: true });
    select(item.id);
  });
  const resetOnSelection = useRef<((position: number) => void) | null>(null);

  useLayoutEffect(() => {
    const shelf = root.current;
    if (!shelf) return;
    const blocked = () => shelf.closest('[inert]') || document.querySelector('dialog[open], :popover-open');
    const clamp = (value: number) => Math.max(0, Math.min(items.length - 1, value));
    const readWheel = createShelfWheelReader();
    let position = currentIndex(), destination = position, frame = 0;
    let visual = position, lastFrame = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const endWheelMotion = () => {
      delete shelf.dataset.wheeling;
      shelf.style.removeProperty('--shelf-position');
    };
    function reset() {
      cancelAnimationFrame(frame);
      endWheelMotion();
      frame = 0;
      visual = position = destination = currentIndex();
    }
    resetOnSelection.current = selected => {
      if (selected !== position) reset();
    };
    const advance = (now: number) => {
      frame = 0;
      if (blocked()) { reset(); return; }
      const elapsed = Math.max(1, Math.min(50, now - lastFrame));
      lastFrame = now;
      const remaining = destination - visual;
      // Ease one continuous centre position towards the latest destination.
      // Limit travel per frame to the strip of covers already mounted.
      const travel = Math.min(1, Math.abs(remaining) * -Math.expm1(-elapsed / 48));
      visual = reduced.matches || Math.abs(remaining) < 0.006
        ? destination : visual + Math.sign(remaining) * travel;
      shelf.dataset.wheeling = 'true';
      shelf.style.setProperty('--shelf-position', String(visual));
      if (position !== Math.round(visual)) {
        position = Math.round(visual);
        move(position, !!document.activeElement?.closest('.record-sleeve'));
      }
      if (visual !== destination) frame = requestAnimationFrame(advance);
      else endWheelMotion();
    };
    function keydown(event: KeyboardEvent) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || blocked()) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !(target === document.body || target === shelf || target.closest('.record-sleeve, .categories button'))) return;
      event.preventDefault();
      reset();
      visual = position = destination = clamp(position + (event.key === 'ArrowRight' ? 1 : -1));
      move(position, true);
    }
    function wheel(event: WheelEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || blocked() || !(event.deltaX || event.deltaY)) return;
      event.preventDefault();
      const steps = readWheel(event);
      if (!steps) return;
      destination = clamp(destination + steps);
      if (!frame && visual !== destination) {
        lastFrame = performance.now();
        frame = requestAnimationFrame(advance);
      }
    }
    document.addEventListener('keydown', keydown);
    shelf.addEventListener('wheel', wheel, { passive: false });
    shelf.addEventListener('pointerdown', reset);
    return () => {
      resetOnSelection.current = null;
      cancelAnimationFrame(frame);
      endWheelMotion();
      document.removeEventListener('keydown', keydown);
      shelf.removeEventListener('wheel', wheel);
      shelf.removeEventListener('pointerdown', reset);
    };
  }, [root, items]);

  useLayoutEffect(() => { resetOnSelection.current?.(index); }, [index]);
}
