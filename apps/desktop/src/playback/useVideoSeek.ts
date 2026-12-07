import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { optical } from '../optical/gateway';
import type { PlaybackController } from './usePlayback';

// Show each key immediately, but send only the latest target while the
// decoder is busy. Its next snapshot can still contain the old position.
export function useVideoSeek(player: PlaybackController, blocked: boolean) {
  const seconds = useRef(2);
  const [position, setPosition] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const current = useRef(player);
  current.current = player;
  const session = player.snapshot?.sessionId;
  const title = player.snapshot?.dvdTitle;
  const generation = useRef(0);
  const sending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    void optical.settings().then(settings => {
      if (active && settings.videoSeekSeconds >= 0.1) seconds.current = settings.videoSeekSeconds;
    }).catch(() => { /* Keep the default shortcut if preferences are unavailable. */ });
    return () => { active = false; };
  }, []);

  function cancel() {
    generation.current++;
    clearTimeout(timer.current);
    pending.current = null;
    sending.current = false;
    setPosition(null);
  }
  useLayoutEffect(() => {
    cancel();
    return () => { generation.current++; clearTimeout(timer.current); };
  }, [session, title, blocked, player.active, player.snapshot?.dvdMenu]);

  useLayoutEffect(() => {
    const s = player.snapshot;
    if (position === null || !s || sending.current || s.seeking) return;
    if (Math.abs(s.positionSeconds - position) < 0.75 &&
        (s.positionSeconds !== origin.current || s.positionSeconds === position)) cancel();
  }, [player.snapshot, position, player.busy]);

  async function send() {
    const id = generation.current;
    sending.current = true;
    while (pending.current !== null) {
      const target = pending.current;
      origin.current = current.current.snapshot?.positionSeconds ?? null;
      const ok = await current.current.control({ action: 'seek', seconds: target });
      if (generation.current !== id) return;
      if (!ok) { cancel(); return; }
      if (pending.current === target) break;
    }
    sending.current = false;
    timer.current = setTimeout(cancel, 2500);
  }

  function step(key: string) {
    const s = player.snapshot;
    if (blocked || !player.active || !s?.seekable || s.dvdMenu || !s.durationSeconds ||
        s.phase === 'stopping' || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false;
    if (player.busy && !sending.current) return true;
    const base = pending.current ?? s.positionSeconds;
    const target = Math.min(s.durationSeconds, Math.max(0, base + (key === 'ArrowRight' ? 1 : -1) * seconds.current));
    if (target === base) return true;
    clearTimeout(timer.current);
    pending.current = target;
    setPosition(target);
    if (!sending.current) void send();
    return true;
  }
  return { position, step, cancel };
}
