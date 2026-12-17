import type { Snapshot } from './gateway';
import { activeLyric, type LyricLine } from './lyrics.ts';

type Sample = Pick<Snapshot, 'sessionId' | 'positionSeconds' | 'updatedAt' | 'rate' | 'phase' | 'paused' | 'seeking'>;
export interface Clock {
  session: string;
  offsetMs: number;
  published: number;
  sample: number;
  position: number;
  at: number;
  rate: number;
}

// Stop extrapolating after two missed playback polls.
const horizon = 800;
export const lyricScrollMs = 150;

function positionAt(clock: Clock, now: number) {
  return clock.position + Math.min(horizon, Math.max(0, now - clock.at)) * clock.rate / 1000;
}

export function sampleLyricClock(previous: Clock | null, sample: Sample, now: number, wallTime: number, offsetMs = 0): Clock {
  const { sessionId: session, positionSeconds: position, phase, paused, seeking, updatedAt } = sample;
  const rate = phase === 'playing' && !paused && !seeking && position > 0 ? sample.rate : 0;
  const published = Date.parse(updatedAt);
  const age = Number.isFinite(published) ? Math.max(0, wallTime - published) : 0;
  const at = now - age;
  if (previous?.session === session && published < previous.published) {
    return previous.offsetMs === offsetMs ? previous : { ...previous, offsetMs };
  }
  const clock = { session, offsetMs, published, sample: position, position, at, rate };
  if (!rate || previous?.session !== session || previous.rate !== rate || position < previous.sample) return clock;
  // A repeated VLC position (including volume changes) must not restart the clock.
  if (position === previous.sample) return { ...previous, published, offsetMs };
  const drift = positionAt(previous, at) - position;
  if (drift > 0 && drift < .15 * rate) clock.position += drift;
  return clock;
}

// Positive offsets delay the lyric, never the media clock.
export function lyricSeekSeconds(seconds: number, offsetMs: number) {
  return Math.max(0, (Math.round(seconds * 1000) + offsetMs) / 1000);
}

export function lyricTimeMs(clock: Clock, now: number) {
  return positionAt(clock, now) * 1000 - clock.offsetMs;
}

export function lyricFrame(lines: LyricLine[], clock: Clock, now: number) {
  const position = lyricTimeMs(clock, now) / 1000;
  const index = activeLyric(lines, position);
  const current = { index, target: index, arrival: 0, wake: 0 };
  const next = lines[index + 1];
  if (!clock.rate || !next) return current;
  const arrival = clock.at + ((next.seconds - clock.position) * 1000 + clock.offsetMs) / clock.rate;
  if (arrival > clock.at + horizon || arrival <= now) return current;
  // Keep at least half of even a short line stationary. Only scroll before the cue.
  const gap = (next.seconds - (lines[index]?.seconds ?? 0)) * 1000 / clock.rate;
  const start = arrival - Math.min(lyricScrollMs, gap / 2);
  if (now < start) return { ...current, wake: start };
  return { index, target: activeLyric(lines, next.seconds), arrival, wake: arrival };
}

export interface LyricCue { index: number; target: number }

// Corrections to the extrapolated time can land behind a cue that is already
// visible. Keep both the highlight and the in-flight scroll on forward samples.
export function followLyricCue(old: LyricCue | null, next: LyricCue, previous: Clock | null, clock: Clock): LyricCue {
  const forward = old && previous?.session === clock.session && previous.offsetMs === clock.offsetMs && previous.rate > 0
    && clock.rate > 0 && clock.sample >= previous.sample;
  const index = forward ? Math.max(old.index, next.index) : next.index;
  const target = forward ? Math.max(old.target, next.target) : next.target;
  return old?.index === index && old.target === target ? old : { index, target };
}
