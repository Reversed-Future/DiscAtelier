import { useId, useLayoutEffect, useRef, useState } from 'react';

export function EditionTagChoices({ options, selected, onToggle }: {
  options: string[]; selected: string[]; onToggle(tag: string): void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [layout, setLayout] = useState({ count: options.length, folded: 0, full: 0 });

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    function measure() {
      if (!element || !element.clientWidth) return;
      const buttons = Array.from(element.querySelectorAll('button'));
      let row = 0, lastTop = -1, count = 0, bottom = 0;
      for (const button of buttons) {
        if (button.offsetTop !== lastTop) {
          row++;
          lastTop = button.offsetTop;
        }
        if (row > 2) break;
        count++;
        bottom = Math.max(bottom, button.offsetTop + button.offsetHeight);
      }
      const full = element.offsetHeight;
      const folded = count === buttons.length ? full : bottom + parseFloat(getComputedStyle(element).paddingBottom);
      setLayout(prev => prev.count === count && prev.folded === folded && prev.full === full
        ? prev : { count, folded, full });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [options]);

  const overflow = options.length > layout.count;
  return <>
    <div className="edition-tag-viewport" id={id}
      style={{ height: layout.full ? (expanded ? layout.full : layout.folded) : undefined }}>
      <div className="edition-tag-choices" role="group" aria-label="已有标签" ref={list}>
        {options.map((tag, index) => <button key={tag} type="button" aria-pressed={selected.includes(tag)}
          inert={!expanded && index >= layout.count} onClick={() => onToggle(tag)}>{tag}</button>)}
      </div>
    </div>
    {overflow && <button type="button" className="edition-tag-toggle" aria-expanded={expanded} aria-controls={id}
      onClick={() => setExpanded(value => !value)}>{expanded ? '收起标签' : `展开其余 ${options.length - layout.count} 个标签`}</button>}
  </>;
}
