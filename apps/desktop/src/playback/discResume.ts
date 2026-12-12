import type { OpticalDrive } from '../optical/gateway';
import type { PlaybackRecord } from './gateway';

export function historyResumeSeconds(row: PlaybackRecord) {
  const menu = row.source.playlist === 'bd-menu' || row.source.playlist === 'dvd-menu';
  if (row.completed || (menu && row.dvdTitle === null) || !Number.isFinite(row.positionSeconds)
    || row.positionSeconds <= 0 || (row.durationSeconds !== null && row.durationSeconds > 0
      && row.positionSeconds >= row.durationSeconds - 1)) return 0;
  return row.positionSeconds;
}

export function discResume(row: PlaybackRecord, drives: OpticalDrive[]) {
  const { mediaToken, playlist } = row.source;
  const menuKind = playlist === 'bd-menu' ? 'bluray' : playlist === 'dvd-menu' ? 'dvdVideo' : null;
  const drive = drives.find(({ medium }) => medium?.token === mediaToken
    && (menuKind ? medium.kind === menuKind : medium.playlists.includes(playlist)));
  if (!drive) return null;
  return { mountPoint: drive.mountPoint, seconds: historyResumeSeconds(row) };
}
