import { useSyncExternalStore } from 'react';

function createPreference(key: string) {
  const listeners = new Set<() => void>();
  function read() {
    try { return localStorage.getItem(key) !== 'off'; }
    catch { return true; }
  }
  let enabled = read();
  function subscribe(notify: () => void) {
    listeners.add(notify);
    return () => { listeners.delete(notify); };
  }
  function setEnabled(next: boolean) {
    enabled = next;
    try { localStorage.setItem(key, next ? 'on' : 'off'); } catch { /* Keep the in-memory setting. */ }
    listeners.forEach(notify => notify());
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    enabled = read();
    listeners.forEach(notify => notify());
  });
  return function usePreference() {
    return [useSyncExternalStore(subscribe, () => enabled, () => true), setEnabled] as const;
  };
}

export const useAutoplaySetting = createPreference('discatelier.playback.videoAutoplay');
export const useAutoplayNoticeSetting = createPreference('discatelier.playback.videoAutoplayNotice');
