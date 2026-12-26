import { Channel, invoke } from '../invoke';
import { shareUpdateCheck } from './startupUpdates';

export type UpdateChannel = 'stable' | 'beta';
export interface UpdateStatus {
  channel: UpdateChannel;
  currentVersion: string;
  configured: boolean;
  available: { version: string; notes: string; ready: boolean } | null;
}
export interface DownloadProgress { received: number; total: number | null }
export interface DataLocation { directory: string; database: string; backups: string }
export interface LogInfo { directory: string; file: string; bytes: number; recent: string }
export const settings = {
  location: () => invoke<DataLocation>('data_location'),
  openDirectory: () => invoke('data_open_directory'),
  logsInfo: () => invoke<LogInfo>('logs_info'),
  openLogs: () => invoke('logs_open'),
  exportLogs: (path: string) => invoke<string>('logs_export', { path }),
};
const createCheck = () => shareUpdateCheck(() => invoke<UpdateStatus>('update_check'));
let checkChannel = createCheck();
export const updates = {
  status: () => invoke<UpdateStatus>('update_status'),
  setChannel: async (channel: UpdateChannel) => {
    const status = await invoke<UpdateStatus>('update_set_channel', { channel });
    checkChannel = createCheck();
    return status;
  },
  saveToken: (token: string) => invoke('update_save_token', { token }),
  forgetToken: () => invoke('update_forget_token'),
  check: () => checkChannel(),
  download: (progress: (value: DownloadProgress) => void) => {
    const onProgress = new Channel<DownloadProgress>();
    onProgress.onmessage = progress;
    return invoke<UpdateStatus>('update_download', { onProgress });
  },
  install: () => invoke<void>('update_install'),
};
