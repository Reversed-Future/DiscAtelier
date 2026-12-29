import { useCallback, useSyncExternalStore } from 'react';
import { coverMime } from './artwork';
import { library } from './gateway';
import { createShelfCovers } from './shelfCovers';

const covers = createShelfCovers(async id => {
  const bytes = await library.shelfCover(id);
  const type = coverMime(new Uint8Array(bytes));
  if (!type) throw Error('封面预览格式无效');
  return new Blob([bytes], { type });
});

export function useShelfCover(id: string | null | undefined, distance: number) {
  const subscribe = useCallback((notify: () => void) =>
    id ? covers.watch(id, distance, notify) : () => {}, [id, distance]);
  return useSyncExternalStore(subscribe, () => id ? covers.peek(id) : null);
}
