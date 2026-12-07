import { useEffect, useState } from 'react';
import { netease } from '../integrations/gateway';
import { library } from '../library/gateway';
import type { LibraryCopy } from '../library/types';
import { linkedCdTracks } from '../playback/linkedLyricSong';
import type { OpticalPresence } from './gateway';

export function useLinkedCd(link?: OpticalPresence) {
  const copyId = link?.copyId;
  const discKey = link?.discKey ?? null;
  const key = JSON.stringify([link?.mediaToken, copyId, discKey]);
  const [result, setResult] = useState<{
    key: string; copy?: LibraryCopy; tracks: ReturnType<typeof linkedCdTracks>;
  }>();
  useEffect(() => {
    if (!copyId) return;
    let live = true;
    void (async () => {
      let copy: LibraryCopy | undefined;
      try {
        const page = await library.list({ categoryId: 'music', status: null, query: '' });
        if (!live) return;
        copy = page.copies.find(item => item.id === copyId);
        const context = copy && await netease.queueContext(copy.editionId);
        if (live) setResult({ key, copy, tracks: context ? linkedCdTracks(context, discKey) : [] });
      } catch {
        if (live) setResult({ key, copy, tracks: [] });
      }
    })();
    return () => { live = false; };
  }, [key, copyId, discKey]);
  const current = result?.key === key ? result : undefined;
  return { copy: current?.copy, tracks: current?.tracks ?? [], resolving: !!copyId && !current };
}
