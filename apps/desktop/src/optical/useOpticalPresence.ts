import { useEffect, useState } from 'react';
import { desktopAvailable } from '../library/gateway';
import { optical, type OpticalPresence } from './gateway';
import { collectionDisc } from '../playback/collectionDiscGateway';
import type { InsertedDisc } from '../playback/collectionDiscs';
import { opticalBindingChanged } from './cdAssociation';

let cachedPresence: OpticalPresence[] | null = null;
const samePresence = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Raw drive presence, including discs that are not associated with a copy yet. */
export function useInsertedDiscs() {
  return useDrivePoll<InsertedDisc>(collectionDisc.drives, [], true, 3000).presence;
}

/** Read-only drive association status. Polling stops when the caller is hidden. */
export function useOpticalPresence(active = true, interval = 15000) {
  return usePresencePoll(active, interval).presence;
}

// Changing CD does not toggle the player off. Refresh its binding immediately
// and distinguish "not checked yet" from a genuinely unlinked disc.
export function usePlayingDisc(mount?: string, token?: string) {
  const key = token && JSON.stringify([mount, token]);
  const { presence, checked } = usePresencePoll(!!token, 15000, key);
  const link = token ? presence.find(item => item.mediaToken === token && item.mountPoint === mount) : undefined;
  return { link, pending: !!key && !link && checked !== key };
}

function usePresencePoll(active: boolean, interval: number, key?: string) {
  return useDrivePoll(optical.presence, cachedPresence || [], active, interval, key, cachePresence);
}

function cachePresence(value: OpticalPresence[]) {
  cachedPresence = value;
}

function useDrivePoll<T>(read: () => Promise<T[]>, initial: T[], active: boolean, interval: number, key?: string, cache?: (value: T[]) => void) {
  const [presence, setPresence] = useState(initial);
  const [checked, setChecked] = useState<string>();
  useEffect(() => {
    if (!active || !desktopAvailable()) return;
    let live = true;
    let polling = false, pending = false;
    function changed() {
      if (polling) pending = true;
      else void poll();
    }
    setChecked(undefined);
    async function poll() {
      if (document.hidden || polling) return;
      polling = true;
      try {
        const value = await read();
        if (live && !pending) {
          cache?.(value);
          setPresence(current => samePresence(current, value) ? current : value);
        }
      } catch { /* A missing drive or locked library is not a library error. */ }
      finally {
        polling = false;
        if (live && pending) { pending = false; void poll(); }
        else if (live) setChecked(key);
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), interval);
    window.addEventListener(opticalBindingChanged, changed);
    document.addEventListener('visibilitychange', poll);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener(opticalBindingChanged, changed);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [active, interval, key, read, cache]);
  return { presence, checked };
}
