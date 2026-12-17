import type { LibraryCopy } from '../../library/types';
import { isOpticalCarrier } from '../../metadata/discStructure.ts';
import { carrierName, physicalDiscLabel } from '../../metadata/physicalDiscs.ts';

export function archiveDiscs(item: Pick<LibraryCopy, 'edition' | 'discAssets'>) {
  const faces = new Map(item.discAssets?.map(face => [face.discIndex, face.assetId]));
  return item.edition.media.flatMap((medium, index) => {
    if (!isOpticalCarrier(medium.carrierId)) return [];
    // Disc assets are keyed by the original one-based slot, including other media.
    const number = index + 1;
    const assetId = faces.get(number);
    if (!assetId) return [];
    const label = medium.label.trim();
    return [{
      number, title: physicalDiscLabel(medium, index),
      name: label === carrierName(medium) ? '' : label,
      assetId,
    }];
  });
}
