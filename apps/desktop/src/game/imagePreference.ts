import { useSyncExternalStore } from 'react';

const key = 'discatelier.game.showRatedImages.v1';
const changed = 'discatelier:game-rated-images';

function visible() {
  try { return localStorage.getItem(key) === 'true'; }
  catch { return false; }
}

function subscribe(refresh: () => void) {
  function sync(event: StorageEvent) {
    if (event.key === key || event.key === null) refresh();
  }
  window.addEventListener('storage', sync);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener('storage', sync);
    window.removeEventListener(changed, refresh);
  };
}

export function useShowRatedImages() {
  return useSyncExternalStore(subscribe, visible);
}

export function saveShowRatedImages(value: boolean) {
  localStorage.setItem(key, String(value));
  window.dispatchEvent(new Event(changed));
}
