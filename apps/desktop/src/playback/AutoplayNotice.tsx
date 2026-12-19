import { useRef } from 'react';
import type { useVideoAutoplay } from './useVideoAutoplay';
import './autoplay.css';

export function AutoplayNotice({ auto }: { auto: ReturnType<typeof useVideoAutoplay> }) {
  const { notice, tail, label, fraction } = auto;
  const countdown = useRef({ tail, label, fraction });
  const handoff = useRef(false);
  if (!notice.inert) {
    if (tail && !auto.switching) countdown.current = { tail, label, fraction };
    handoff.current = auto.switching;
  }
  const last = countdown.current;
  const switching = handoff.current;
  if (!notice.mounted) return null;
  return <div ref={notice.ref} className="autoplay-notice" data-visible={notice.shown} inert={notice.inert}>
    <div className="autoplay-countdown" inert={switching}>
      <span className="autoplay-clock" aria-hidden="true">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" pathLength="1" strokeDasharray="1"
          strokeDashoffset={1 - last.fraction}/></svg>
        {last.tail}
      </span>
      <span role="status" aria-label={`${last.tail} 秒后播放下一集 ${last.label}`}>秒后播放下一集</span>
      {last.label && <span className="autoplay-next" title={last.label}>{last.label}</span>}
      <button type="button" onClick={auto.cancel} aria-label="取消本次连播">取消本次</button>
    </div>
    <span className="autoplay-switching" inert={!switching}>正在切换下一集</span>
  </div>;
}
