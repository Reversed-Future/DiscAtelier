import type { SourceFrame } from './discConcentric';
import type { PrintSettings, RenderRequest, RenderResult } from './discPreview.worker';

export class DiscPreview {
  private worker = new Worker(new URL('./discPreview.worker.ts', import.meta.url), { type: 'module' });
  private serial = 0;
  private failure = '';
  private pending = new Map<number, { resolve(result: RenderResult): void; reject(error: Error): void }>();

  constructor({ width, height, data }: SourceFrame) {
    this.worker.onmessage = ({ data: reply }) => {
      const job = this.pending.get(reply.id);
      if (!job) return;
      this.pending.delete(reply.id);
      if (reply.error) job.reject(new Error(reply.error));
      else job.resolve(reply.result);
    };
    this.worker.onerror = () => this.dispose('无法启动碟面处理，请重新打开编辑器。');
    const request: RenderRequest = { type: 'init', photo: { width, height, data } };
    this.worker.postMessage({ id: 0, request }, [data.buffer]);
  }

  run(request: Exclude<RenderRequest, { type: 'init' }>) {
    if (this.failure) return Promise.reject<RenderResult>(new Error(this.failure));
    const id = ++this.serial;
    return new Promise<RenderResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, request }, request.type === 'sharpen' ? [request.image.data.buffer] : []);
    });
  }

  async exportPng(settings: PrintSettings, rotation: number) {
    const { image } = await this.run({ ...settings, type: 'export' });
    const layer = imageLayer(image);
    if (!rotation) return layer.toDataURL('image/png');
    const target = document.createElement('canvas');
    target.width = target.height = image.width;
    paintPrint(target, layer, rotation);
    return target.toDataURL('image/png');
  }

  dispose(message = '碟面编辑器已关闭。') {
    this.failure = message;
    this.worker.terminate();
    for (const job of this.pending.values()) job.reject(new Error(message));
    this.pending.clear();
  }
}

export function imageLayer(image: ImageData) {
  const layer = document.createElement('canvas');
  layer.width = image.width;
  layer.height = image.height;
  layer.getContext('2d')!.putImageData(image, 0, 0);
  return layer;
}

export function paintPrint(target: HTMLCanvasElement, image: HTMLCanvasElement, rotation: number) {
  const ctx = target.getContext('2d')!;
  const size = target.width;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.drawImage(image, -size / 2, -size / 2, size, size);
  ctx.restore();
}
