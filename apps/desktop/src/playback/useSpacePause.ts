import { useEffect, useRef } from 'react';
import type { PlaybackController } from './usePlayback';
import { playbackSource } from './playbackSource';

export function editingText(event: KeyboardEvent) {
  const target = event.target;
  if (event.isComposing || event.keyCode === 229) return true;
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest('textarea, [role="textbox"], [role="searchbox"]')) return true;
  return target instanceof HTMLInputElement &&
    !['range','checkbox','radio','button','submit','reset','file','image','color'].includes(target.type);
}

/** One listener across video, music, CD and background audio playback. */
export function useSpacePause(player: PlaybackController) {
  const live = useRef(player);
  live.current = player;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.code !== 'Space' && event.key !== ' ') || event.defaultPrevented ||
          event.ctrlKey || event.altKey || event.metaKey || editingText(event)) return;
      const current = live.current;
      const s = current.snapshot;
      if (!current.active || !s || current.stopAccepted || s.phase === 'stopping' ||
          current.confirmation.title !== null || (!current.open && !playbackSource(s.source).audio)) return;
      // Consume repeats too, so holding Space cannot click the focused button.
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || current.busy || document.querySelector('.player-view[data-closing="true"]')) return;
      void current.control({ action: 'pause', paused: !s.paused });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
}
