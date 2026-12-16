import { useLayoutEffect, useState } from 'react';
import { time } from './gateway';
import { playable } from './mixedQueue';
import { QueueTrackButton } from './QueueTrackButton';
import type { MusicQueueController } from './useMusicQueue';

// Browsing albums never mutates playback order. Each tab retains its own scroll position.
export function DockAlbums({ queue }: { queue: MusicQueueController }) {
  const { activeTrack, albums } = queue;
  const [selected, setSelected] = useState<string>();
  useLayoutEffect(() => { setSelected(undefined); }, [albums[0]?.editionId]);
  const current = albums.find(item => item.editionId === selected) ?? albums[0];
  if (!current) return queue.busy ? null : <p className="setting-hint">暂无曲目</p>;
  return <>
    <nav className="music-album-tabs" aria-label="最近播放的专辑">
      {albums.map(item => <button type="button" key={item.editionId} title={item.title}
        aria-pressed={item.editionId === current.editionId} onClick={() => setSelected(item.editionId)}>{item.title}</button>)}
    </nav>
    <div className="pane-stack persistent-pages dock-albums">
      {albums.map(item => <div key={item.editionId} inert={item.editionId !== current.editionId} className="music-queue-scroll" aria-busy={queue.busy}>
        {'rows' in item ? item.rows.map((row, index) =>
          <QueueTrackButton key={row.key} dock number={index + 1} title={row.title} duration={row.duration}
            current={row.key === activeTrack?.key}
            enqueue={playable(row) && row.key !== activeTrack?.key ? where => queue.add(row, where) : undefined}
            onPlay={playable(row) ? () => queue.play(row) : undefined}/>)
          : item.tracks.map((track, index) =>
            <QueueTrackButton key={track.id} dock number={index + 1} title={track.title}
              duration={time(track.durationMs / 1000)} current={false}
              enqueue={where => void queue.addRecent(item.editionId, track.id, where)}
              onPlay={() => queue.playRecent(item.editionId, track.id)}/>)}
      </div>)}
    </div>
  </>;
}
