import { useLayoutEffect, useState } from 'react';
import { invoke } from '../invoke';
import type { Snapshot } from './gateway';
import { captionPosition, frameClock } from './subtitleWindow';

// Read the player directly while captions are visible. The slower progress bar
// snapshots can arrive afterwards and must never rewind this clock.
export function useSubtitleClock(snapshot: Snapshot, enabled: boolean) {
  const {sessionId, selectedAudio, seeking, positionSeconds, paused, phase, rate} = snapshot;
  const [sample, setSample] = useState<number | null>();
  const live = enabled && !seeking && !paused && phase === 'playing';
  useLayoutEffect(() => {
    setSample(undefined);
    if (!live) return;
    const follow = frameClock();
    let disposed = false, timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const sample = await invoke<[number, number | null] | null>('subtitle_clock', {session: sessionId, trackId: selectedAudio});
        if (!disposed) setSample(follow(sample, performance.now(), rate));
      } catch {
        // Keep the last confirmed time on a transient transport failure.
      }
      if (!disposed) timer = setTimeout(read, 50);
    }
    void read();
    return () => { disposed = true; clearTimeout(timer); };
  }, [live, sessionId, selectedAudio, rate]);
  return live && sample !== undefined ? sample : captionPosition(positionSeconds, seeking);
}
