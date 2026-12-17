import { useEffect, useState } from 'react';
import { desktopAvailable } from '../library/gateway';
import { optical, type OpticalPresence } from './gateway';

let cachedPresence: OpticalPresence[] | null = null;
const samePresence = (left: OpticalPresence[], right: OpticalPresence[]) => JSON.stringify(left) === JSON.stringify(right);

/** Raw drive presence, including discs that are not associated with a copy yet. */
export function useOpticalInserted(active = true, interval = 3000) {
  const [inserted, setInserted] = useState(false);
  useEffect(() => {
    if (!active || !desktopAvailable()) return;
    let live = true;
    async function poll() {
      try {
        const drives = await optical.list();
        if (live) setInserted(drives.some(drive => !!drive.medium));
      } catch { /* A missing drive is not a library error. */ }
    }
    void poll();
    const timer = setInterval(() => void poll(), interval);
    return () => { live = false; clearInterval(timer); };
  }, [active, interval]);
  return inserted;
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
  const [presence, setPresence] = useState<OpticalPresence[]>(() => cachedPresence || []);
  const [checked, setChecked] = useState<string>();
  useEffect(() => {
    if (!active || !desktopAvailable()) return;
    let live = true;
    let polling = false;
    setChecked(undefined);
    async function poll() {
      if (document.hidden || polling) return;
      polling = true;
      try {
        const value = await optical.presence();
        if (live) {
          cachedPresence = value;
          setPresence(current => samePresence(current, value) ? current : value);
        }
      } catch { /* A missing drive or locked library is not a library error. */ }
      finally {
        polling = false;
        if (live) setChecked(key);
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), interval);
    if (key) document.addEventListener('visibilitychange', poll);
    return () => {
      live = false;
      clearInterval(timer);
      if (key) document.removeEventListener('visibilitychange', poll);
    };
  }, [active, interval, key]);
  return { presence, checked };
}
