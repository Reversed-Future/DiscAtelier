import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ui/Icon';
import { MusicControls } from './MusicControls';
import { useFadePresence } from '../ui/useFadePresence';
import type { PlaybackController } from './usePlayback';
import { usePlaybackLayer } from './usePlaybackLayer';
import { QueueHistoryPages } from './QueueHistoryPages';

export function MusicDock({ player }: { player: PlaybackController }) {
  const host = usePlaybackLayer();
  const queue = player.musicQueue;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useFadePresence<HTMLElement>(queue.open);
  const music = player.snapshot?.source.mediaToken === 'local-audio' || !!player.snapshot?.source.playlist.startsWith('netease-song:');
  useEffect(() => {
    if (!queue.open || player.confirmation.title !== null) return;
    const pointer = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.app-context-menu')) return;
      if (!root.current?.contains(event.target as Node)) queue.setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('.app-context-menu:popover-open') || root.current?.querySelector(':popover-open')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); queue.setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', pointer, true); document.removeEventListener('keydown', key, true); };
  }, [queue.open, player.confirmation.title]);
  if (player.open && !music) return null;
  function dismiss() {
    queue.setOpen(false);
    trigger.current?.focus();
  }
  return createPortal(<div className="music-dock" data-player={player.open} ref={root}>
    {queue.open && <div className="music-dock-scrim" aria-hidden="true" onPointerDown={dismiss}/>}
    <section ref={panel.ref} className="music-dock-panel" id="music-queue" role="region" aria-label="播放列表" data-open={queue.open} inert={!queue.open}>
      <header className="music-dock-heading">
        <h3>播放列表</h3>
        <div className="local-dock-heading-actions">
          {music && !player.open && !player.stopAccepted && <button className="icon-button" aria-label="打开播放界面" title="打开播放界面" onClick={player.show}><Icon name="disc"/></button>}
          <button className="icon-button" aria-label="收起播放列表" onClick={dismiss}><Icon name="close"/></button>
        </div>
      </header>
      <QueueHistoryPages player={player} defaultHistory={!music}/>
      {(queue.open || panel.mounted) && <footer className="music-dock-footer">
        {music && <MusicControls player={player}/>}
        {player.error && <p className="form-error" role="alert">{player.error}</p>}
      </footer>}
    </section>
    <button ref={trigger} className="music-dock-trigger" title="播放列表" aria-label={music ? `播放列表 · ${player.snapshot?.title}` : '播放列表'}
      aria-expanded={queue.open} aria-controls="music-queue" onClick={() => queue.setOpen(!queue.open)}>
      <Icon name="list"/><span className="music-dock-indicator" data-playing={music && player.active && !player.snapshot?.paused} data-busy={queue.busy}/>
    </button>
  </div>, host);
}
