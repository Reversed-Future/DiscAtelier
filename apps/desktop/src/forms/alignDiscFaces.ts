import type { DiscFace, MediumDraft } from '../library/types';
import { isOpticalCarrier } from '../metadata/discStructure';

export function alignDiscFaces(previous: (DiscFace | null)[], media: MediumDraft[], removedIndex?: number) {
  return media.map((medium, i) => {
    const from = removedIndex !== undefined && i >= removedIndex ? i + 1 : i;
    return isOpticalCarrier(medium.carrierId) ? previous[from] ?? null : null;
  });
}
