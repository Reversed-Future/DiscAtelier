import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useFadePresence } from '../ui/useFadePresence';
import type { PlaybackController } from './usePlayback';

interface PlaybackStatusProps { player: PlaybackController; visible: boolean }

export function PlaybackStatus(props: PlaybackStatusProps) {
  const { stopAccepted, snapshot } = props.player;
  if (stopAccepted || snapshot?.phase === 'stopping' || snapshot?.phase === 'stopped') return null;
  return <PlaybackReturnNotice {...props}/>;
}

// Match the taskbar grace period. A pending queue start or optical scan can take
// longer. Repeated polls of the same gap must not restart the dismissal timer.
const endGrace = 1200;

function PlaybackReturnNotice({ player, visible }: PlaybackStatusProps) {
  const s = player.snapshot;
  const state = s?.paused ? '已暂停' : s?.phase === 'loading' ? '读取中' : s?.phase === 'buffering' ? '缓冲中' : '播放中';
  const label = player.active && s ? state + ' · ' + (s.title || s.source.label) : '';
  const gap = !s || s.phase === 'ended';
  const [last, setLast] = useState(label);
  const [expired, setExpired] = useState(false);
  useLayoutEffect(() => {
    if (label) { setLast(label); setExpired(false); return; }
    if (!gap) { setExpired(true); return; }
    if (player.switching || !last) return;
    const timer = setTimeout(() => setExpired(true), endGrace);
    return () => clearTimeout(timer);
  }, [label, gap, last, player.switching]);

  const hold = gap && !!last && !expired;
  const { ref, mounted, shown, inert } = useFadePresence<HTMLButtonElement>(visible && !player.open && (!!label || hold));
  if (!mounted) return null;
  return <button type="button" ref={ref} className="playback-return" data-shown={shown} inert={inert}
    disabled={!label} aria-hidden={inert} aria-label={label || last} onClick={player.show} title="返回播放器">
    <ReturnLabel text={label || last}/>
  </button>;
}

function ReturnLabel({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null);
  const current = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const host = box.current, content = current.current;
    if (!host || !content) return;
    // The portal can still be in a closed dialog during the return frame.
    // Measure the intrinsic label once attached and again after font loading.
    const measure = () => {
      const width = content.offsetWidth;
      if (width) host.style.width = width + 1 + 'px';
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [text]);
  return <span className="return-label" ref={box} aria-hidden="true">
    <AnimatePresence initial={false}>
      <motion.span key={text} ref={current} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0 : .105 } }}
        transition={{ duration: reduced ? 0 : .135, ease: [.23, 1, .32, 1] }}>{text}</motion.span>
    </AnimatePresence>
  </span>;
}
