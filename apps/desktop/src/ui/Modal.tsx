import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useEditorGuard } from './useEditorGuard';
import { enter, leave } from './motion';
import { Icon } from './Icon';
import { LoadingIndicator } from './LoadingIndicator';

export function Modal({ title, children, onClose, hasChanges, busy = false, loading = busy, wide = false, inspection = false, className = '', beforeClose, shared = false, hidden = false }: {
  hasChanges?(): boolean;
  title: string; children: ReactNode | ((close: (afterClose?: () => void) => Promise<void>) => ReactNode); onClose(): void; busy?: boolean; loading?: boolean; wide?: boolean; inspection?: boolean; className?: string; beforeClose?(): Promise<void>; shared?: boolean; hidden?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const [confirm, setConfirm] = useState(false);
  useEditorGuard(hasChanges);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog?.showModal(); if (!shared) enter(dialog, inspection ? 0 : 6);
    return () => {
      dialog?.close();
      if (previous?.isConnected && previous.getClientRects().length && !previous.closest('dialog:not([open]), [popover]:not(:popover-open)')) previous.focus();
      else document.getElementById('tools-toggle')?.focus();
    };
  }, [inspection, shared]);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (hidden) {
      if (dialog.open) dialog.close();
    } else if (!dialog.open) {
      // Reopen without replaying the entry animation when returning from a player.
      dialog.showModal();
    }
  }, [hidden]);
  async function close(afterClose?: () => void) {
    if (busy || closing.current) return;
    // A supplied completion applies an edit or follows a successful save.
    if (!afterClose && hasChanges?.()) { setConfirm(true); return; }
    closing.current = true;
    // Fade the inspection chrome immediately, even while the model reassembles.
    if (inspection && shared) ref.current?.setAttribute('data-exiting', 'true');
    try { await beforeClose?.(); } catch {
      ref.current?.removeAttribute('data-exiting');
      closing.current = false; return;
    }
    ref.current?.setAttribute('data-closing', 'true');
    if (!shared) await leave(ref.current);
    if (!shared) ref.current?.close();
    (afterClose ?? onClose)();
  }
  const content = typeof children === 'function' ? children(close) : children;
  return <><dialog ref={ref} aria-label={title} data-loading={busy || loading || undefined} className={inspection ? `inspection-dialog ${className}` : 'window-modal'}
    onKeyDown={event => {
      if (event.target instanceof Element && event.target.closest('dialog') !== event.currentTarget) return;
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, textarea, a[href], [tabindex]')]
        .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[inert]') && node.getClientRects().length > 0);
      if (!controls.length) { event.preventDefault(); return; }
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}
    onCancel={event => {
      event.preventDefault(); event.stopPropagation();
      // A file input emits a bubbling cancel event when its chooser is dismissed.
      // It is not a request to close this editor (or any enclosing dialog).
      if (event.target === event.currentTarget) void close();
    }}>
    {inspection ? <>
      <button type="button" className="return-button" onClick={() => void close()} disabled={busy}><Icon name="back"/><span className="loading-anchor">放回<LoadingIndicator active={loading}/></span></button>
      {content}
    </> : <section className={`panel-dialog${wide ? ' wide-panel' : ''} ${className}`}>
      <div className="panel-heading" data-window-drag="true"><h2><span className="loading-anchor">{title}<LoadingIndicator active={loading}/></span></h2><button type="button" className="icon-button" aria-label="关闭" disabled={busy} onMouseDown={event => { if (hasChanges) event.preventDefault(); }} onClick={() => void close()}><Icon name="close"/></button></div>
      <div className="panel-body">{content}</div>
    </section>}
  </dialog>
    {confirm && <DiscardChanges onContinue={() => setConfirm(false)} onDiscard={() => {
      setConfirm(false);
      void close(onClose);
    }}/>}
  </>;
}

export function DiscardChanges({ onContinue, onDiscard, quit = false }: {
  onContinue(): void; onDiscard(): void; quit?: boolean;
}) {
  return createPortal(<Modal title="有未保存的更改" className="confirm-dialog" onClose={onContinue}>
    {close => <div onKeyDown={event => { if (event.key !== 'Tab') event.stopPropagation(); }}>
      <div className="confirm-copy"><h3>有未保存的更改</h3>
        <p>{quit ? '退出应用会丢失所有未保存的更改。' : '关闭后，本次修改将丢失。'}</p>
      </div>
      <div className="confirm-actions">
        <button type="button" className="solid-button" autoFocus onClick={() => void close()}>继续编辑</button>
        <button type="button" className="text-button" onClick={() => void close(onDiscard)}>{quit ? '放弃并退出' : '放弃更改'}</button>
      </div>
    </div>}
  </Modal>, document.body);
}
