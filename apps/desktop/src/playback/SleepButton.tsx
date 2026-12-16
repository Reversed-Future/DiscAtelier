import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { time } from './gateway';
import type { SleepTimer } from './useSleepTimer';

export function SleepButton({ timer, cd, disabled }: { timer: SleepTimer; cd: boolean; disabled: boolean }) {
  const [minutes, setMinutes] = useState('30');
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { plan } = timer;
  const album = cd ? '本张 CD 结束' : '当前专辑结束';
  const status = plan.mode === 'countdown' ? time(Math.max(0, Math.ceil((plan.deadline - now) / 1000)))
    : plan.mode === 'track' ? '当前曲目结束' : plan.mode === 'album' ? album : '未开启';
  function position() {
    const anchor = button.current, target = panel.current;
    if (!anchor || !target) return;
    const rect = anchor.getBoundingClientRect(), zoom = anchor.currentCSSZoom || 1;
    target.style.setProperty('--eq-trigger-left', Math.max(8, (rect.left + rect.width / 2) / zoom - 150) + 'px');
    target.style.setProperty('--eq-trigger-top', rect.top / zoom + 'px');
  }
  function close(focus = false) {
    panel.current?.hidePopover(); setOpen(false);
    if (focus) button.current?.focus({ preventScroll: true });
  }
  function choose(value: Parameters<SleepTimer['choose']>[0]) {
    setNow(Date.now());
    void timer.choose(value);
    close(true);
  }
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!button.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(true); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', position);
    };
  }, [open]);
  useEffect(() => {
    if (plan.mode !== 'countdown') return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [plan]);
  return <span className="sleep-button" onBlur={e => {
    if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
  }}>
    <button type="button" className="player-icon-button" ref={button} aria-label="定时停止" disabled={disabled && plan.mode === 'off'}
      title={'定时停止 · ' + status} aria-expanded={open} aria-pressed={plan.mode !== 'off'}
      onClick={() => {
        if (open) return close();
        position(); panel.current?.showPopover(); setOpen(true);
      }}><Icon name="sleep"/></button>
    <div className="equalizer-quick-popover" ref={panel} popover="manual" role="dialog" aria-label="定时停止" inert={!open}>
      <div className="equalizer-quick-panel sleep-options">
        <header><strong>定时停止</strong><span>{status}</span></header>
        <div className="sleep-presets">{[15, 30, 60].map(n =>
          <button key={n} type="button" className="equalizer-quick-option" onClick={() => choose(n)}>{n} 分钟</button>)}</div>
        <form onSubmit={event => { event.preventDefault(); choose(Number(minutes)); }}>
          <input type="number" aria-label="自定义分钟数" required min={1} max={1440} step={1}
            value={minutes} onChange={e => setMinutes(e.target.value)}/>
          <span>分钟后</span><button type="submit" className="text-button">开始倒计时</button>
        </form>
        <div className="equalizer-quick-grid">
          <button type="button" className="equalizer-quick-option" aria-pressed={plan.mode === 'track'} onClick={() => choose('track')}>当前曲目结束</button>
          <button type="button" className="equalizer-quick-option" aria-pressed={plan.mode === 'album'} onClick={() => choose('album')}>{album}</button>
        </div>
        <button type="button" className="text-button" disabled={plan.mode === 'off'} onClick={() => choose('off')}>取消定时</button>
      </div>
    </div>
  </span>;
}
