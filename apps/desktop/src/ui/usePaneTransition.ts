import { useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { reduced } from './motion';
import './paneTransition.css';

/** Snapshot just the changing form surface so only one set of controls stays live. */
export function usePaneTransition(host: RefObject<HTMLElement | null>) {
  const active = useRef<ViewTransition | null>(null);
  useLayoutEffect(() => () => {
    active.current?.skipTransition();
    active.current = null;
  }, []);

  return (changed: boolean, update: () => void) => {
    const node = host.current;
    const previous = active.current;
    previous?.skipTransition();
    active.current = null;
    if (!node || (!changed && !previous) || reduced() || !document.startViewTransition) {
      if (node) delete node.dataset.paneTransition;
      update();
      return;
    }
    node.dataset.paneTransition = '';
    const transition = document.startViewTransition(() => {
      if (active.current === transition && node.isConnected) flushSync(update);
    });
    active.current = transition;
    // skipTransition rejects ready even when the DOM update and finished succeed.
    void transition.ready.catch(error => {
      if (error?.name !== 'AbortError') throw error;
    });
    void transition.finished.finally(() => {
      if (active.current === transition) {
        active.current = null;
        delete node.dataset.paneTransition;
      }
    });
  };
}
