import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFadePresence } from './useFadePresence';
import { useFloatingLayer } from './useFloatingLayer';

interface Notice { message: string; open: boolean }

export function useToast(duration: number) {
  const [notice, setNotice] = useState<Notice>({ message: '', open: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((message: string) => {
    clearTimeout(timer.current);
    setNotice({ message, open: true });
    timer.current = setTimeout(() => setNotice(current => ({ ...current, open: false })), duration);
  }, [duration]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { notice, notify };
}

export function Toast({ message, open }: Notice) {
  const { mounted, shown, ref } = useFadePresence<HTMLDivElement>(open);
  return mounted ? <ToastLayer><div className="toast" ref={ref} data-shown={shown}
    role="status" aria-hidden={!open}>{message}</div></ToastLayer> : null;
}

function ToastLayer({ children }: { children: React.ReactNode }) {
  const layer = useFloatingLayer();
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    host.style.display = 'contents';
    layer.appendChild(host);
    return () => host.remove();
  }, [host, layer]);
  return createPortal(children, host);
}
