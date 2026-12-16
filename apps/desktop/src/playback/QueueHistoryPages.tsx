import { useState } from 'react';
import { SortableQueue } from './SortableQueue';
import { PlaybackHistory } from './PlaybackHistory';
import { DockAlbums } from './DockAlbums';
import type { PlaybackController } from './usePlayback';
import '../ui/paneSwitch.css';

export function QueueHistoryPages({ player, defaultHistory }: { player: PlaybackController; defaultHistory: boolean }) {
  const queue = player.musicQueue;
  const [page, setPage] = useState<'tracks' | 'history' | 'queue' | null>(null);
  const queued = queue.entries.length > 0;
  const view = (page === 'queue' && !queued ? null : page) ?? (queued ? 'queue' : defaultHistory ? 'history' : 'tracks');
  return <>
    <nav className="music-album-tabs queue-pages" aria-label="播放列表视图">
      {queued && <button type="button" aria-pressed={view === 'queue'} onClick={() => setPage('queue')}>当前队列</button>}
      <button type="button" aria-pressed={view === 'tracks'} onClick={() => setPage('tracks')}>专辑曲目</button>
      <button type="button" aria-pressed={view === 'history'} onClick={() => setPage('history')}>播放历史</button>
      {queued && <span className="queue-size" aria-hidden={view !== 'queue'}>共 {queue.entries.length} 首</span>}
    </nav>
    <div className="pane-stack persistent-pages queue-page-body">
      {queued && <div inert={view !== 'queue'} className="queue-page"><SortableQueue queue={queue} visible={view === 'queue'}/></div>}
      <div inert={view !== 'tracks'} className="queue-page"><DockAlbums queue={queue}/></div>
      <div inert={view !== 'history'} className="queue-page">
        <PlaybackHistory visible={queue.open && view === 'history'} player={player} onResume={() => queue.setOpen(false)}/>
      </div>
    </div>
  </>;
}
