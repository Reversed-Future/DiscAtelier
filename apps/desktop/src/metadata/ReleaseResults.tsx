import { forwardRef, useLayoutEffect, useRef } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import type { MetadataResults, SearchResult } from './gateway';
import { SearchCover } from './SearchCover';

type RowProps = { item: SearchResult; busy: boolean; select(id: SearchResult['id']): void };
const ReleaseRow = forwardRef<HTMLElement, RowProps>(function ReleaseRow({ item, busy, select }, ref) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return <motion.article ref={ref} inert={!present}
    layout={reduced ? false : 'position'}
    initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }}
    exit={{ opacity: 0, transition: { duration: reduced ? 0 : .105 } }}
    transition={{ duration: reduced ? 0 : .135, ease: [.23, 1, .32, 1], layout: { duration: .2, ease: [.23, 1, .32, 1] } }}>
    <button type="button" disabled={busy} onClick={() => select(item.id)}>
      <SearchCover id={item.id} key={JSON.stringify([item.thumb, item.cover_image])} thumb={item.thumb} cover={item.cover_image}/>
      <span className="metadata-result-text"><strong>{item.title}</strong><span>{[item.country, item.year, item.catno, item.format.join(' / ')].filter(Boolean).join(' · ')}</span></span>
    </button>
  </motion.article>;
});

export function ReleaseResults({ results, busy, select }: Omit<RowProps, 'item'> & { results: MetadataResults | null }) {
  const list = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const order = results && JSON.stringify(results.results.map(item => item.id));
  useLayoutEffect(() => { if (order) list.current?.scrollTo(0, 0); }, [order]);
  return <motion.div layoutScroll className="metadata-results" ref={list} role="region" aria-label="搜索结果" inert={!results} tabIndex={0}>
    <AnimatePresence mode="popLayout">
      {results?.results.map(item => <ReleaseRow key={item.id} item={item} busy={busy} select={select}/>)}
      {results && !results.results.length && <motion.p key="empty" className="utility-copy"
        initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: reduced ? 0 : .135 }}>没有匹配的发行</motion.p>}
    </AnimatePresence>
  </motion.div>;
}
