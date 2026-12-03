import { useEffect } from 'react';
import type { PlaybackController } from './usePlayback';
import type { SystemMediaSource } from './useSystemMedia';

export function useSystemMediaSource(player: PlaybackController, value: Omit<SystemMediaSource, 'sessionId'>) {
  const sessionId = player.snapshot?.sessionId || '';
  const ref = player.systemMedia.source;
  useEffect(() => { ref.current = { ...value, sessionId }; });
  useEffect(() => { player.systemMedia.refresh?.(); }, [value.coverAssetId, value.title, value.artist, value.album, !!value.previous, !!value.next, value.repeat, sessionId]);
  useEffect(() => () => { if (ref.current?.sessionId === sessionId) ref.current = null; }, [sessionId, ref]);
}
