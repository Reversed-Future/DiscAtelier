import type { MediumDraft } from '../library/types';
import type { ReleaseTrack } from '../metadata/gateway';
import type { CdTrack, CdTrackMetadata } from './gateway';
import { trackLeaves } from '../integrations/albumTracks.ts';
import { comparableTitle } from '../integrations/trackTitle.ts';
import { discPages } from '../metadata/discTracks.ts';
import { cdTitle } from '../playback/linkedLyricSong.ts';

export interface CdEdition {
  copyId: string; revision: number; title: string; creator: string;
  editionLabel: string; catalogNumber: string; media: MediumDraft[]; tracks: ReleaseTrack[];
}

export interface CdChoice {
  edition: CdEdition; key: string; number: number; name: string; rows: ReleaseTrack[];
}

function discs(edition: CdEdition): CdChoice[] {
  const pages = discPages(edition.tracks, edition.title, edition.media);
  const count = edition.media.filter(m => m.carrierId === 'cd').length;
  return edition.media.flatMap((medium, index) => {
    if (medium.carrierId !== 'cd') return [];
    const number = index + 1;
    const page = pages.find(p => p.number === number);
    // The library only creates empty physical slots for multi-CD sets.
    if (!page && count === 1) return [];
    return [{ edition, number, key: page?.key ?? `manual:${number}`,
      name: page && page.name !== edition.title ? page.name : medium.label,
      rows: trackLeaves(page?.tracks ?? []) }];
  });
}

function seconds(value: string) {
  if (!/^\d+:[0-5]\d(?::[0-5]\d)?$/.test(value)) return 0;
  return value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

function compare(choice: CdChoice, toc: CdTrack[], names: string[]) {
  const { rows } = choice;
  let timed = 0, named = 0;
  for (const [index, row] of rows.entries()) {
    const duration = seconds(row.duration);
    if (duration > 0 && toc[index].durationSeconds > 0) {
      if (Math.abs(duration - toc[index].durationSeconds) > 3) return null;
      timed++;
    }
    if (names[index] && row.title && cdTitle(index + 1, row.title) !== cdTitle(index + 1)) {
      if (names[index] !== comparableTitle(row.title)) return null;
      named++;
    }
  }
  return { timed, named };
}

/** A known copy narrows the problem to physical slots. Across the library,
 * track count alone is never enough to establish an album or edition. */
export function matchCd(editions: CdEdition[], toc: CdTrack[], metadata: CdTrackMetadata[], linkedId?: string) {
  const tracks = toc.map(t => metadata.find(m => m.number === t.number));
  const names = tracks.map((track, i) => {
    const title = cdTitle(toc[i].number, track?.title);
    return title === cdTitle(toc[i].number) ? '' : comparableTitle(title);
  });
  const albums = new Set(tracks.flatMap(t => t?.album ? [comparableTitle(t.album)] : []).filter(Boolean));
  const artists = new Set(tracks.flatMap(t => t?.artist ? [comparableTitle(t.artist)] : []).filter(Boolean));
  const sameAlbum = albums.size === 1 && artists.size === 1 ? editions.filter(e =>
    albums.has(comparableTitle(e.title)) && artists.has(comparableTitle(e.creator))) : [];
  const scope = linkedId ? editions.filter(e => e.copyId === linkedId) : sameAlbum.length ? sameAlbum : editions;
  const choices = scope.flatMap(discs);
  const scoped = Boolean(linkedId || sameAlbum.length);
  const matches = choices.flatMap(choice => {
    if (!toc.length || choice.rows.length !== toc.length) return [];
    const evidence = compare(choice, toc, names);
    if (!evidence) return [];
    const strong = evidence.named >= 2 || (evidence.named >= 1 && evidence.timed >= 2)
      || (evidence.timed >= 3 && evidence.timed === toc.length);
    return scoped || strong ? [choice] : [];
  });
  const only = matches.length === 1 ? matches[0] : undefined;
  // A missing track list is unknown, not a mismatching disc.
  const related = only && choices.filter(c => c.edition.title === only.edition.title
    && c.edition.creator === only.edition.creator);
  const incomplete = (scoped ? choices : related)?.some(c => !c.rows.length);
  const duplicate = related?.some(c => c.edition.copyId !== only?.edition.copyId);
  const automatic = !incomplete && !duplicate && (linkedId || sameAlbum.length <= 1) ? only : undefined;
  const shortlist = scoped ? choices : related ?? matches;
  return { automatic, choices: shortlist.length ? shortlist : choices, search: !shortlist.length };
}
