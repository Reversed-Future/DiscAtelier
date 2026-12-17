import type { LibraryCopy } from '../library/types';
import { physicalDiscNumber } from '../metadata/physicalDiscs.ts';

// Use the physical key of the displayed row, not its index in the filtered list.
export function discArtwork(copy?: LibraryCopy | null, key?: string | null) {
  if (key === '' || !copy?.discAssets?.length) return null;
  const media = copy.edition.media;
  const cds = media.flatMap((medium, index) => medium.carrierId === 'cd' ? [index + 1] : []);
  const position = key && key !== 'unassigned' ? physicalDiscNumber(key, media)
    : cds.length === 1 ? cds[0] : null;
  if (!position || !cds.includes(position)) return null;
  return copy.discAssets.find(row => row.discIndex === position)?.assetId ?? null;
}
