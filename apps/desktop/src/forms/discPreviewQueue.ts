import type { PrintSettings, RenderResult } from './discPreview.worker';
import type { DiscPreview } from './discPreview';

// Coalesce rapid edits before each frame. While the worker is busy retain
// just the newest request, never a backlog of obsolete slider positions.
export class DiscPreviewQueue {
  private revision = 0;
  private frame = 0;
  private busy = false;
  private next?: PrintSettings & { type: 'preview' | 'draft' };

  constructor(
    private renderer: Pick<DiscPreview, 'run'>,
    private display: (result: RenderResult) => void,
    private fail: (error: Error) => void,
  ) {}

  update(settings: PrintSettings, draft: boolean) {
    this.revision++;
    this.next = { ...settings, type: draft ? 'draft' : 'preview' };
    this.schedule();
  }

  cancel() {
    this.revision++;
    this.next = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private schedule() {
    if (this.frame || this.busy || !this.next) return;
    this.frame = requestAnimationFrame(async () => {
      this.frame = 0;
      const job = this.next!;
      this.next = undefined;
      const revision = this.revision;
      this.busy = true;
      try {
        const result = await this.renderer.run(job);
        if (this.revision === revision) this.display(result);
      } catch (error) {
        if (this.revision === revision) this.fail(error as Error);
      } finally {
        this.busy = false;
        this.schedule();
      }
    });
  }
}
