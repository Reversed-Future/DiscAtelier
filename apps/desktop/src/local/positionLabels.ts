import type { TrackTitle } from './match';

export function discText(key?: string | null) {
  if (!key || key === 'unassigned') return '';
  const number = /^(?:manual|section):([1-9]\d*)$/.exec(key);
  return number ? `Disc ${number[1]}` : key;
}

export function trackOption(track: TrackTitle, index: number) {
  const label = [discText(track.disc), track.label || track.title].filter(Boolean).join(' · ');
  return { id: String(index), label };
}

export function positionText(row: { episode?: number | null; track?: number | null; disc?: string | null }) {
  if (row.episode) return `第 ${row.episode} 章`;
  if (!row.track) return '';
  return [discText(row.disc), `第 ${row.track} 轨`].filter(Boolean).join(' · ');
}
