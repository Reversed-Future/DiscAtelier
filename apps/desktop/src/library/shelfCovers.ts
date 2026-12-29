interface Entry {
  watchers: Map<() => void, number>;
  loading: boolean;
  url?: string | null;
  bytes: number;
}

// Keep the compressed preview URL for quick reversals. Only mounted covers
// hold decoded image nodes. Never revoke a URL still used by the detail portal.
export function createShelfCovers(load: (id: string) => Promise<Blob>, budget = 32 * 1024 * 1024) {
  const entries = new Map<string, Entry>();
  let bytes = 0, running = 0, scheduled = false;

  function trim() {
    for (const [id, entry] of entries) {
      if (entry.loading || entry.watchers.size) continue;
      if (entry.url && bytes <= budget && entries.size <= 160) continue;
      if (entry.url) URL.revokeObjectURL(entry.url);
      bytes -= entry.bytes;
      entries.delete(id);
    }
  }

  async function start(id: string, entry: Entry) {
    running++;
    entry.loading = true;
    let url: string | undefined;
    try {
      const blob = await load(id);
      url = URL.createObjectURL(blob);
      const image = new Image();
      image.src = url;
      await image.decode();
      entry.url = url;
      entry.bytes = blob.size;
      bytes += blob.size;
    } catch {
      if (url) URL.revokeObjectURL(url);
      entry.url = null;
    } finally {
      entry.loading = false;
      running--;
      schedule();
    }
    for (const notify of entry.watchers.keys()) notify();
  }

  // Batch subscriptions from one React commit before choosing the two nearest
  // covers. Skipped items disappear from the queue without crossing IPC.
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      trim();
      if (running >= 2) return;
      const waiting = [...entries].filter(([, e]) => !e.loading && e.url === undefined && e.watchers.size);
      const priority = (e: Entry) => Math.min(...e.watchers.values());
      waiting.sort(([, a], [, b]) => priority(a) - priority(b));
      for (const [id, entry] of waiting.slice(0, 2 - running)) void start(id, entry);
    });
  }

  return {
    peek: (id: string) => entries.get(id)?.url,
    watch(id: string, distance: number, notify: () => void) {
      const entry: Entry = entries.get(id) ?? { watchers: new Map(), loading: false, bytes: 0 };
      entries.delete(id);
      entries.set(id, entry);
      entry.watchers.set(notify, distance);
      schedule();
      return () => { entry.watchers.delete(notify); schedule(); };
    },
  };
}
