import { useLayoutEffect, useRef, useState } from 'react';
import { sameDraft } from './draftChanges';

export function useDraftChanges(draft: unknown) {
  const [initial] = useState(() => draft);
  return () => !sameDraft(initial, draft);
}

const editors = new Set<() => boolean>();
const listeners = new Set<() => void>();
export const hasOpenEditors = () => editors.size > 0;
export const hasUnsavedChanges = () => Array.from(editors).some(check => check());
export function subscribeEditors(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useEditorGuard(check?: () => boolean) {
  const latest = useRef(check);
  const enabled = !!check;
  useLayoutEffect(() => { latest.current = check; });
  useLayoutEffect(() => {
    if (!enabled) return;
    const read = () => latest.current?.() ?? false;
    editors.add(read);
    if (editors.size === 1) listeners.forEach(notify => notify());
    return () => {
      editors.delete(read);
      if (!editors.size) listeners.forEach(notify => notify());
    };
  }, [enabled]);
}
