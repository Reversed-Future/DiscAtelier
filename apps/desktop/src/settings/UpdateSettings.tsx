import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, useReducedMotion } from 'motion/react';
import { Select } from '../ui/Select';
import { SwitchPane } from '../ui/SwitchPane';
import type { UpdateStatus } from './gateway';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import { changeUpdateChannel, checkUpdates, downloadUpdate, installUpdate, initializeUpdates, useUpdateSession } from './updateSession';

const channels = [{ id: 'stable', label: '正式版' }, { id: 'beta', label: '测试版 Beta' }];

function ReleaseNotes({ available }: { available: UpdateStatus['available'] }) {
  const container = useRef<HTMLDivElement>(null);
  const active = useRef<Animation | null>(null);
  const reduce = useReducedMotion();
  useLayoutEffect(() => {
    const node = container.current!;
    const body = available && node.querySelector(':scope > div:not([inert]) .update-release');
    function measure() {
      const to = body?.getBoundingClientRect().height ?? 0;
      if (node.style.height === to + 'px' && !reduce) return;
      const from = node.getBoundingClientRect().height;
      active.current?.cancel();
      node.style.height = to + 'px';
      if (!reduce && from !== to) {
        active.current = node.animate([{height: from + 'px'}, {height: to + 'px'}], {duration: 150, easing: 'cubic-bezier(.23,1,.32,1)'});
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    if (body) observer.observe(body);
    return () => observer.disconnect();
  }, [available, reduce]);
  return <div ref={container} className="pane-stack update-release-stack">
    <AnimatePresence initial={false}>{available && <SwitchPane key={available.version}>
      <div className="update-release">
        <div className="setting-row"><span>新版本 {available.version}</span><span className="setting-hint">{available.ready ? '签名已验证' : ''}</span></div>
        <div className="update-notes" tabIndex={0}>{available.notes}</div>
      </div>
    </SwitchPane>}</AnimatePresence>
  </div>;
}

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
    <div className="setting-row"><span>更新通道</span>
      <Select label="更新通道" options={channels} value={status?.channel ?? 'stable'}
        disabled={!status || phase === 'installing' || phase === 'downloading'}
        onChange={value => { if (value === 'stable' || value === 'beta') void changeUpdateChannel(value); }}/>
    </div>
    <div className="pane-stack"><AnimatePresence initial={false}>
      <SwitchPane key={status?.channel ?? 'stable'}><p className="setting-hint">{status?.channel === 'beta'
        ? '启动时检查正式版和 Beta 版。测试版可能不稳定，切回正式版不会降级。'
        : '启动时仅检查正式版。'}</p></SwitchPane>
    </AnimatePresence></div>
    <ReleaseNotes available={available ?? null}/>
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
