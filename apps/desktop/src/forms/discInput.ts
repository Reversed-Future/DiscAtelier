import type { DiscAsset, DiscEdit, DiscFace } from '../library/types';
import { PRINT_INNER_RATIO, PRINT_OUTER_RATIO } from './discConcentric';

export type DiscInput = ({ image: string; assetId?: never } | { assetId: string; image?: never }) & {
  edit?: DiscEdit; legacy?: boolean;
};

export function savedInput(asset: DiscAsset): DiscInput {
  return asset.sourceAssetId && asset.edit
    ? { assetId: asset.sourceAssetId, edit: asset.edit }
    : { assetId: asset.assetId, legacy: true };
}

export function draftInput(face: DiscFace, saved?: DiscAsset[]): DiscInput {
  if (face.action === 'edited') return { image: face.original, edit: face.edit };
  if (face.action === 'replace') return { image: face.dataUrl, legacy: true };
  const asset = saved?.find(row => row.discIndex === face.discIndex && row.assetId === face.assetId);
  return savedInput(asset ?? face);
}

// Older saves have only the full 120 mm print. Start at its known radii,
// without applying white balance or sharpening a second time.
export function printPoints(width: number, height: number) {
  const ring = (ratio: number) => Array.from({ length: 8 }, (_, i) => ({
    x: width / 2 * (1 + ratio * Math.cos(i * Math.PI / 4)),
    y: height / 2 * (1 + ratio * Math.sin(i * Math.PI / 4)),
  }));
  return { outer: ring(PRINT_OUTER_RATIO), inner: ring(PRINT_INNER_RATIO) };
}
