import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { LyricsPanel } from './LyricsPanel';
import { useLyrics } from './useLyrics';
import type { PlaybackController } from './usePlayback';

export function AudioContentTabs({ children, player, songId, resolving = false, discPicker, discKey, onLyricsChange }: {
  discPicker?: ReactNode; discKey?: string; children: ReactNode; player: PlaybackController;
  songId: number | null; resolving?: boolean; onLyricsChange?(visible: boolean): void;
}) {
  const [tab, setTab] = useState<'tracks' | 'lyrics'>('tracks');
  function select(next: typeof tab) {
    setTab(next);
    onLyricsChange?.(next === 'lyrics');
  }
  const { page, loading, retry } = useLyrics(player.snapshot?.source, songId, resolving, tab === 'lyrics');
  const lyrics = tab === 'lyrics' ? page : undefined;
  const waiting = tab === 'lyrics' && !lyrics;
  const pane = useRef<HTMLDivElement>(null);
  const followed = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (tab !== 'tracks') { followed.current = null; return; }
    const active = pane.current?.querySelector<HTMLElement>(':scope > :not([inert]) .audio-track-list [aria-current="true"]');
    const list = active?.closest<HTMLElement>('.audio-track-list');
    if (!active || !list) return;
    if (followed.current === active) return;
    followed.current = active;
    const row = active.getBoundingClientRect(), viewport = list.getBoundingClientRect();
    if (row.top < viewport.top || row.bottom > viewport.bottom) list.scrollTop += row.top - viewport.top - (viewport.height - row.height) / 2;
  }, [tab, player.snapshot?.sessionId, children]);
  return <><div className="audio-browser-heading"><nav className="detail-tabs audio-content-tabs" aria-label="播放内容">
    <button className={tab === 'tracks' ? 'active' : ''} onClick={() => select('tracks')}>曲目</button>
    <button className={tab === 'lyrics' ? 'active' : ''} onClick={() => select('lyrics')}>歌词</button>
  </nav>{tab === 'tracks' && discPicker}</div>
    <div ref={pane} className="audio-content-stack pane-stack" inert={waiting} aria-busy={waiting}>
      <AnimatePresence initial={false}>
        <SwitchPane key={lyrics ? 'lyrics' : 'tracks:' + (discKey ?? '')} className="audio-content-pane">
          {lyrics ? <LyricsPanel player={player} page={lyrics} loading={loading} retry={retry}/> : children}
        </SwitchPane>
      </AnimatePresence>
    </div>
  </>;
}
