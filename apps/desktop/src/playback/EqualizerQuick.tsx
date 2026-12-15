import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { allProfiles, profileState, useEqualizer } from './equalizer';
import { Icon } from '../ui/Icon';

export function EqualizerQuick({ onEdit }: { onEdit(): void }) {
  const { state, busy, save } = useEqualizer();
  const wrapper = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const openedByClick = useRef(false);
  const [open, setOpen] = useState(false);
  function close(focus = false) {
    openedByClick.current = false;
    list.current?.hidePopover();
    setOpen(false);
    if (focus) trigger.current?.focus({ preventScroll: true });
  }
  function show() {
    if (!state || !list.current || !trigger.current || list.current.matches(':popover-open')) return;
    const rect = trigger.current.getBoundingClientRect();
    // Convert screen coordinates to the maximized player's scaled CSS pixels.
    const zoom = trigger.current.currentCSSZoom || 1;
    list.current.style.setProperty('--eq-trigger-left', rect.left / zoom + 'px');
    list.current.style.setProperty('--eq-trigger-top', rect.top / zoom + 'px');
    list.current.showPopover();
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
  if (!state) return null;
  const active = state.enabled ? allProfiles(state).find(profile => profile.id === state.activeProfile) : null;
  return <span className="equalizer-quick" ref={wrapper} onMouseEnter={show} onMouseLeave={() => close()}>
    <button ref={trigger} type="button" className="player-icon-button equalizer-trigger" aria-label="均衡器" title="均衡器"
      aria-expanded={open} onFocus={() => { if (!open) show(); }} onClick={() => {
        if (openedByClick.current) close();
        else { openedByClick.current = true; show(); }
      }}><span>EQ</span></button>
    <div ref={list} inert={!open} popover="manual" className="equalizer-quick-popover" role="dialog" aria-label="均衡器快速切换">
      <div className="equalizer-quick-panel">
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
    </div>
  </span>;
}
