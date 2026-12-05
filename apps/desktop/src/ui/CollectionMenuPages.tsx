import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';

function Page({ artist, children, onHeight, ref }: {
  artist: boolean; children: ReactNode; onHeight(height: number): void; ref?: Ref<HTMLDivElement>;
}) {
  const content = useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const node = content.current;
    if (!node || !present) return;
    const measure = () => { if (node.offsetHeight) onHeight(node.offsetHeight); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [onHeight, present]);
  const offset = reduced ? 0 : artist ? 5 : -5;
  return <motion.div ref={ref} inert={!present} initial={{ opacity: 0, x: offset }}
    animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: offset }}
    transition={{ duration: reduced ? 0 : .16, ease: [0.23, 1, 0.32, 1] }}>
    <div ref={content} className={artist ? undefined : 'collection-menu-main'}>{children}</div>
  </motion.div>;
}

export function CollectionMenuPages({ showArtist, artist, children }: {
  showArtist: boolean; artist: ReactNode; children: ReactNode;
}) {
  const [height, setHeight] = useState<number>();
  return <div className="collection-menu-pages" style={{ height }}>
    <AnimatePresence initial={false} mode="popLayout">
      <Page key={showArtist ? 'artist' : 'menu'} artist={showArtist} onHeight={setHeight}>
        {showArtist ? artist : children}
      </Page>
    </AnimatePresence>
  </div>;
}
