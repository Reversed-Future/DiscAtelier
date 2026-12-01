import { useSyncExternalStore } from 'react';
import { errorMessage } from '../library/gateway';
import { startupUpdateCheck } from './startupUpdates';
import { updates, type DownloadProgress, type UpdateStatus } from './gateway';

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
async function perform(phase: Phase, action: () => Promise<void>, quiet = false) {
  if (session.phase !== 'idle') return;
  publish({ phase, message: '', error: '' });
  try { await action(); }
  catch (cause) {
    publish({ error: quiet ? '' : errorMessage(cause) });
    try { publish({ status: await updates.status() }); } catch { /* Keep the last known release. */ }
  } finally { publish({ phase: 'idle' }); }
}
export const initializeUpdates = startupUpdateCheck(() => perform('checking', async () => {
    const status = await updates.status();
    publish({ status });
    if (!status.available?.ready) publish({ status: await updates.check() });
  }, true));
export const checkUpdates = () => perform('checking', async () => {
  const status = await updates.check();
  publish({ status, message: status.available ? '' : '已是最新版本' });
});
export const downloadUpdate = () => perform('downloading', async () => {
  publish({ progress: { received: 0, total: null } });
  publish({ status: await updates.download(progress => publish({ progress })) });
});
export const installUpdate = () => perform('installing', updates.install);
