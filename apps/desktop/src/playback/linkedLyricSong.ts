import type { MusicQueueContext } from '../integrations/gateway';
import { albumMatches, collectionRows, trackLeaves } from '../integrations/albumTracks.ts';
import { trackKey } from '../integrations/trackMatches.ts';
import { discPages } from '../metadata/discTracks.ts';
import { trackIndexForNumber } from '../local/match.ts';

export function linkedCdTracks(context: MusicQueueContext, discKey: string | null) {
  const pages = discPages(collectionRows(context.tracks, context.albums), context.title, context.media);
  const page = discKey === null ? (pages.length === 1 ? pages[0] : undefined) : pages.find(disc => disc.key === discKey);
  if (!page) return [];
  const songs = albumMatches(context.tracks, context.albums, context.links, context.bindings, context.media);
  // TOC numbers restart on each physical disc. Headings don't consume a track.
  return trackLeaves(page.tracks).map((row, index) => {
    const song = songs.get(trackKey(row));
    return { title: cdTitle(index + 1, row.title, song?.title), songId: song?.id ?? null };
  });
}

export function cdTitle(number: number, detected?: string | null, linked?: string) {
  const title = detected?.trim();
  // VLC's CDDA plugin synthesizes “Audio CD - Track %02i” even without CD-Text.
  const digits = String(number).padStart(2, '0');
  const generated = title === `音频 CD - 音轨 ${digits}` || title === `音樂CD - 音軌 ${digits}`
    || title === `Audio CD - Track ${digits}`;
  if (title && !generated && !new RegExp(`^(?:曲目|Track|Audio Track)\\s*0*${number}$`, 'i').test(title)) return title;
  return linked?.trim() || `曲目 ${number}`;
}

/** Undefined scope follows saved local-file numbering; null is an unbound physical CD. */
export function linkedLyricSong(context: MusicQueueContext, number: number, discKey?: string | null): number | null {
  if (discKey !== undefined) return linkedCdTracks(context, discKey)[number - 1]?.songId ?? null;
  const rows = collectionRows(context.tracks, context.albums);
  const row = rows[trackIndexForNumber(rows, number)];
  if (!row) return null;
  return albumMatches(context.tracks, context.albums, context.links, context.bindings, context.media).get(trackKey(row))?.id || null;
}
