import type { MusicQueueContext } from '../integrations/gateway';
import { automaticIndex, type RepeatMode } from './musicQueue.ts';
import { albumMatches, albumRows, trackLeaves } from '../integrations/albumTracks.ts';
import { trackKey } from '../integrations/trackMatches.ts';
import { discPages, isVideoDiscKey, type DiscPage } from '../metadata/discTracks.ts';
import { localBindingByTrack } from '../local/albumTrackRefs.ts';
import { AUDIO_EXTENSIONS, extension } from '../local/match.ts';
import { localQueue, type LocalBinding } from '../local/localQueue.ts';
import type { Source } from './gateway';

export type AudioSource = 'local' | 'netease';
export interface MusicRow {
  key: string; trackId?: string; editionId: string; copyId?: string; album: string;
  disc: string; discKey?: string; number: number; title: string; duration?: string;
  path?: string; songId?: number;
}
export type MusicRequest = { copyId?: string; editionId?: string; path?: string; songId?: number; key?: string };
export const isAudioFile = (path: string) => AUDIO_EXTENSIONS.has(extension(path));
type MusicPage = DiscPage & { localDisc?: string; localNumbers?: number[] };
export function musicPages({ tracks, title, media, albums }: Pick<MusicQueueContext, 'tracks' | 'title' | 'media' | 'albums'>): MusicPage[] {
  if (trackLeaves(tracks).length) return discPages(tracks, title, media);
  return albums.flatMap(entry => {
    const discs = [...new Set(entry.album.tracks.map(t => t.disc))];
    const all = albumRows(entry);
    return discs.map(disc => ({ key: entry.album.albumId + ':' + disc,
      localDisc: disc || '1',
      localNumbers: entry.album.tracks.flatMap((song, i) => song.disc === disc ? [song.number || i + 1] : []),
      name: entry.album.title + (discs.length > 1 ? ' · Disc ' + disc : ''), numbered: false,
      tracks: all.filter((_, i) => entry.album.tracks[i].disc === disc) }));
  });
}

export function mixedAlbum(editionId: string, copyId: string | undefined, context: MusicQueueContext, files: LocalBinding[], requestedPath?: string) {
  const { title: album, tracks, media, albums, links, bindings } = context;
  const songs = albumMatches(tracks, albums, links, bindings, media);
  const pages = musicPages(context);
  const local = files.filter(file => file.copyId === copyId && isAudioFile(file.path));
  const matched = localBindingByTrack(pages, local);
  const physical = trackLeaves(tracks).length > 0;
  const rows: MusicRow[] = pages.flatMap((page, pageIndex) => {
    const carrier = page.number && media[page.number - 1]?.carrierId;
    const video = carrier === 'dvd' || carrier === 'bd' || (!carrier && isVideoDiscKey(page.key));
    if (video && !page.tracks.some(track => songs.has(trackKey(track)))) return [];
    return trackLeaves(page.tracks).map((track, index) => {
      const id = trackKey(track);
      const song = songs.get(id);
      const disc = video ? '' : String(page.number ?? pageIndex + 1);
      return { editionId, copyId, album, trackId: id, key: JSON.stringify([editionId, copyId, page.key, id, index]),
        disc, discKey: physical ? page.key : song?.disc, number: index + 1, title: track.title || song?.title || '曲目 ' + (index + 1),
        duration: track.duration, path: matched.get(id)?.path, songId: song?.id };
    });
  });
  // A file opened directly can lack a physical track assignment. Never attach
  // it to an arbitrary song or append unrelated files to an actual album.
  if (!rows.length || (requestedPath && !rows.some(row => row.path === requestedPath))) {
    for (const row of localQueue(local, [])) {
      const path = row.binding!.path;
      if (pages.length && path !== requestedPath) continue;
      rows.push({ editionId, copyId, album, key: JSON.stringify([copyId, path]), path,
        disc: row.disc, discKey: row.disc, number: row.number ?? row.order + 1, title: row.title });
    }
  }
  return rows;
}
export const playable = (row: MusicRow) => !!(row.path || row.songId);
export function playingSource(row: MusicRow, source?: Source): AudioSource | undefined {
  if (row.path && source?.mediaToken === 'local-audio' && source.mountPoint === row.copyId && source.playlist === 'local:' + row.path) return 'local';
  if (row.songId && source?.mountPoint === row.editionId && source.playlist === 'netease-song:' + row.songId) return 'netease';
}
export type Placement = 'next' | 'end';
export function enqueue(rows: MusicRow[], row: MusicRow, current: string | undefined, placement: Placement) {
  if (row.key === current || !playable(row)) return rows;
  const next = rows.filter(item => item.key !== row.key);
  next.splice(placement === 'next' ? next.findIndex(item => item.key === current) + 1 : next.length, 0, row);
  return next;
}
export function adjacent(rows: MusicRow[], key: string, direction: number) {
  const index = rows.findIndex(row => row.key === key);
  return index < 0 ? undefined : rows[(index + direction + rows.length) % rows.length];
}

// Automatic playback and native lookahead must agree, including at repeat boundaries.
export function automaticNext(rows: MusicRow[], current: MusicRow, repeat: RepeatMode, stop: 'off' | 'countdown' | 'track' | 'album') {
  if (stop === 'track') return;
  const index = rows.findIndex(row => row.key === current.key);
  if (stop === 'album') {
    const next = index >= 0 ? rows[index + 1] : undefined;
    return next?.editionId === current.editionId && next.copyId === current.copyId ? next : undefined;
  }
  return rows[automaticIndex(index, rows.length, repeat)];
}

export function refreshQueue(prev: { entries: MusicRow[]; custom: boolean }, rows: MusicRow[], selected: MusicRow) {
  const available = rows.filter(playable);
  if (!prev.custom || !prev.entries.some(row => row.key === selected.key)) {
    return { entries: available, custom: false };
  }
  const updated = new Map(available.map(row => [row.key, row]));
  const entries = prev.entries.flatMap(row => row.copyId === selected.copyId && row.editionId === selected.editionId
    ? updated.get(row.key) ?? [] : row);
  return { entries, custom: true };
}
