import { useEffect, useLayoutEffect, useState } from 'react';

function activeLayer(preferredSelector?: string): HTMLElement {
  const preferred = preferredSelector && document.querySelector<HTMLDialogElement>(preferredSelector);
  if (preferred) return preferred;
  const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]:not(:has(> .confirm-dialog))');
  return dialogs[dialogs.length - 1] || document.body;
}

function observeLayers(update: () => void) {
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes'
      ? record.target instanceof HTMLDialogElement
      : [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches('dialog') || node.querySelector('dialog'))))) update();
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  return observer;
}

// Native dialogs occupy the top layer. Floating controls follow the visible
// dialog while their controllers remain mounted at the application root.
export function useFloatingLayer(preferredSelector?: string) {
  const [host, setHost] = useState<HTMLElement>(document.body);
  useEffect(() => {
    const update = () => setHost(activeLayer(preferredSelector));
    update();
    const observer = observeLayers(update);
    return () => observer.disconnect();
  }, [preferredSelector]);
  return host;
}

// Carry the mounted controls across the native modal boundary before paint.
// Changing a React portal's target instead recreates the controls after the dialog disappears.
export function useDockLayer() {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.style.display = 'contents';
    return element;
  });
  useLayoutEffect(() => {
    function attach() {
      const layer = activeLayer();
      if (host.parentNode !== layer) layer.appendChild(host);
    }
    attach();
    const observer = observeLayers(attach);
    return () => { observer.disconnect(); host.remove(); };
  }, [host]);
  return host;
}
