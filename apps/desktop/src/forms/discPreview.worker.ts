import { renderWarp, solveHomography, PRINT_OUTER_RATIO, type DiscGeometry, type Point, type SourceFrame } from './discConcentric';
import { computeAuto, enhanceDiscFace, unsharp, type DiscAdjust } from './discFaceProcessing';
import { trimPrintEdge } from './discPrintEdge';

type Photo = Omit<SourceFrame, 'gray'>;
export type PrintSettings = { outer: Point[]; inner: Point[]; adjust: DiscAdjust; trim: number; auto?: boolean };
export type RenderRequest =
  | { type: 'init'; photo: Photo }
  | { type: 'sharpen'; image: ImageData }
  | ({ type: 'draft' | 'preview' | 'export' } & PrintSettings);
export type RenderResult = {
  image: ImageData;
  quality?: { residual: number; steepPerspective: boolean };
};

function warp(photo: Photo, geometry: DiscGeometry, size: number) {
  const raw = renderWarp(photo, geometry, size);
  if (!raw) throw new Error('无法矫正碟面，请检查内外圈点位。');
  return { raw, auto: computeAuto(raw) };
}

function downsample(raw: ImageData) {
  const input = new OffscreenCanvas(raw.width, raw.height);
  input.getContext('2d')!.putImageData(raw, 0, 0);
  const small = new OffscreenCanvas(raw.width / 2, raw.height / 2);
  const ctx = small.getContext('2d')!;
  ctx.drawImage(input, 0, 0, small.width, small.height);
  return ctx.getImageData(0, 0, small.width, small.height);
}

// One worker per photo. No preview pixels are used as input to a PNG export.
let photo: Photo;
let fit: { key: string; geometry: DiscGeometry } | undefined;
let preview: (ReturnType<typeof warp> & { draft?: ImageData }) | undefined;
let enhanced: { raw: ImageData; key: string; image: ImageData } | undefined;

function render(request: Exclude<RenderRequest, { type: 'init' }>): RenderResult {
  if (request.type === 'sharpen') return { image: unsharp(request.image, 1) };
  const { outer, inner, adjust, trim, type } = request;
  const key = JSON.stringify([outer, inner]);
  if (fit?.key !== key) {
    const geometry = solveHomography(outer, inner);
    if (!geometry) throw new Error('内外圆拟合失败，请重新点选更均匀的边缘点。');
    fit = { key, geometry };
    preview = enhanced = undefined;
  }
  const { residual, steepPerspective } = fit.geometry;
  const base: ReturnType<typeof warp> & { draft?: ImageData } = type === 'export'
    ? warp(photo, fit.geometry, 1200)
    : (preview ??= warp(photo, fit.geometry, 760));
  const raw = type === 'draft' ? (base.draft ??= downsample(base.raw)) : base.raw;
  const colorKey = JSON.stringify([request.auto, adjust]);
  const color = request.auto === false ? { wb: [1, 1, 1] as [number, number, number], low: 0, high: 1, gamma: 1 } : base.auto;
  const pixelsIn = enhanced?.raw === raw && enhanced.key === colorKey
    ? enhanced.image
    : enhanceDiscFace(raw, color, adjust, raw.width / base.raw.width);
  if (type !== 'export') enhanced = { raw, key: colorKey, image: pixelsIn };
  const pixels = trimPrintEdge(pixelsIn.data, raw.width, raw.width / 2 * PRINT_OUTER_RATIO, trim);
  // The recipient owns the transferred buffer. Keep the untrimmed cache intact.
  const image = new ImageData(pixels === enhanced?.image.data ? pixels.slice() : pixels, raw.width, raw.height);
  return { image, quality: { residual, steepPerspective } };
}

self.onmessage = ({ data }: MessageEvent<{ id: number; request: RenderRequest }>) => {
  const { id, request } = data;
  if (request.type === 'init') {
    photo = request.photo;
    return;
  }
  try {
    const result = render(request);
    self.postMessage({ id, result }, { transfer: [result.image.data.buffer] });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : '碟面处理失败。' });
  }
};
