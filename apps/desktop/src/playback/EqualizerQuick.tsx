import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { allProfiles, profileState, useEqualizer } from './equalizer';
import { Icon } from '../ui/Icon';

export function EqualizerQuick({ onEdit }: { onEdit(): void }) {
  const { state, busy, save } = useEqualizer();
  const wrapper = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openedByClick = useRef(false);
  const [open, setOpen] = useState(false);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  function close(focus = false) {
    openedByClick.current = false;
    clearTimeout(closeTimer.current);
    list.current?.hidePopover();
    setOpen(false);
    if (focus) trigger.current?.focus({ preventScroll: true });
  }
  function show() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (!state || !list.current || !trigger.current || list.current.matches(':popover-open')) return;
    const rect = trigger.current.getBoundingClientRect();
    const width = Math.max(300, rect.width);
    list.current.style.width = `${width}px`;
    list.current.style.left = `${Math.min(rect.left, innerWidth - width - 8)}px`;
    list.current.showPopover();
    const height = list.current.getBoundingClientRect().height;
    list.current.style.top = `${Math.max(8, rect.top - height - 8)}px`;
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(true); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key, true); };
  }, [open]);
  function scheduleClose() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      if (wrapper.current?.matches(':hover') || list.current?.matches(':hover')) return;
      close();
    }, 220);
  }
  if (!state) return null;
  const active = state.enabled ? allProfiles(state).find(profile => profile.id === state.activeProfile) : null;
  return <span className="equalizer-quick" ref={wrapper} onMouseEnter={show} onMouseLeave={scheduleClose}>
    <button ref={trigger} type="button" className="player-icon-button equalizer-trigger" aria-label="均衡器" title="均衡器"
      aria-expanded={open} onFocus={() => { if (!open) show(); }} onClick={() => {
        if (openedByClick.current) close();
        else { openedByClick.current = true; show(); }
      }}><span>EQ</span></button>
    <div ref={list} inert={!open} popover="manual" className="equalizer-quick-popover" role="dialog" aria-label="均衡器快速切换">
      <header><strong>均衡器</strong><span className="equalizer-quick-actions">
        <button type="button" className="player-icon-button" title="独立窗口" aria-label="在独立窗口调节 EQ"
          onClick={() => { close(); void invoke('equalizer_window_open').catch(() => {}); }}><Icon name="window"/></button>
        <button type="button" className="player-icon-button" title="进入编辑界面" aria-label="进入 EQ 编辑界面"
          onClick={() => { close(); onEdit(); }}><Icon name="edit"/></button>
      </span></header>
      <p className="setting-hint">{active ? `${active.name} · 已启用` : '当前已关闭'}</p>
      <div className="equalizer-quick-grid">
        <button type="button" className="equalizer-quick-option" aria-pressed={!state.enabled}
          onClick={() => { close(true); void save({ ...state, enabled: false }); }}>关闭 EQ</button>
        {allProfiles(state).map(profile => <button type="button" key={profile.id}
          className="equalizer-quick-option" aria-pressed={state.enabled && state.activeProfile === profile.id}
          disabled={busy} onClick={() => { close(true); void save(profileState(state, profile.id)); }}>{profile.name}</button>)}
      </div>
    </div>
  </span>;
}
