import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../library/gateway';

export function useCatalogLookup(onError: (message: string) => void) {
  const current = useRef<{ id?: string } | null>(null);
  const [operation, setOperation] = useState<'lookup' | 'page' | null>(null);
  function release() {
    const request = current.current;
    current.current = null;
    if (request?.id) void invoke('catalog_lookup_end', { id: request.id }).catch(() => {});
  }
  useEffect(() => release, []);
  function stop() { release(); setOperation(null); }
  async function run<T>(read: (id: string) => Promise<T>, apply: (result: T) => void, kind: 'lookup' | 'page' = 'lookup') {
    if (current.current) return;
    const request: { id?: string } = {};
    current.current = request;
    setOperation(kind);
    onError('');
    try {
      const id = await invoke<string>('catalog_lookup_begin');
      if (current.current !== request) {
        await invoke('catalog_lookup_end', { id });
        return;
      }
      request.id = id;
      const result = await read(id);
      if (current.current === request) apply(result);
    } catch (cause) {
      if (current.current === request) onError(errorMessage(cause));
    } finally {
      if (current.current === request) stop();
    }
  }
  return { pending: operation !== null, paging: operation === 'page', run, stop };
}
