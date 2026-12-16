import type { PlaybackController } from './usePlayback';
import { useSystemMediaSource } from './useSystemMediaSource';

export function MusicMediaSource({ player }: { player: PlaybackController }) {
  const { activeTrack, album, step, mode, setMode } = player.musicQueue;
  useSystemMediaSource(player, {
    title: activeTrack?.title || player.snapshot?.title || '',
    artist: album?.copy?.edition.creator || album?.cloud?.artists.join('、') || '',
    album: activeTrack?.album || '',
    coverAssetId: album?.copy?.coverAssetId || undefined,
    previous: activeTrack ? () => step(-1) : undefined,
    next: activeTrack ? () => step(1) : undefined,
    repeat: mode, setRepeat: setMode,
  });
  return null;
}
