import type { Point } from './discConcentric';

// Integer coordinates are pixel centres, as in renderWarp.
export function sampleHex({ data, width, height }: ImageData, x: number, y: number) {
  const left = Math.floor(x), top = Math.floor(y);
  const right = Math.min(left + 1, width - 1), bottom = Math.min(top + 1, height - 1);
  const fx = x - left, fy = y - top;
  const a = (top * width + left) * 4, b = (top * width + right) * 4;
  const c = (bottom * width + left) * 4, d = (bottom * width + right) * 4;
  let hex = '#';
  for (let i = 0; i < 3; i++) {
    const upper = data[a + i] * (1 - fx) + data[b + i] * fx;
    const lower = data[c + i] * (1 - fx) + data[d + i] * fx;
    hex += Math.round(upper * (1 - fy) + lower * fy).toString(16).padStart(2, '0');
  }
  return hex.toUpperCase();
}

// The full RGBA buffer belongs to the preview worker. Keep just a small
// unfiltered patch around the pointer so nudges need no canvas readback.
const SIZE = 48;
export function sourceColorReader(source: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  let patch: ImageData | undefined;
  let left = 0, top = 0;
  return ({ x, y }: Point) => {
    if (!patch || x < left || y < top || x > left + patch.width - 1 || y > top + patch.height - 1) {
      left = Math.max(0, Math.min(source.naturalWidth - SIZE, Math.floor(x) - SIZE / 2));
      top = Math.max(0, Math.min(source.naturalHeight - SIZE, Math.floor(y) - SIZE / 2));
      const w = Math.min(SIZE, source.naturalWidth), h = Math.min(SIZE, source.naturalHeight);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, left, top, w, h, 0, 0, w, h);
      patch = ctx.getImageData(0, 0, w, h);
    }
    return sampleHex(patch, x - left, y - top);
  };
}
