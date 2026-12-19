import type { BlurayPlaylist } from '../optical/gateway';
import type { PlayerEpisode } from './episodeGallery';
import type { Snapshot } from './gateway';

export type NextVideo =
  | { kind: 'local'; copyId: string; path: string; label: string }
  | { kind: 'disc'; playlist: string; title: number | null; label: string };

export function nextLocal(s: Snapshot, items: PlayerEpisode[], index: number): NextVideo | null {
  const next = items[index + 1];
  if (index < 0 || !next?.path || !items[index]?.path || next.copyId !== s.source.mountPoint || items[index].copyId !== next.copyId
    || s.source.mediaToken !== 'local-video' || next.path === items[index].path) return null;
  const number = items[index].number;
  if (number != null && next.number != null && next.number > number + 1) return null;
  return { kind: 'local', copyId: next.copyId, path: next.path, label: next.title };
}

export function nextDvd(title: number, count: number): NextVideo | null {
  if (title < 1 || title >= count) return null;
  return { kind: 'disc', playlist: 'dvd-menu', title: title + 1, label: '标题 ' + (title + 1) };
}

// A play-all list can precede the individual episodes. Compare against the
// current program, not every clip anywhere earlier in the disc directory.
export function nextBluray(rows: BlurayPlaylist[], playlist: string): NextVideo | null {
  const index = rows.findIndex(row => row.playlist === playlist);
  if (index < 0) return null;
  const current = rows[index];
  const seen = new Set(current.segments.map(seg => seg.clipId));
  const next = rows.slice(index + 1).find(row => {
    if (row.durationSeconds <= 0 || (current.durationSeconds >= 300 && row.durationSeconds < 300)) return false;
    const clips = new Set(row.segments.map(seg => seg.clipId));
    return row.segments.some(seg => !seen.has(seg.clipId)) &&
      !current.segments.every(seg => clips.has(seg.clipId));
  });
  return next ? { kind: 'disc', playlist: next.playlist, title: null, label: next.playlist } : null;
}

export function remaining(s: Snapshot) {
  return s.durationSeconds && s.durationSeconds > 0 ? Math.max(0, s.durationSeconds - s.positionSeconds) : Infinity;
}

export function returnedToMenu(last: Snapshot | null, now: Snapshot) {
  return !!last && now.sessionId === last.sessionId && now.dvdMenu && now.phase === 'playing'
    && last.phase === 'playing' && !last.seeking && !last.paused && !last.dvdMenu && last.dvdTitle != null
    && remaining(last) <= Math.max(1, last.rate);
}

export function mayAdvance(from: Snapshot, now: Snapshot | null) {
  return now != null && from.sessionId === now.sessionId && !now.error &&
    (now.phase === 'ended' && (now.dvdTitle === from.dvdTitle || now.dvdMenu)
      || returnedToMenu(from, now));
}

// A decoder can report "playing" at zero before it knows the new duration.
export function waitingForVideoClock(s: Snapshot) {
  return s.phase === 'loading' || s.phase === 'buffering'
    || (s.phase === 'playing' && !s.dvdMenu && s.positionSeconds === 0);
}
