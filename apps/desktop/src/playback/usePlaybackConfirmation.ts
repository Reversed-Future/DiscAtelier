import { useEffect, useRef, useState } from 'react';

export function usePlaybackConfirmation() {
  const [title, setTitle] = useState<string | null>(null);
  const pending = useRef<((accepted: boolean) => void) | null>(null);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);
  function ask(currentTitle: string, trigger: Element | null) {
    return new Promise<boolean>(resolve => {
      pending.current = accepted => {
        resolve(accepted);
        if (!accepted && trigger instanceof HTMLElement) requestAnimationFrame(() => {
          if (trigger.isConnected && !trigger.closest('[inert], dialog:not([open])')) trigger.focus({ preventScroll: true });
        });
      };
      setTitle(currentTitle);
    });
  }
  function answer(accepted: boolean) {
    const resolve = pending.current;
    pending.current = null;
    setTitle(null);
    resolve?.(accepted);
  }
  return { title, ask, answer };
}
