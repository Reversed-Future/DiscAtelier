import { useEffect, useState } from 'react';
import { library } from '../library/gateway';
import type { LibraryCopy } from '../library/types';

// Keep a pending lookup distinct from a collection without artwork.
export function usePlaybackCopy(field: 'id' | 'editionId', id?: string) {
  const [result, setResult] = useState<{ id: string; copy?: LibraryCopy }>();
  useEffect(() => {
    if (!id) return;
    let live = true;
    void library.list({ categoryId: 'music', status: null, query: '' }).then(page => {
      if (live) setResult({ id, copy: page.copies.find(item => item[field] === id) });
    }).catch(() => { if (live) setResult({ id }); });
    return () => { live = false; };
  }, [field, id]);
  return { copy: id && result?.id === id ? result.copy : undefined, pending: !!id && result?.id !== id };
}
