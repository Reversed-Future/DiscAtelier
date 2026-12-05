import { useLayoutEffect, useRef } from 'react';
import { settleContent } from './motion';

/** Keep a single live form or list while its contents change. */
export function usePaneChange<T extends HTMLElement>(page: unknown) {
  const body = useRef<T>(null);
  const previous = useRef(page);
  useLayoutEffect(() => {
    if (previous.current !== page) settleContent(body.current);
    previous.current = page;
  }, [page]);
  return body;
}
