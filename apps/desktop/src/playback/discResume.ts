import type { OpticalDrive } from '../optical/gateway';
import type { PlaybackRecord } from './gateway';

export function discResume(row: PlaybackRecord, drives: OpticalDrive[]) {
  const { mediaToken, playlist } = row.source;
  const menuKind = playlist === 'bd-menu' ? 'bluray' : playlist === 'dvd-menu' ? 'dvdVideo' : null;
  const drive = drives.find(({ medium }) => medium?.token === mediaToken
    && (menuKind ? medium.kind === menuKind : medium.playlists.includes(playlist)));
  if (!drive) return null;
  const finished = row.durationSeconds !== null && row.durationSeconds > 0
    && row.positionSeconds >= row.durationSeconds - 1;
  const fromMenu = menuKind !== null && row.dvdTitle === null;
  return { mountPoint: drive.mountPoint, seconds: finished || fromMenu ? 0 : row.positionSeconds };
}
