import type { Snapshot } from './gateway';

export interface PlaybackTarget {
  mountPoint: string;
  playlist: string;
  mediaToken?: string;
  titleNumber?: number | null;
}

export async function choosePlayback(current: Snapshot | null, target: PlaybackTarget,
  active: boolean, confirmSwitch: (title: string) => Promise<boolean>, transportSession?: string) {
  if (transportSession && transportSession !== current?.sessionId) return 'cancel';
  if (!current || !active) return 'start';
  const source = current.source;
  if (source.mountPoint === target.mountPoint && source.playlist === target.playlist
    && (target.mediaToken === undefined || source.mediaToken === target.mediaToken)
    && (target.titleNumber == null || target.titleNumber === current.dvdTitle)) return 'resume';
  if (transportSession) return 'start';
  return await confirmSwitch(current.title || source.label || source.playlist) ? 'start' : 'cancel';
}
