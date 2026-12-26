import { useSyncExternalStore } from 'react';
import { errorMessage } from '../library/gateway';
import { startupUpdateCheck } from './startupUpdates';
import { updates, type DownloadProgress, type UpdateChannel, type UpdateStatus } from './gateway';

type Phase = 'idle' | 'checking' | 'downloading' | 'installing';
interface Session {
  status: UpdateStatus | null;
  phase: Phase;
  progress: DownloadProgress;
  message: string;
  error: string;
}
let session: Session = { status: null, phase: 'idle', progress: { received: 0, total: null }, message: '', error: '' };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function publish(change: Partial<Session>) {
  session = { ...session, ...change };
  listeners.forEach(listener => listener());
}
export const useUpdateSession = () => useSyncExternalStore(subscribe, () => session);
let generation = 0;
let saving = Promise.resolve();
async function perform(phase: Phase, action: (current: () => boolean) => Promise<void>, quiet = false, switching = false) {
  if (session.phase !== 'idle' && !(switching && session.phase === 'checking')) return;
  const request = ++generation;
  const current = () => request === generation;
  publish({ phase, message: '', error: '' });
  try { await action(current); }
  catch (cause) {
    if (!current()) return;
    publish({ error: quiet ? '' : errorMessage(cause) });
    try {
      const status = await updates.status();
      if (current()) publish({ status });
    } catch { /* Keep the last known release. */ }
  } finally { if (current()) publish({ phase: 'idle' }); }
}
function checked(status: UpdateStatus) {
  const waiting = status.channel === 'stable' && status.currentVersion.includes('-beta.');
  publish({ status, message: status.available ? '' : waiting ? '已退出 Beta，将在有更新的正式版时提示。' : '已是最新版本' });
}
export const initializeUpdates = startupUpdateCheck(() => perform('checking', async current => {
    const status = await updates.status();
    if (!current()) return;
    publish({ status });
    if (!status.available?.ready) {
      const result = await updates.check();
      if (current()) publish({ status: result });
    }
  }, true));
export const checkUpdates = () => perform('checking', async current => {
  const status = await updates.check();
  if (current()) checked(status);
});
export function changeUpdateChannel(channel: UpdateChannel) {
  const status = session.status;
  if (!status || channel === status.channel) return;
  return perform('checking', async current => {
    publish({ status: { ...status, channel, available: null } });
    // Serialize preference writes, without waiting for a previous GitHub lookup.
    const write = saving.then(() => updates.setChannel(channel));
    saving = write.then(() => {}, () => {});
    const saved = await write;
    if (!current()) return;
    publish({ status: saved });
    const result = await updates.check();
    if (current()) checked(result);
  }, false, true);
}
export const downloadUpdate = () => perform('downloading', async () => {
  publish({ progress: { received: 0, total: null } });
  publish({ status: await updates.download(progress => publish({ progress })) });
});
export const installUpdate = () => perform('installing', updates.install);
