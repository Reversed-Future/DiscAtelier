import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Put the player in the browser's top layer so an open collection detail
 * dialog stays mounted underneath and returns without a shelf flash. */
export function PlayerLayer({ children, onDismiss }: { children: ReactNode; onDismiss(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="player-layer" aria-label="播放器"
    onClose={event => {
      // A native close bypasses the player's return button. Ignore nested dialogs
      // and queued close events from a layer that was already reopened.
      const dialog = event.currentTarget;
      if (event.target === dialog && dialog.isConnected && !dialog.open) onDismiss();
    }}>{children}</dialog>;
}
