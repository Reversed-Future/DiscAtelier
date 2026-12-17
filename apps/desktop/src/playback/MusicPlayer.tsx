import { useEffect, useState } from 'react';
import { playable } from './mixedQueue';
import { PlaybackDisc } from './PlaybackDisc';
import { Icon } from '../ui/Icon';
import { useAudioDiscBrowser } from './useAudioDiscBrowser';
import { AudioContentTabs } from './AudioContentTabs';
import { QueueTrackButton } from './QueueTrackButton';
import { MusicControls } from './MusicControls';
import type { PlaybackController } from './usePlayback';
import { usePlayerClose } from './usePlayerClose';
import { useSpacePause } from './useSpacePause';

export function MusicPlayer({ player }: { player: PlaybackController }) {
  useSpacePause(player);
  const { closing, close } = usePlayerClose(player);
  // Stop from either transport leaves the player through the same fade.
  useEffect(() => {
    if (!player.stopAccepted || player.busy || closing) return;
    player.musicQueue.setOpen(false);
    close();
  }, [player.stopAccepted, player.busy, closing, close]);
  const queue = player.musicQueue, { album, activeTrack } = queue;
  const browser = useAudioDiscBrowser(activeTrack?.editionId, album?.rows.map(track => track.disc) ?? [], activeTrack?.disc);
  const visible = album?.rows.filter(track => browser.includes(track.disc));
  const [showLyrics, setShowLyrics] = useState(false);
  const displayed = !showLyrics && browser.key !== undefined && browser.key !== activeTrack?.disc
    ? visible?.[0] : activeTrack;
  return <section className="player-view audio-player" aria-label="音乐播放器" data-enter="soft" data-closing={closing} aria-busy={closing}>
    <header className="player-header"><button className="text-button" onClick={close} disabled={closing || player.busy}><Icon name="back"/>返回</button></header>
    <div className="audio-body">
      <PlaybackDisc copy={album?.copy} pending={queue.busy && !activeTrack} discKey={displayed?.discKey} rotor={player.discRotor}/>
      <div className="audio-cd-content">
        <div className="local-audio-meta"><h2>{album?.selected.album || player.snapshot?.title}</h2><p>{album?.copy?.edition.creator || album?.cloud?.artists.join('，')}</p></div>
        <AudioContentTabs player={player} songId={activeTrack?.songId ?? null} resolving={!activeTrack} discPicker={browser.picker} discKey={browser.key} onLyricsChange={setShowLyrics}>
          <div className="audio-track-list" aria-label="专辑曲目">{visible?.map(track =>
            <QueueTrackButton key={track.key} number={track.number} title={track.title} current={track.key === activeTrack?.key}
              duration={track.duration} onPlay={playable(track) ? () => queue.play(track) : undefined}
              enqueue={playable(track) && track.key !== activeTrack?.key ? where => queue.add(track, where) : undefined}/>)}</div>
          <div className="cd-metadata-status">{album ? `${visible?.length} 首` : '正在读取曲目…'}</div>
        </AudioContentTabs>
      </div>
    </div>
    <footer className="player-footer"><MusicControls player={player}/>{player.error && <p className="form-error" role="alert">{player.error}</p>}</footer>
  </section>;
}
