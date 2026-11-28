import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { errorMessage } from '../library/gateway';

interface UnresolvedMedia { path: string; label: string; reason: string }
interface Report { skippedDirectories: number; located: number; unresolved: UnresolvedMedia[] }

export async function chooseMediaDirectory() {
  const path = await open({ directory: true, multiple: false, title: '选择音视频所在的目录' });
  return typeof path === 'string' ? path : null;
}

export function MediaRelocation({ initialFolder, disabled = false, onBusy }: {
  initialFolder?: string | null; disabled?: boolean; onBusy(value: boolean): void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);
  const active = useRef(false);

  async function run(action: () => Promise<void>) {
    if (active.current) return;
    active.current = true; setBusy(true); onBusy(true); setError('');
    try { await action(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { active.current = false; setBusy(false); onBusy(false); }
  }
  async function scan(folder: string | null) {
    const next = await invoke<Report>('media_relocate', { folder });
    setReport(next);
    window.dispatchEvent(new Event('local-files-changed'));
  }
  useEffect(() => {
    if (initialFolder !== undefined && !started.current) {
      started.current = true;
      void run(() => scan(initialFolder));
    }
  }, [initialFolder]);

  async function resolveOne(file: UnresolvedMedia) {
    const path = await open({ title: '选择对应的音视频文件', multiple: false,
      filters: [{ name: '音视频', extensions: ['mp4','mkv','avi','mov','m4v','ts','m2ts','webm','wmv','flv','mpg','mpeg','mp3','flac','wav','m4a','aac','ogg','opus','ape','wv'] }] });
    if (typeof path !== 'string') return;
    await invoke('media_relocate_one', { old: file.path, path });
    setReport(current => current && ({ ...current, located: current.located + 1, unresolved: current.unresolved.filter(row => row.path !== file.path) }));
    window.dispatchEvent(new Event('local-files-changed'));
  }
  return <section aria-label="媒体文件重定位" className="media-relocation">
    <div className="setting-row"><span>媒体文件重定位</span><div className="settings-inline-actions">
      <button type="button" className="text-button" disabled={busy || disabled} onClick={() => void run(() => scan(null))}>检查原路径</button>
      <button type="button" className="text-button" disabled={busy || disabled} onClick={() => void run(async () => { const path = await chooseMediaDirectory(); if (path) await scan(path); })}>选择媒体目录</button>
    </div></div>
    <p className="setting-hint" aria-live="polite">{busy ? '正在检查文件关联…' : report
      ? (report.located + report.unresolved.length === 0 ? '收藏中没有本地音视频关联。' : `已定位 ${report.located} 个文件，${report.unresolved.length} 个需要手动处理。`)
      : '移动过文件或更换盘符后，选择新目录即可重新关联其中的音视频。'}</p>
    {!!report?.skippedDirectories && <p className="setting-hint">{report.skippedDirectories} 个子目录无法访问。</p>}
    {!!report?.unresolved.length && <ul className="media-unresolved" data-long-scroll>{report.unresolved.map(file =>
      <li key={file.path}><div><strong>{file.label || file.path}</strong><span>{file.path}</span><small>{file.reason}</small></div>
        <button type="button" className="text-button" disabled={busy || disabled} onClick={() => void run(() => resolveOne(file))}>指定文件</button></li>)}</ul>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
