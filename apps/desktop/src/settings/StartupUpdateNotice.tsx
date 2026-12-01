import { useEffect, useState } from 'react';
import { desktopAvailable } from '../library/gateway';
import { useFadePresence } from '../ui/useFadePresence';
import { ignoredUpdate, ignoreUpdate, shouldNotifyUpdate } from './startupUpdates';
import { downloadUpdate, initializeUpdates, installUpdate, useUpdateSession } from './updateSession';

export function StartupUpdateNotice({ hidden, onReview }: { hidden: boolean; onReview(): void }) {
  const { status, phase, error } = useUpdateSession();
  const [dismissed, setDismissed] = useState('');
  const [preferenceError, setPreferenceError] = useState('');
  useEffect(() => { if (desktopAvailable()) void initializeUpdates(); }, []);
  const release = status?.available;
  const notice = release ? release.version + (release.ready ? '/ready' : error ? '/error' : '/available') : '';
  let ignored: string | null = null;
  try { ignored = ignoredUpdate(localStorage); } catch { /* Preferences unavailable. */ }
  const visible = shouldNotifyUpdate(status, ignored) && dismissed !== notice && !hidden && phase !== 'downloading';
  const fade = useFadePresence<HTMLElement>(visible);
  if (!fade.mounted || !status?.available) return null;
  return <aside ref={fade.ref} className="startup-update-notice fade-notice" data-shown={fade.shown} inert={fade.inert} aria-hidden={fade.inert} aria-label="软件更新提示">
    <p aria-live="polite">{status.available.ready ? '更新已下载' : '发现新版本'} {status.available.version}</p>
    <div className="startup-update-actions">
      {!status.available.ready && <button type="button" className="text-button" onClick={() => {
        try { ignoreUpdate(localStorage, status.available!.version); setDismissed(notice); }
        catch { setPreferenceError('无法保存忽略设置，请稍后重试。'); }
      }}>忽略此版本</button>}
      <button type="button" className="text-button" onClick={() => setDismissed(notice)}>稍后</button>
      {!status.available.ready && <button type="button" className="text-button" onClick={onReview}>查看更新</button>}
      <button type="button" className="solid-button" disabled={phase !== 'idle'} onClick={() => {
        if (status.available!.ready) void installUpdate(); else void downloadUpdate();
      }}>{status.available.ready ? (phase === 'installing' ? '正在安装…' : '安装并重启') : '后台下载'}</button>
    </div>
    {(error || preferenceError) && <p className="form-error" role="alert">{error || preferenceError}</p>}
  </aside>;
}
