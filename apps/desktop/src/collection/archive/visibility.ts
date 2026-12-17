import { useSyncExternalStore } from 'react';

const key = 'discatelier.archiveVisible.v1';
const changed = 'discatelier:archive-visibility';

function visible() {
  try { return localStorage.getItem(key) !== 'false'; }
  catch { return true; }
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

export function useArchiveVisible() {
  return useSyncExternalStore(subscribe, visible);
}

export function saveArchiveVisible(value: boolean) {
  localStorage.setItem(key, String(value));
  window.dispatchEvent(new Event(changed));
}
