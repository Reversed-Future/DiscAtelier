import { LoadingIndicator } from '../ui/LoadingIndicator';
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { VideoPicture } from '../video/VideoPicture';
import type { PlayerEpisode } from './episodeGallery';

export const PlayerEpisodes = memo(function PlayerEpisodes({ open, items, currentIndex, loading, onSelect, onClose }: {
  open: boolean;
  items: PlayerEpisode[];
  currentIndex: number;
  loading: boolean;
  onSelect(index: number): void;
  onClose(): void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const [edges, setEdges] = useState({ left: false, right: false });

  function updateEdges() {
    const element = scroller.current;
    if (!element) return;
    const left = element.scrollLeft > 2;
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
    setEdges(old => old.left === left && old.right === right ? old : { left, right });
  }

  function center(index: number) {
    const element = scroller.current, card = cards.current[index];
    if (!element || !card) return;
    element.scrollTo({
      left: Math.max(0, card.offsetLeft - (element.clientWidth - card.offsetWidth) / 2),
      behavior: 'instant',
    });
  }

  useLayoutEffect(() => {
    if (!open) return;
    center(Math.max(0, currentIndex));
    const card = cards.current[Math.max(0, currentIndex)];
    if (card) card.focus({ preventScroll: true });
    updateEdges();
  }, [open, currentIndex, items.length]);

  function step(direction: number) {
    const element = scroller.current, card = cards.current[Math.max(0, currentIndex)];
    const width = (card?.offsetWidth || 180) + 12;
    element?.scrollBy({ left: direction * width, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function moveFocus(direction: number) {
    const active = cards.current.indexOf(document.activeElement as HTMLButtonElement);
    const start = active >= 0 ? active : Math.max(0, currentIndex);
    const next = Math.max(0, Math.min(items.length - 1, start + direction));
    const card = cards.current[next];
    if (!card) return;
    card.focus();
    card.scrollIntoView({ block: 'nearest', inline: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  return <section className="player-episodes player-drawer" inert={!open} aria-label="选集" aria-busy={loading}>
    <header className="player-episodes-header">
      <strong>选集 <LoadingIndicator active={loading} label="正在读取选集"/></strong>
      <span>{items.length} 集{currentIndex >= 0 ? ` · 当前第 ${items[currentIndex]?.number ?? items[currentIndex]?.badge} 集` : ''}</span>
      <button type="button" className="player-icon-button" aria-label="关闭选集" title="关闭选集" onClick={onClose}><Icon name="close"/></button>
    </header>
    <div className="player-episodes-body">
      <button type="button" className="player-episodes-arrow" aria-label="向左切换选集" title="向左切换" disabled={!edges.left} onClick={() => step(-1)}><Icon name="previous"/></button>
      <div ref={scroller} className="player-episodes-scroller" onScroll={updateEdges} onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); moveFocus(-1); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); moveFocus(1); }
      }}>
        {items.map((item, index) => <button type="button" key={item.key} ref={node => { cards.current[index] = node; }}
          className="player-episode-card" aria-current={index === currentIndex ? 'true' : undefined}
          aria-disabled={!item.path} title={item.path ? item.title : '请在本地文件中关联本集'}
          aria-label={`${item.path ? '播放' : '未关联'}第 ${item.number ?? item.badge} 集 ${item.title}`}
          onClick={() => { if (item.path) onSelect(index); }}>
          <span className="player-episode-still">
            <VideoPicture src={item.stillUrl} alt={item.title}/>
            <span className="player-episode-number">{item.badge}</span>
          </span>
          <span className="player-episode-copy">
            <strong title={item.title}>{item.title}</strong>
            <small title={item.meta || undefined}>{item.meta || ' '}</small>
          </span>
        </button>)}
      </div>
      <button type="button" className="player-episodes-arrow" aria-label="向右切换选集" title="向右切换" disabled={!edges.right} onClick={() => step(1)}><Icon name="next"/></button>
    </div>
  </section>;
});
