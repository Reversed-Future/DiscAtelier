import type { MediumDraft } from '../library/types';
import { matchAlbumTrack, type AlbumTrackRef } from './albumTrackRefs.ts';
import { normalized } from './match.ts';

export interface LocalBinding {
  copyId: string;
  path: string;
  label: string;
  episode?: number | null;
  track?: number | null;
  disc?: string | null;
  lyricsPath?: string | null;
}

function trackTitle(binding: LocalBinding) {
  const parts = binding.label.split(' · ');
  return parts.length > 2 ? parts[parts.length - 1] : binding.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || binding.label;
}
interface QueueTrack { disc: string; discKey?: string; binding: LocalBinding | null; title: string; number: number | null; order: number }

export function localQueue(bindings: LocalBinding[], albumTracks: AlbumTrackRef[], media: MediumDraft[] = []): QueueTrack[] {
  const sorted = [...bindings].sort((left, right) => {
    const number = (left.track || Number.MAX_SAFE_INTEGER) - (right.track || Number.MAX_SAFE_INTEGER);
    return number || left.label.localeCompare(right.label);
  });
  if (!albumTracks.length) {
    return sorted.map((binding, index) => ({ binding, disc: binding.disc ?? '', title: trackTitle(binding), number: binding.track ?? index + 1, order: index }));
  }
  const used = new Set<number>();
  const matched = new Map<number, LocalBinding>();
  const audioTracks = albumTracks.filter(entry => entry.medium === 'audio');
  const audioPool = audioTracks.length ? audioTracks : albumTracks;
  for (const binding of sorted) {
    const label = normalized(binding.label || binding.path);
    const pool = binding.disc ? audioPool.filter(entry => entry.disc === binding.disc) : audioPool;
    const titled = pool.filter(entry => {
      const title = normalized(entry.title);
      return !used.has(entry.order) && title.length >= 2 && label.includes(title);
    });
    let album = titled.length === 1 ? titled[0] : undefined;
    if (!album && binding.track != null) {
      const numbered = pool.filter(entry => !used.has(entry.order) && entry.number === binding.track);
      if (numbered.length === 1) album = numbered[0];
    }
    if (!album) {
      const result = matchAlbumTrack(binding.label || binding.path, albumTracks, '', 'audio');
      if (result) {
        const matches = albumTracks.filter(entry => !used.has(entry.order) && entry.disc === result.disc && entry.number === result.number);
        if (matches.length === 1) album = matches[0];
      }
    }
    if (!album) continue;
    used.add(album.order);
    matched.set(album.order, binding);
  }
  // The queue is the album itself. Tracks without a matched local file stay
  // visible as disabled placeholders instead of pulling in the whole folder.
  return albumTracks.map(entry => ({
    disc: entry.disc === 'unassigned' || entry.medium === 'video' || (entry.discNumber && ['dvd', 'bd'].includes(media[entry.discNumber - 1]?.carrierId ?? '')) ? '' : String(entry.discNumber ?? entry.disc),
    discKey: entry.disc,
    binding: matched.get(entry.order) || null,
    title: entry.title || `曲目 ${entry.number ?? entry.order + 1}`,
    number: entry.number,
    order: entry.order,
  }));
}

export function lyricPosition(tracks: QueueTrack[], current: number) {
  const track = tracks[current];
  return track?.discKey
    ? tracks.slice(0, current + 1).filter(row => row.discKey === track.discKey).length
    : track?.number;
}
