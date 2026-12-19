import { useSyncExternalStore } from 'react';

const key = 'discatelier.includeSold.v1';
const changed = 'discatelier:include-sold';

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

export function useIncludeSold() {
  return useSyncExternalStore(subscribe, visible);
}

export function saveIncludeSold(value: boolean) {
  localStorage.setItem(key, String(value));
  window.dispatchEvent(new Event(changed));
}
