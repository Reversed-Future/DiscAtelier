import { useId, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';

function TagChoice({ tag, folded, pressed, onToggle, ref }: {
  tag: string; folded: boolean; pressed: boolean; onToggle(tag: string): void; ref?: Ref<HTMLButtonElement>;
}) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return <motion.button ref={ref} type="button" aria-pressed={pressed} inert={folded || !present}
    data-leaving={!present || undefined} layout={reduced ? false : 'position'}
    initial={{ opacity: 0 }} animate={{ opacity: folded ? 0 : 1 }} exit={{ opacity: 0 }}
    transition={{ duration: reduced ? 0 : .22, ease: [0.23, 1, 0.32, 1], opacity: { duration: reduced ? 0 : .09 } }}
    onClick={() => onToggle(tag)}>{tag}</motion.button>;
}

export function EditionTagChoices({ options, selected, onToggle }: {
  options: string[]; selected: string[]; onToggle(tag: string): void;
}) {
  const id = useId();
  const reduced = useReducedMotion();
  const list = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [layout, setLayout] = useState({ count: options.length, folded: 0, full: 0 });

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    function measure() {
      if (!element || !element.clientWidth) return;
      const buttons = Array.from(element.querySelectorAll<HTMLButtonElement>('button:not([data-leaving])'));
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
        <AnimatePresence initial={false} mode="popLayout">
          {options.map((tag, index) => <TagChoice key={tag} tag={tag} pressed={selected.includes(tag)}
            folded={!expanded && index >= layout.count} onToggle={onToggle}/>)}
        </AnimatePresence>
        <AnimatePresence initial={false} mode="popLayout">
          {!options.length && <motion.small key="empty" className="edition-tag-note" role="status"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : .09 }}>没有匹配的标签</motion.small>}
        </AnimatePresence>
      </div>
    </div>
    <div inert={!overflow}>
      <AnimatePresence initial={false}>
        {overflow && <motion.div key="toggle" className="edition-tag-toggle-row"
          initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduced ? 0 : .18, ease: [0.23, 1, 0.32, 1] }}>
          <button type="button" className="edition-tag-toggle" aria-expanded={expanded} aria-controls={id}
            onClick={() => setExpanded(value => !value)}>{expanded ? '收起标签' : `展开其余 ${options.length - layout.count} 个标签`}</button>
        </motion.div>}
      </AnimatePresence>
    </div>
  </>;
}
