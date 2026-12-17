import { useCallback, useLayoutEffect, useRef } from 'react';

const turnMs = 12_000;

// The rotor outlives artwork changes. Only touch its speed during a ramp;
// the compositor handles steady rotation and holds the angle at zero speed.
export function useDiscRotation(spinning: boolean) {
  const position = useRef(0);
  const target = useRef(spinning);
  const update = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    target.current = spinning;
    update.current?.();
  }, [spinning]);

  return useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const rotor = node.animate(
      [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
      { duration: turnMs, iterations: Infinity },
    );
    rotor.playbackRate = 0;
    rotor.currentTime = position.current;
    let frame = 0;
    function changeSpeed() {
      cancelAnimationFrame(frame);
      const from = rotor.playbackRate;
      const to = target.current && !reduced.matches ? 1 : 0;
      if (reduced.matches || from === to) {
        rotor.playbackRate = to;
        return;
      }
      const start = performance.now();
      const duration = (to ? 850 : 680) * Math.abs(to - from);
      function ramp(now: number) {
        const t = Math.min(1, Math.max(0, (now - start) / duration));
        rotor.playbackRate = from + (to - from) * t * t * (3 - 2 * t);
        if (t < 1) frame = requestAnimationFrame(ramp);
      }
      frame = requestAnimationFrame(ramp);
    }
    update.current = changeSpeed;
    reduced.addEventListener('change', changeSpeed);
    changeSpeed();
    return () => {
      update.current = null;
      reduced.removeEventListener('change', changeSpeed);
      cancelAnimationFrame(frame);
      position.current = Number(rotor.currentTime) % turnMs;
      rotor.cancel();
    };
  }, []);
}
