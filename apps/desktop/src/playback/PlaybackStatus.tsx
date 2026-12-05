import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFadePresence } from '../ui/useFadePresence';
import type { PlaybackController } from './usePlayback';

interface PlaybackStatusProps { player: PlaybackController; visible: boolean; inspectionId?: string }

export function PlaybackStatus(props: PlaybackStatusProps) {
  const { stopAccepted, snapshot } = props.player;
  if (stopAccepted || snapshot?.phase === 'stopping' || snapshot?.phase === 'stopped') return null;
  return <PlaybackReturnNotice {...props}/>;
}

function PlaybackReturnNotice({ player, visible, inspectionId }: PlaybackStatusProps) {
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    const parent = inspectionId && document.querySelector('dialog.inspection-dialog');
    (parent || document.body).appendChild(host);
  }, [host, inspectionId]);
  useLayoutEffect(() => () => host.remove(), [host]);
  const { ref, mounted, shown, inert } = useFadePresence<HTMLButtonElement>(visible && player.active && !player.open);
  const s = player.snapshot;
  if (!mounted || !s) return null;
  const state = s.paused ? '已暂停' : s.phase === 'loading' ? '读取中' : s.phase === 'buffering' ? '缓冲中' : '播放中';
  return createPortal(<button type="button" ref={ref} className="playback-return" data-shown={shown} inert={inert}
    aria-hidden={inert} onClick={player.show} title="返回播放器">{state} · {s.title || s.source.label}</button>, host);
}
