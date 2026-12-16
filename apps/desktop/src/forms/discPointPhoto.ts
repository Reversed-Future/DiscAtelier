import type { Point } from './discConcentric';
import { DiscPreview, imageLayer } from './discPreview';

// Work in scaled photo coordinates, before rotation. The tile covers the
// viewport diagonal so rotating a fitted photo never resamples the original.
function sample(source: HTMLImageElement, scale: number, size: number, center: Point) {
  const width = source.naturalWidth * scale, height = source.naturalHeight * scale;
  const radius = Math.ceil(size / Math.SQRT2) + 48;
  const x = Math.max(0, Math.floor(center.x - radius));
  const y = Math.max(0, Math.floor(center.y - radius));
  const w = Math.min(width - x, Math.ceil(center.x + radius) - x);
  const h = Math.min(height - y, Math.ceil(center.y + radius) - y);
  if (w <= 0 || h <= 0) return;
  const layer = document.createElement('canvas');
  layer.width = Math.ceil(w);
  layer.height = Math.ceil(h);
  layer.getContext('2d')!.drawImage(source, x / scale, y / scale, w / scale, h / scale, 0, 0, layer.width, layer.height);
  return { layer, scale, x, y, w, h, width, height, sharp: null as HTMLCanvasElement | null };
}

export class DiscPointPhoto {
  private tile: ReturnType<typeof sample>;
  private timer?: number;

  constructor(private source: HTMLImageElement, private renderer: DiscPreview, private redraw: () => void) {}

  draw(ctx: CanvasRenderingContext2D, scale: number, center: Point, clarity: number) {
    const size = ctx.canvas.width;
    const r = size / Math.SQRT2;
    let tile = this.tile;
    if (!tile || tile.scale !== scale ||
        (tile.x > 0 && tile.x > center.x - r) || (tile.y > 0 && tile.y > center.y - r) ||
        tile.x + tile.w < Math.min(tile.width, center.x + r) ||
        tile.y + tile.h < Math.min(tile.height, center.y + r)) {
      this.dispose();
      tile = this.tile = sample(this.source, scale, size, center);
      if (!tile) return;
      this.prepareSharpness(tile);
    }
    const { layer, sharp, x, y, w, h, width, height } = tile;
    ctx.drawImage(layer, x - width / 2, y - height / 2, w, h);
    if (sharp && clarity > 0) {
      ctx.globalAlpha = clarity / 100;
      ctx.drawImage(sharp, x - width / 2, y - height / 2, w, h);
    }
  }

  private prepareSharpness(tile: NonNullable<typeof this.tile>) {
    // Do not queue work for every passing view while panning or zooming.
    this.timer = window.setTimeout(async () => {
      const { layer } = tile;
      const image = layer.getContext('2d')!.getImageData(0, 0, layer.width, layer.height);
      try {
        const result = await this.renderer.run({ type: 'sharpen', image });
        if (this.tile !== tile) return;
        tile.sharp = imageLayer(result.image);
        this.redraw();
      } catch {
        // The original photo remains usable for picking if sharpening fails.
      }
    }, 65);
  }

  dispose() {
    window.clearTimeout(this.timer);
    this.tile = undefined;
  }
}
