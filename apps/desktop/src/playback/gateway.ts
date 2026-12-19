import { invoke } from '../invoke';
export type Phase = 'loading' | 'playing' | 'paused' | 'buffering' | 'stopping' | 'stopped' | 'ended' | 'failed' | 'interrupted';
export interface HistoryStart { sessionId: string; seconds: number }
export interface PlaybackGuard { sessionId: string | null; switchAudio?: boolean }
export interface Source { mountPoint: string; mediaToken: string; playlist: string; label: string }
export interface AudioTrack { id: number; title: string; language: string; codec: string; channels: number | null; selected: boolean }
export interface PlaybackRecord {
  sessionId: string; source: Source; title: string; startedAt: string; updatedAt: string; phase: Phase;
  positionSeconds: number; durationSeconds: number | null; watchedSeconds: number; completed: boolean; selectedAudio: number | null;
  dvdTitle: number | null; playbackMode: 'localAacs' | 'makeMkvFallback';
}
export interface HistoryEntry extends PlaybackRecord { collectionTitle?: string | null; discLabel?: string | null }
export interface SubtitleTrack { id: number; title: string; language: string }
export interface Snapshot extends PlaybackRecord {
  subtitleTracks?: SubtitleTrack[]; selectedSubtitle?: number | null;
  paused: boolean; seeking: boolean; seekable: boolean; audioTracks: AudioTrack[]; volume: number; rate: number; error: string | null; dvdMenu: boolean;
}
export type MenuDirection = 'activate' | 'up' | 'down' | 'left' | 'right' | 'root';
export type Control = { action: 'subtitle'; id: number } | { action: 'pause'; paused: boolean } | { action: 'seek'; seconds: number } | { action: 'volume'; volume: number } | { action: 'gain'; db: number } | { action: 'rate'; rate: number } | { action: 'audio'; id: number } | { action: 'chapter'; index: number } | { action: 'title'; index: number } | { action: 'stop' } | { action: 'menu'; direction: MenuDirection };
export const isActive = (phase?: Phase) => !!phase && ['loading', 'playing', 'paused', 'buffering', 'stopping'].includes(phase);
let viewportQueue: Promise<void> = Promise.resolve();
export const playback = {
  transition: (stage: 'sample' | 'hold' | 'fade' | 'clear') => invoke<void>('playback_transition', { stage }),
  netease: (editionId: string, songId: number, guard: PlaybackGuard, resumeSeconds = 0) => invoke<Snapshot>('netease_play', { editionId, songId, guard, resumeSeconds }),
  viewport: (viewport: { x: number; y: number; width: number; height: number; visible: boolean; clipTop?: number; clipBottom?: number; interactive?: boolean }) => {
    const update = viewportQueue.then(() => invoke<void>('playback_viewport', { viewport }));
    viewportQueue = update.catch(() => {});
    return update;
  },
  focusVideo: () => invoke<void>('playback_focus_video'),
  fullscreen: (fullscreen: boolean) => invoke<void>('playback_fullscreen', { fullscreen }),
  pointer: () => invoke<[number, number] | null>('playback_pointer'),
  nativeKeys: () => invoke<string[]>('playback_native_keys'),
  snapshot: () => invoke<Snapshot | null>('playback_snapshot'),
  volume: () => invoke<number>('playback_volume_get'),
  rememberVolume: (volume: number) => invoke<number>('playback_volume_save', { volume }),
  start: (mountPoint: string, token: string, playlist: string, resumeSeconds = 0, resumeTitle: number | null = null, resumeDuration: number | null, guard: PlaybackGuard) =>
    invoke<Snapshot>('playback_start', { mountPoint, token, playlist, resumeSeconds, resumeTitle, resumeDuration, guard }),
  startLocal: (copyId: string, path: string, guard: PlaybackGuard, resumeSeconds = 0) => invoke<Snapshot>('playback_start_local', { copyId, path, guard, resumeSeconds }),
  control: (sessionId: string, control: Control) => invoke<void>('playback_control', { sessionId, control }),
  history: (current: PlaybackRecord | null) => invoke<HistoryEntry[]>('playback_history', { current }),
};
export function time(seconds: number | null) {
  if (seconds === null) return '—';
  const value = Math.max(0, Math.floor(seconds));
  const h = Math.floor(value / 3600), m = Math.floor(value % 3600 / 60), s = value % 60;
  return `${h ? `${h}:` : ''}${h ? String(m).padStart(2, '0') : m}:${String(s).padStart(2, '0')}`;
}
