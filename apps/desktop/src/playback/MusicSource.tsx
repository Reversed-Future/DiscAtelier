import type { PlaybackController } from './usePlayback';
import '../ui/segmentedPair.css';
import './mixedQueue.css';

export function MusicSource({ player }: { player: PlaybackController }) {
  const { source, activeTrack, switchSource, switching } = player.musicQueue;
  const local = player.snapshot?.source.mediaToken === 'local-audio';
  if (!activeTrack?.path || !activeTrack.songId || !player.active) return <span>{local ? '本地' : '网易云'}</span>;
  return <div className="segmented-pair music-source" role="group" aria-label="切换音源" aria-busy={player.busy}>
    {(['local', 'netease'] as const).map(id => <button type="button" key={id}
      aria-pressed={id === (switching ?? source)} disabled={player.busy || !['playing', 'paused'].includes(player.snapshot?.phase ?? '')}
      onClick={() => switchSource(id)}>{id === 'local' ? '本地' : '网易云'}</button>)}
  </div>;
}
