import { PlaybackControls } from './PlaybackControls';
import type { PlaybackController } from './usePlayback';
import { usePlayerClose } from './usePlayerClose';
import { useSpacePause } from './useSpacePause';
import { Icon } from '../ui/Icon';

export function StreamPlayer({ player }: { player: PlaybackController }) {
  useSpacePause(player);
  const { closing, close, stop } = usePlayerClose(player);
  return <section className="player-view audio-player" aria-label="网易云播放器" aria-busy={closing} data-closing={closing}>
    <header className="player-header"><button className="text-button" onClick={() => void close()} disabled={closing || player.busy}><Icon name="back"/>返回</button><span>网易云</span></header>
    <div className="audio-body"><div className="audio-disc" aria-hidden="true"><span/></div></div>
    <footer className="player-footer"><PlaybackControls player={player} onStop={stop} showVolume showEqualizer volumeLayout="vertical"/>{player.error && <p className="form-error" role="alert">{player.error}</p>}</footer>
  </section>;
}
