import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Descriptor } from '../library/types';

type Placement = 'auto' | 'above' | 'below';

function positionMenu(menu: HTMLDivElement, rect: DOMRect, alignRight: boolean, placement: Placement, maxHeight?: number) {
  const below = innerHeight - 8 - rect.bottom - 5;
  if (placement === 'below') {
    menu.style.maxHeight = `${Math.max(0, Math.min(maxHeight ?? 240, below))}px`;
  }
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const left = alignRight ? rect.right - width : rect.left;
  const above = placement === 'above' || (placement === 'auto' && height > below);
  menu.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, above ? rect.top - height - 5 : rect.bottom + 5)}px`;
}

export function Select({ label, value, options, onChange, disabled = false, columns, maxHeight, placement = 'auto', fitContent = false, className }: {
  label: string; value: string; options: Descriptor[]; onChange(value: string): void; disabled?: boolean;
  columns?: number; maxHeight?: number; placement?: Placement; fitContent?: boolean; className?: string;
}) {
  const id = useId();
  const wrapper = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = options.findIndex(option => option.id === value);
  function close(focus = false) {
    const menu = list.current;
    if (menu) {
      menu.hidePopover();
      menu.inert = true;
    }
    setOpen(false);
    if (focus) trigger.current?.focus({ preventScroll: true });
  }
  function show() {
    if (disabled || !list.current || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const menu = list.current;
    const available = Math.max(1, innerWidth - 16);
    menu.style.maxHeight = maxHeight ? `${maxHeight}px` : '';
    menu.classList.toggle('select-grid', !!columns);
    menu.style.gridTemplateColumns = columns ? `repeat(${columns}, ${fitContent ? 'max-content' : 'minmax(0, 1fr)'})` : '';
    menu.style.width = fitContent ? 'max-content' : `${Math.max(columns ? 210 : 110, rect.width)}px`;
    menu.style.maxWidth = fitContent ? 'none' : '';
    menu.inert = false;
    menu.showPopover();
    if (fitContent && menu.offsetWidth > available) {
      menu.style.gridTemplateColumns = 'minmax(0, 1fr)';
      menu.style.maxWidth = `${available}px`;
    }
    positionMenu(menu, rect, fitContent, placement, maxHeight);
    setOpen(true);
    list.current.querySelectorAll<HTMLButtonElement>('button')[Math.max(0, selected)]?.focus();
  }
  useLayoutEffect(() => {
    const button = trigger.current, menu = list.current;
    if (!open || !button || !menu) return;
    const outside = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(true); } };
    const resize = () => close();
    const follow = () => positionMenu(menu, button.getBoundingClientRect(), fitContent, placement, maxHeight);
    // A bottom drawer can still be expanding when its menu opens.
    const observer = placement === 'below' ? new ResizeObserver(follow) : null;
    if (observer) {
      for (let node = button.parentElement; node; node = node.parentElement) observer.observe(node);
    }
    // Top-layer popovers stay fixed when an editor or nested panel scrolls.
    // Only follow ancestors of the trigger, never the option list itself.
    const scroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(button)) {
        follow();
      }
    };
    const visibility = new IntersectionObserver(entries => {
      if (!entries[entries.length - 1].isIntersecting && menu.matches(':popover-open')) close();
    });
    visibility.observe(button);
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      visibility.disconnect();
      document.removeEventListener('scroll', scroll, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', resize);
    };
  }, [open, fitContent, placement, maxHeight]);
  return <span className={`select-control${className ? ` ${className}` : ''}`} ref={wrapper}>
    <button type="button" ref={trigger} className="select-trigger" role="combobox" aria-label={label} aria-expanded={open} aria-haspopup="listbox" aria-controls={id} disabled={disabled}
      onClick={() => open ? close(true) : show()} onKeyDown={event => { if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); show(); } }}>
      <span>{options[selected]?.label || ''}</span>
    </button>
    <div ref={list} id={id} popover="manual" role="listbox" aria-label={label} className="select-list" onKeyDown={event => {
      const buttons = [...list.current!.querySelectorAll<HTMLButtonElement>('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next: Record<string, number> = { ArrowDown: Math.min(buttons.length - 1, index + 1), ArrowUp: Math.max(0, index - 1), Home: 0, End: buttons.length - 1 };
      if (event.key in next) { event.preventDefault(); buttons[next[event.key]]?.focus(); }
      if (event.key === 'Tab') close(true);
    }}>
      {options.map(option => <button type="button" key={option.id} role="option" tabIndex={-1} aria-selected={option.id === value} className="select-option" onClick={() => { close(true); onChange(option.id); }}>{option.label}</button>)}
    </div>
  </span>;
}
