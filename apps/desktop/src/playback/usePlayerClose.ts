import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { PlaybackController } from './usePlayback';

export const playerExitDuration = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 125 : 220;

/** Let the webview player fade before the native surface/view is removed. */
export function usePlayerClose(player: PlaybackController) {
  const [closing, setClosing] = useState(false);
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    pending.current = false; setClosing(false);
    return () => { clearTimeout(timer.current); };
  }, [player.open]);
  async function leave(stop: boolean) {
    if (pending.current || player.busy || !player.open) return;
    pending.current = true;
    if (stop && !await player.control({ action: 'stop' })) { pending.current = false; return; }
    setClosing(true);
    timer.current = setTimeout(() => player.hide(), playerExitDuration());
  }
  const cancel = useEffectEvent((event: Event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (player.confirmation.title === null) void leave(false);
  });
  useLayoutEffect(() => {
    if (!player.open) return;
    // Native cancel fires only after menus and other Escape handlers have
    // declined the key. Keep the modal open until the return fade finishes.
    const dialog = document.querySelector<HTMLDialogElement>('dialog.player-layer');
    dialog?.addEventListener('cancel', cancel);
    return () => dialog?.removeEventListener('cancel', cancel);
  }, [player.open]);
  return { closing, close: () => void leave(false), stop: () => void leave(true) };
}
