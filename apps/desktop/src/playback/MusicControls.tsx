import { PlaybackControls } from './PlaybackControls';
import type { PlaybackController } from './usePlayback';

export function MusicControls({ player }: { player: PlaybackController }) {
  const queue = player.musicQueue;
  return <PlaybackControls player={player} showVolume showEqualizer volumeLayout="vertical"
    onPrevious={() => queue.step(-1)} onNext={() => queue.step(1)}
    canPrevious={!!queue.activeTrack} canNext={!!queue.activeTrack} repeat={queue.mode}
    onRepeat={() => queue.setMode(queue.mode === 'list' ? 'one' : 'list')}/>;
}
