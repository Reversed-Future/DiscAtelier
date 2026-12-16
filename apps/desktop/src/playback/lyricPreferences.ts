import { useEffect, useState, useSyncExternalStore } from 'react';
import { lyricOrder } from './lyricOrder';

const listeners = new Set<() => void>();
const memory = new Map<string, string>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => { listeners.delete(listener); window.removeEventListener('storage', listener); };
}
function read(key: string) {
  if (memory.has(key)) return memory.get(key)!;
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try {
    if (key.startsWith('session:')) memory.set(key, value);
    else {
      if (value === 'auto') localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      memory.delete(key);
    }
  } catch { memory.set(key, value); }
  for (const listener of listeners) listener();
}

export function useLyricLayers() {
  const translation = 'discatelier.lyrics.translation';
  const romanization = 'discatelier.lyrics.romanization';
  const translated = useSyncExternalStore(subscribe, () => read(translation) !== 'off');
  const romanized = useSyncExternalStore(subscribe, () => read(romanization) === 'on');
  return { translated, romanized,
    toggleTranslation: () => write(translation, translated ? 'off' : 'on'),
    toggleRomanization: () => write(romanization, romanized ? 'off' : 'on') };
}

export async function lyricStorageKey(kind: 'order' | 'offset', binding: string) {
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(binding));
    return 'discatelier.lyrics.' + kind + '.' + btoa(String.fromCharCode(...new Uint8Array(bytes)));
  } catch { return 'session:' + kind + ':' + binding; }
}

// Keep paths out of persisted keys. A different binding must never inherit
// the previous track's order while its digest is being calculated.
export function useLocalLyricOrder(copyId: string, path: string) {
  const binding = path && copyId ? JSON.stringify([copyId, path]) : '';
  const [resolved, setResolved] = useState<{ binding: string; key: string }>();
  useEffect(() => {
    if (!binding) return;
    let live = true;
    async function resolve() {
      const key = await lyricStorageKey('order', binding);
      if (live) setResolved({ binding, key });
    }
    void resolve();
    return () => { live = false; };
  }, [binding]);
  const key = resolved?.binding === binding ? resolved.key : '';
  const order = useSyncExternalStore(subscribe, () => key ? lyricOrder(read(key)) : 'auto');
  return { order, ready: !binding || !!key, change: (value: string) => { if (key) write(key, lyricOrder(value)); } };
}
