import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { errorMessage } from '../library/gateway';
import { checkUpdates, downloadUpdate, installUpdate, initializeUpdates, useUpdateSession } from './updateSession';

export function UpdateSettings({ onBusy }: { onBusy(value: boolean): void }) {
  const { status, phase, progress, message, error } = useUpdateSession();
  const [linkError, setLinkError] = useState('');
  const busy = phase !== 'idle';
  useEffect(() => { void initializeUpdates(); }, []);
  useEffect(() => {
    if (phase !== 'installing') return;
    onBusy(true);
    return () => onBusy(false);
  }, [phase, onBusy]);
  const available = status?.available;
  const percent = progress.total ? Math.min(100, Math.floor(progress.received / progress.total * 100)) : 0;
  return <div className="update-settings">
    <div className="update-version"><span className="disc-mark"/><div>DiscAtelier<span>{status?.currentVersion || '—'}</span></div></div>
    <div className="about-copy">
      <p>私人实体影音收藏与播放工具。</p>
      <dl className="about-facts">
        <div><dt>作者 / 维护</dt><dd>Reversed-Future</dd></div>
        <div><dt>项目</dt><dd>github.com/Reversed-Future/DiscAtelier</dd></div>
        <div><dt>技术</dt><dd>Tauri 2 · Rust · React 19</dd></div>
        <div><dt>许可</dt><dd>GPL-3.0-or-later；第三方组件许可见安装目录 <code>legal/</code> 与 <code>vlc/</code>、<code>jre/</code></dd></div>
      </dl>
      <div className="about-actions"><button type="button" className="text-button" disabled={busy}
        onClick={() => { setLinkError(''); void invoke('about_open_project').catch(cause => setLinkError(errorMessage(cause))); }}>打开项目主页</button></div>
    </div>
    <h4 className="settings-subheading">软件更新</h4>
    <p className="setting-hint">应用启动时会自动检查更新。你也可以随时在这里检查新版本。</p>
    {available && <div className="update-release">
      <div className="setting-row"><span>新版本 {available.version}</span><span className="setting-hint">{available.ready ? '签名已验证' : ''}</span></div>
      <div className="update-notes" tabIndex={0}>{available.notes}</div>
    </div>}
    <div className="settings-feedback" aria-live="polite">
      {phase === 'downloading' && <div className="update-download"><span>后台下载中 {percent}%</span><div className="update-progress" role="progressbar" aria-label="下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ transform: `scaleX(${percent / 100})` }}/></div></div>}
      {phase === 'installing' && <p>备份并安装中…</p>}
      {message && <p>{message}</p>}
      {(error || linkError) && <p className="form-error" role="alert">{error || linkError}</p>}
    </div>
    <footer className="update-footer">
      {available?.ready ? <>
        <p className="setting-hint">安装前自动停止播放并备份收藏，随后重启。</p>
        <button className="solid-button" disabled={busy} onClick={() => void installUpdate()}>安装并重启</button>
      </> : available ? <button className="solid-button" disabled={busy} onClick={() => void downloadUpdate()}>{phase === 'downloading' ? '下载中' : '后台下载'}</button>
        : <button className="solid-button" disabled={busy} onClick={() => void checkUpdates()}>{phase === 'checking' ? '检查中' : '检查更新'}</button>}
    </footer>
  </div>;
}
