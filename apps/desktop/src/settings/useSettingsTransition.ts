import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reduced } from '../ui/motion';
import type { SectionId } from './settingsDirectory';

// Keep the live settings form and its background jobs in React. Only the outgoing
// viewport needs a visual copy, and only until its local fade finishes.
function freezeViewport(node: HTMLElement) {
  const copy = document.createElement('div');
  copy.className = 'settings-content settings-echo';
  // The tab strip can appear, wrap or disappear. Keep the outgoing form at
  // its original height, anchored to the unchanged bottom of the workspace.
  copy.style.height = `${node.getBoundingClientRect().height}px`;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  for (const child of node.children) {
    if (!child.hasAttribute('hidden')) copy.append(child.cloneNode(true));
  }
  copy.querySelectorAll('[hidden], [inert], [popover]').forEach(item => item.remove());
  copy.querySelectorAll('[id]').forEach(item => item.removeAttribute('id'));
  copy.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(input => {
    input.value = '•'.repeat(input.value.length);
    input.removeAttribute('value');
  });
  node.before(copy);
  copy.scrollTop = node.scrollTop;
  copy.scrollLeft = node.scrollLeft;
  return copy;
}

export function useSettingsTransition(host: RefObject<HTMLDivElement | null>, section: SectionId) {
  const outgoing = useRef(new Map<SectionId, HTMLElement>());
  const entering = useRef<Animation | null>(null);
  const start = useRef(1);
  const resumeScroll = useRef(0);
  useLayoutEffect(() => {
    const layers = outgoing.current;
    return () => {
      entering.current?.cancel();
      layers.forEach(layer => layer.remove());
      layers.clear();
    };
  }, []);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    node.scrollTop = resumeScroll.current;
    resumeScroll.current = 0;
    if (start.current < 1) {
      entering.current = node.animate([{opacity: start.current}, {opacity: 1}],
        {duration: 135, easing: 'cubic-bezier(.23,1,.32,1)'});
      start.current = 1;
    }
  }, [host, section]);

  return (next: SectionId) => {
    const node = host.current;
    if (!node || next === section) return;
    const layers = outgoing.current;
    if (reduced()) {
      entering.current?.cancel();
      layers.forEach(layer => layer.remove());
      layers.clear();
      return;
    }
    const returning = layers.get(next);
    resumeScroll.current = returning?.scrollTop ?? 0;
    start.current = returning ? Number(getComputedStyle(returning).opacity) : 0;
    const opacity = Number(getComputedStyle(node).opacity);
    entering.current?.cancel();
    returning?.remove();
    layers.delete(next);
    if (opacity === 0) return;
    const copy = freezeViewport(node);
    layers.set(section, copy);
    const fade = copy.animate([{opacity}, {opacity: 0}], {duration: 105, fill: 'forwards'});
    fade.onfinish = () => {
      if (layers.get(section) === copy) layers.delete(section);
      copy.remove();
    };
  };
}
