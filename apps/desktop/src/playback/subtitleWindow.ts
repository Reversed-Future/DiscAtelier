// Keep the current block, one minute of rewind and a 48 s lookahead.
// Values are keyed by media time. Never shift late results to the live cursor.
export const WINDOW = 12;
export const blockAt = (seconds: number) => Math.floor(seconds / WINDOW) * WINDOW;

export function upcoming(position: number, duration: number | null | undefined, paused: boolean) {
  const start = blockAt(position);
  return Array.from({ length: paused ? 2 : 5 }, (_, i) => start + i * WINDOW)
    .filter(t => duration == null || t < duration);
}

export function keepBlock(start: number, position: number) {
  const delta = start - blockAt(position);
  return delta >= -5 * WINDOW && delta <= 4 * WINDOW;
}

// A missing sample denotes a seek or a stale session.
export function captionPosition(sample: number | null, seeking: boolean) {
  return !seeking && sample !== null && Number.isFinite(sample) && sample >= 0 ? sample : null;
}

// VLC reports media time less frequently than it presents frames. Only bridge
// short gaps with observed render progress. Never run on a free-running timer.
export function frameClock() {
  let anchor = -1, previous = -1, lastRead = 0, elapsed = 0, tracking = false;
  return (sample: [number, number | null] | null, now: number, rate: number) => {
    const time = captionPosition(sample?.[0] ?? null, false);
    const frames = sample?.[1] ?? null;
    if (time === null || frames === null) {
      anchor = previous = -1;
      tracking = false;
      elapsed = 0;
      return time;
    }
    const interval = (now - lastRead) / 1000;
    if (time !== anchor || frames < previous || interval > 0.2) {
      tracking = anchor >= 0 && time > anchor && time - anchor <= 0.6 * rate
        && frames >= previous && interval <= 0.2;
      elapsed = tracking ? Math.max(0, anchor + elapsed - time) : 0;
      anchor = time;
    } else if (tracking && frames > previous) {
      elapsed = Math.min(0.18 * Math.min(rate, 1), elapsed + interval * rate);
    }
    previous = frames;
    lastRead = now;
    return time + elapsed;
  };
}
