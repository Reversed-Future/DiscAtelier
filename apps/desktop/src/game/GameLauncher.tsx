import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import { DisclosureSection } from '../ui/DisclosureBody';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { SwitchPane } from '../ui/SwitchPane';
import '../playback/collectionDiscAction.css';
import './launcher.css';

type Action = 'choose' | 'launch' | 'unlink';
export function GameLauncher({editionId}:{editionId:string}) {
  const [path, setPath] = useState<string | null>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState('');
  const primary = useRef<HTMLButtonElement>(null);
  const ticket = useRef(0);
  useEffect(() => {
    const id = ++ticket.current;
    void invoke<string | null>('game_launcher', { editionId, action:'read' }).then(value => {
      if (id === ticket.current) setPath(value);
    }, cause => {
      if (id === ticket.current) { setError(errorMessage(cause)); setPath(null); }
    });
    return () => { ticket.current++; };
  }, [editionId]);

  async function act(action:Action, dismiss?:()=>Promise<void>) {
    if (busy || path === undefined) return;
    const id = ++ticket.current;
    setBusy(action);
    try {
      const result = await invoke<string | null>('game_launcher', { editionId, action });
      if (ticket.current !== id) return;
      if (action === 'launch') {
        setError('');
        // Keep the button locked through the second click of a double-click.
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
      if (ticket.current !== id) return;
      if (result !== path) {
        await dismiss?.();
        if (ticket.current !== id) return;
        setPath(result);
        setError('');
        if (!result) primary.current?.focus({preventScroll:true});
      }
    } catch (cause) {
      if (ticket.current === id) setError(errorMessage(cause));
    } finally {
      if (ticket.current === id) setBusy(undefined);
    }
  }

  const label = busy === 'launch' ? '正在启动' : path ? '启动游戏' : '关联游戏';
  const disabled = !!busy || path === undefined;
  return <div className="collection-disc-action header-action game-launcher" aria-busy={path === undefined}>
    <div className="disc-play-line">
      <button type="button" className="disc-play-action" ref={primary}
        aria-label={label} aria-disabled={disabled} title={path || '选择本地游戏程序 (.exe)'}
        onClick={()=>void act(path ? 'launch' : 'choose')}>
        <Icon name="play"/>
        <span className="pane-stack"><AnimatePresence initial={false}>
          {path !== undefined && <SwitchPane key={label}>{label}</SwitchPane>}
        </AnimatePresence></span>
      </button>
      <AnimatePresence initial={false}>
        {path && <SwitchPane key="options">
          <button type="button" className="icon-button" disabled={disabled} title="管理游戏关联"
            aria-label="管理游戏关联" onClick={()=>setOpen(true)}><Icon name="settings"/></button>
        </SwitchPane>}
      </AnimatePresence>
    </div>
    <AnimatePresence initial={false}>
      {!open && error && <DisclosureSection key="error"><div className="form-error" role="alert">{error}</div></DisclosureSection>}
    </AnimatePresence>
    {path && open && createPortal(<Modal title="游戏启动程序" className="game-program" busy={!!busy}
      loading={false} onClose={()=>setOpen(false)}>
      {dismiss=><>
        <p dir="auto">{path}</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="form-footer">
          <button type="button" className="text-button" disabled={!!busy} onClick={()=>void act('unlink',dismiss)}>解除关联</button>
          <button type="button" className="solid-button" disabled={!!busy} onClick={()=>void act('choose',dismiss)}>更换程序</button>
        </div>
      </>}
    </Modal>, document.body)}
  </div>;
}
