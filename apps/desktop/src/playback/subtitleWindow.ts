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

// Interpolate between VLC clock samples, never between rendered RIFE frames.
// Coarse or repeated samples cannot advance captions while video is parked.
export function captionPosition(sample: number, elapsedMs: number, rate: number, running: boolean) {
  return sample + (running ? Math.min(350, Math.max(0, elapsedMs)) * rate / 1000 : 0);
}
