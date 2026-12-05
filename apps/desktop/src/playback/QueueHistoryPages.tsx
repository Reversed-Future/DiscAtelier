import { useState, type ReactNode } from 'react';
import { PlaybackHistory } from './PlaybackHistory';
import type { PlaybackController } from './usePlayback';
import '../ui/paneSwitch.css';

export function QueueHistoryPages({ player, open, close, defaultHistory, children }: {
  player: PlaybackController; open: boolean; close(): void; defaultHistory: boolean; children: ReactNode;
}) {
  const [page, setPage] = useState<'tracks' | 'history' | null>(null);
  const history = page ? page === 'history' : defaultHistory;
  return <>
    <nav className="music-album-tabs queue-pages" aria-label="播放列表视图">
      <button type="button" aria-pressed={!history} onClick={() => setPage('tracks')}>曲目</button>
      <button type="button" aria-pressed={history} onClick={() => setPage('history')}>播放历史</button>
    </nav>
    <div className="pane-stack persistent-pages queue-page-body">
      <div inert={history} className="queue-page">{children}</div>
      <div inert={!history} className="queue-page"><PlaybackHistory visible={open && history} player={player} onResume={close}/></div>
    </div>
  </>;
}
