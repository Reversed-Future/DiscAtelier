import type { MediumDraft } from '../library/types';
import type { LinkedMusicAlbum, SongLink, DiscAlbumLink } from '../integrations/gateway';
import type { ReleaseTrack } from '../metadata/gateway';
import { albumMatches, collectionRows, trackLeaves } from '../integrations/albumTracks.ts';
import { trackKey } from '../integrations/trackMatches.ts';
import { discPages } from '../metadata/discTracks.ts';
import type { QueueAlbum } from './musicQueue';

export function collectionQueue(editionId: string, songId: number, albums: LinkedMusicAlbum[], links: SongLink[], rows: ReleaseTrack[], bindings: DiscAlbumLink[] = [], discCount: number | readonly MediumDraft[] = 0): QueueAlbum | null {
  const matches = albumMatches(rows, albums, links, bindings, discCount);
  const pages = discPages(collectionRows(rows, albums), '', discCount);
  const tracks = pages.flatMap(page => trackLeaves(page.tracks).flatMap(row => {
    const song = matches.get(trackKey(row));
    if (!song) return [];
    // A collection may bind two CDs to digital albums that both report disc 1.
    const carrier = page.number && typeof discCount !== 'number' ? discCount[page.number - 1]?.carrierId : undefined;
    const disc = carrier && carrier !== 'cd' ? '' : page.number !== undefined ? String(page.number) : page.numbered ? page.key : song.disc;
    return [{ ...song, disc }];
  }));
  const unique = tracks.filter((song, i) => tracks.findIndex(s => s.id === song.id) === i);
  if (!unique.some(song => song.id === songId)) return null;
  return { editionId, albumId: albums.length === 1 ? albums[0].album.albumId : null,
    title: albums.map(a => a.album.title).join(' / ') || unique[0].title,
    artists: [...new Set(albums.flatMap(a => a.album.artists))], tracks: unique, lastSongId: songId };
}
