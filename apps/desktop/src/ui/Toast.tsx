import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFadePresence } from './useFadePresence';
import { useDockLayer } from './useFloatingLayer';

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

export function Toast(notice: Notice) {
  return <NoticeStack notice={notice}/>;
}

/** Keep the three notices in one layout, including inside the native detail dialog. */
export function NoticeStack({ notice, children }: { notice: Notice; children?: React.ReactNode }) {
  const host = useDockLayer();
  const { mounted, shown, ref } = useFadePresence<HTMLDivElement>(notice.open);
  return createPortal(<div className="notice-stack">
    {children}
    {mounted && <div className="toast" ref={ref} data-shown={shown}
      role="status" aria-hidden={!notice.open}>{notice.message}</div>}
  </div>, host);
}
