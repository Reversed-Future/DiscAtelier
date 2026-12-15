import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from './gateway';
import { lyricLines, type Lyrics } from './lyrics';

type LocalLyrics = { source: 'sidecar' | 'embedded'; text: string };
export interface LyricPage {
  key: string;
  caption: string;
  parsed: ReturnType<typeof lyricLines>;
  error?: string;
  unlinked?: boolean;
}

const cache = new Map<number, Lyrics>();
async function cloudLyrics(id: number) {
  const saved = cache.get(id);
  if (saved) return saved;
  const value = await invoke<Lyrics>('netease_lyrics', { id });
  if (cache.size >= 30) cache.delete(cache.keys().next().value!);
  cache.set(id, value);
  return value;
}

export function useLyrics(source: Snapshot['source'] | undefined, songId: number | null, resolving: boolean) {
  const [page, setPage] = useState<LyricPage>();
  const [retry, setRetry] = useState(0);
  const copyId = source?.mediaToken === 'local-audio' ? source.mountPoint : '';
  const path = copyId && source?.playlist.startsWith('local:') ? source.playlist.slice('local:'.length) : '';
  const fileKey = JSON.stringify([copyId, path, retry]);
  const fallbackKey = JSON.stringify([fileKey, songId, resolving]);
  // Resolving the saved song mapping can finish before or after disk I/O.
  const file = useRef<{ key: string; request: Promise<LocalLyrics | null> } | null>(null);

  useEffect(() => {
    if (!path) return;
    const refresh = () => setRetry(value => value + 1);
    window.addEventListener('local-files-changed', refresh);
    return () => window.removeEventListener('local-files-changed', refresh);
  }, [path]);

  useEffect(() => {
    let live = true;
    async function load() {
      if (path) {
        if (file.current?.key !== fileKey) {
          file.current = { key: fileKey, request: invoke<LocalLyrics | null>('local_lyrics', { copyId, path }) };
        }
        const local = await file.current.request.catch(() => null);
        if (!live) return;
        if (local) {
          const caption = local.source === 'sidecar' ? '本地歌词 · LRC' : '内嵌歌词';
          setPage(previous => previous?.key === fileKey ? previous : {
            key: fileKey, caption, parsed: lyricLines({ original: local.text, translation: '', romanization: '' }),
          });
          return;
        }
      } else file.current = null;
      if (resolving) return;
      const empty = { lines: [], plain: [] };
      if (!songId) {
        setPage({ key: fallbackKey, caption: path ? '本地歌词' : '网易云歌词', parsed: empty, unlinked: !path });
        return;
      }
      try {
        const value = await cloudLyrics(songId);
        if (live) setPage({ key: fallbackKey, caption: '网易云歌词', parsed: lyricLines(value) });
      } catch (cause) {
        if (live) setPage({ key: fallbackKey, caption: '网易云歌词', parsed: empty, error: errorMessage(cause) });
      }
    }
    void load();
    return () => { live = false; };
  }, [copyId, path, fileKey, fallbackKey, songId, resolving]);

  return { page, loading: page?.key !== fileKey && page?.key !== fallbackKey,
    retry: () => setRetry(value => value + 1) };
}
