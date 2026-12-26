import { useSyncExternalStore } from 'react';
import type { KeydbProgress, KeydbStatus } from './gateway';

// This view outlives the settings dialog. Closing a tab only detaches its listener.
interface View {
  status: KeydbStatus | null;
  downloading: boolean;
  downloadProgress: KeydbProgress | null;
  keyMessage: string;
  updateError: string;
}
let view: View = { status: null, downloading: false, downloadProgress: null, keyMessage: '', updateError: '' };
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export const playbackSettingsView = () => view;
export function showPlaybackSettings(change: Partial<View>) {
  view = { ...view, ...change };
  listeners.forEach(notify => notify());
}
export const usePlaybackSettingsView = () => useSyncExternalStore(subscribe, playbackSettingsView);
