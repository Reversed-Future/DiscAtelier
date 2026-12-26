import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from './gateway';
import { lyricLines, type Lyrics } from './lyrics';
import { lyricStorageKey, useLocalLyricOrder } from './lyricPreferences';

type LocalLyrics = { source: 'sidecar' | 'embedded'; text: string };
export interface LyricPage {
  key: string;
  offsetKey: string;
  caption: string;
  parsed: ReturnType<typeof lyricLines>;
  error?: string;
  unlinked?: boolean;
}

const cache = new Map<number, Lyrics>();
export async function cloudLyrics(id: number) {
  const saved = cache.get(id);
  if (saved) return saved;
  const value = await invoke<Lyrics>('netease_lyrics', { id });
  if (cache.size >= 30) cache.delete(cache.keys().next().value!);
  cache.set(id, value);
  return value;
}

export function useLyrics(source: Snapshot['source'] | undefined, songId: number | null, resolving: boolean, enabled: boolean) {
  const [page, setPage] = useState<LyricPage>();
  const [retry, setRetry] = useState(0);
  const copyId = source?.mediaToken === 'local-audio' ? source.mountPoint : '';
  const path = copyId && source?.playlist.startsWith('local:') ? source.playlist.slice('local:'.length) : '';
  const fileOffsetKey = JSON.stringify([copyId, path]);
  const cloudOffsetKey = source?.playlist.startsWith('netease-song:') ? source.playlist
    : JSON.stringify([source?.mediaToken, source?.playlist]);
  const { order, ready } = useLocalLyricOrder(copyId, enabled ? path : '');
  const requestKey = JSON.stringify([fileOffsetKey, retry]);
  const fileKey = JSON.stringify([requestKey, order]);
  const fallbackKey = JSON.stringify([requestKey, cloudOffsetKey, songId, resolving]);
  // Resolving the saved song mapping can finish before or after disk I/O.
  const file = useRef<{ key: string; request: Promise<LocalLyrics | null> } | null>(null);

  useEffect(() => {
    if (!enabled || !path) return;
    const refresh = () => setRetry(value => value + 1);
    window.addEventListener('local-files-changed', refresh);
    return () => window.removeEventListener('local-files-changed', refresh);
  }, [enabled, path]);

  useEffect(() => {
    if (!enabled) {
      file.current = null;
      setPage(undefined);
      return;
    }
    let live = true;
    async function load() {
      const offsetKey = await lyricStorageKey('offset', path ? fileOffsetKey : cloudOffsetKey);
      if (!live) return;
      if (path) {
        if (file.current?.key !== requestKey) {
          file.current = { key: requestKey, request: invoke<LocalLyrics | null>('local_lyrics', { copyId, path }) };
        }
        const local = await file.current.request.catch(() => null);
        if (!live || !ready) return;
        if (local) {
          const caption = local.source === 'sidecar' ? '本地歌词 · LRC' : '内嵌歌词';
          const current = { key: fileKey, offsetKey, caption };
          try {
            // Keep the offline reading tables out of startup and cloud playback.
            const { localLyricLines } = await import('./localLyricLines');
            if (!live) return;
            const parsed = localLyricLines(local.text, order);
            setPage(previous => previous?.key === fileKey ? previous : { ...current, parsed });
          } catch (cause) {
            if (live) setPage({ ...current, parsed: { lines: [], plain: [] }, error: errorMessage(cause) });
          }
          return;
        }
      } else file.current = null;
      if (resolving) return;
      const fallback = { key: fallbackKey, offsetKey };
      const empty = { lines: [], plain: [] };
      if (!songId) {
        setPage({ ...fallback, caption: path ? '本地歌词' : '网易云歌词', parsed: empty, unlinked: !path });
        return;
      }
      try {
        const value = await cloudLyrics(songId);
        if (live) setPage({ ...fallback, caption: '网易云歌词', parsed: lyricLines(value) });
      } catch (cause) {
        if (live) setPage({ ...fallback, caption: '网易云歌词', parsed: empty, error: errorMessage(cause) });
      }
    }
    void load();
    return () => { live = false; };
  }, [enabled, copyId, path, requestKey, ready, order, fileKey, fileOffsetKey, fallbackKey, cloudOffsetKey, songId, resolving]);

  return { page, loading: page?.key !== fileKey && page?.key !== fallbackKey,
    retry: () => setRetry(value => value + 1) };
}
