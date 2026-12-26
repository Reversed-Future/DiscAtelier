import { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { errorMessage } from '../library/gateway';
import { optical, type KeydbStatus, type PlaybackSettings as Settings } from './gateway';
import { playbackSettingsView, showPlaybackSettings, usePlaybackSettingsView } from './playbackSettingsView';
import SquishSwitch from '../ui/SquishSwitch';
import { useAutoplayNoticeSetting, useAutoplaySetting } from '../playback/useAutoplaySetting';

const initial: Settings = {
  videoSeekSeconds: 2,
  smtcEnabled: false,
  mpvExecutable: '',
  makeMkvLibrary: '',
  vlcLibrary: '',
  makeMkvFallback: true,
};

let cachedSettings: Settings | null = null;
function sameSettings(left: Settings, right: Settings) {
  return left.mpvExecutable === right.mpvExecutable
    && left.videoSeekSeconds === right.videoSeekSeconds
    && left.smtcEnabled === right.smtcEnabled
    && left.makeMkvLibrary === right.makeMkvLibrary
    && left.vlcLibrary === right.vlcLibrary
    && left.makeMkvFallback === right.makeMkvFallback;
}
function sameKeydb(left: KeydbStatus | null, right: KeydbStatus | null) {
  return left === right || (!!left && !!right
    && left.configured === right.configured
    && left.bytes === right.bytes
    && left.entries === right.entries
    && left.updatedAt === right.updatedAt
    && left.sources.length === right.sources.length
    && left.sources.every((source, index) => source === right.sources[index]));
}

const keydbSourceLabels: Record<string, string> = { japanese: '日语', english: '英语', manual: '本地导入' };

function keydbSources(status: KeydbStatus | null) {
  if (!status?.sources.length) return '来源未知';
  return status.sources.map(source => keydbSourceLabels[source] || source).join('、');
}

async function base64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function PlaybackSettings({ section, onBusy }: { section: 'mediaKeys' | 'bluray' | 'engines'; onBusy(value: boolean): void }) {
  const [autoplay, setAutoplay] = useAutoplaySetting();
  const [notice, setNotice] = useAutoplayNoticeSetting();
  const [value, setValue] = useState<Settings>(() => cachedSettings || initial);
  const [intervalDraft, setIntervalDraft] = useState<string | null>(null);
  const { status: keydb, downloading, downloadProgress, keyMessage, updateError } = usePlaybackSettingsView();
  const [checking, setChecking] = useState(!keydb);
  const [working, setBusy] = useState(true);
  const [readFailure, setReadFailure] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const [statusError, setStatusError] = useState('');
  const busy = working || !!readFailure;
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const keyFile = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    optical.settings()
      .then(settings => {
        if (!active) return;
        cachedSettings = settings;
        if (!sameSettings(value, settings)) setValue(settings);
      })
      .catch(cause => { if (active) setReadFailure(errorMessage(cause) || '无法读取播放设置。'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [readAttempt]);
  useEffect(() => {
    let active = true;
    const original = playbackSettingsView();
    optical.keydbStatus()
      .then(status => {
        if (!active) return;
        if (original === playbackSettingsView() && !sameKeydb(original.status, status)) {
          showPlaybackSettings({ status });
        }
      })
      .catch(cause => { if (active && original === playbackSettingsView()) setStatusError(errorMessage(cause)); })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);
  function change<K extends keyof Settings>(key: K, next: Settings[K]) {
    setValue(current => ({ ...current, [key]: next })); setSaved(false);
  }
  async function choosePath(key: 'mpvExecutable' | 'makeMkvLibrary' | 'vlcLibrary', title: string, extensions: string[]) {
    if (busy) return;
    try {
      const selected = await open({ multiple: false, directory: false, title, filters: [{ name: title, extensions }] });
      if (typeof selected === 'string') change(key, selected);
    } catch (cause) { setError(errorMessage(cause)); }
  }
  async function downloadKeydb() {
    if (busy || playbackSettingsView().downloading) return;
    setStatusError('');
    setError(''); setSaved(false);
    showPlaybackSettings({ downloading: true, downloadProgress: null, keyMessage: '', updateError: '' });
    try {
      const result = await optical.downloadKeydb(progress => showPlaybackSettings({ downloadProgress: progress }));
      const source = result.englishSupplemented ? '日语优先，英语补齐' : '日语（英语源暂不可用）';
      showPlaybackSettings({ status: result.status, keyMessage: `${result.replacedExisting ? '已更新' : '已下载'} KEYDB.cfg · ${source}` });
    } catch (cause) {
      showPlaybackSettings({ updateError: errorMessage(cause) });
    } finally {
      showPlaybackSettings({ downloading: false, downloadProgress: null });
    }
  }
  async function importKeydb(file: File) {
    if (busy || playbackSettingsView().downloading) return;
    if (file.size > 8 * 1024 * 1024) { setError('KEYDB.cfg 超过 8 MiB 限制。'); return; }
    setStatusError('');
    setBusy(true); onBusy(true); setError(''); setSaved(false);
    showPlaybackSettings({ keyMessage: '', updateError: '' });
    try {
      const result = await optical.importKeydb(await base64(file));
      showPlaybackSettings({ status: result.status, keyMessage: result.replacedExisting ? '已更新，旧密钥文件已备份' : '已导入' });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false); onBusy(false);
    }
  }
  return <form onSubmit={async event => {
    event.preventDefault(); if (busy) return;
    setBusy(true); onBusy(true); setError(''); setSaved(false);
    const next = section === 'mediaKeys' && intervalDraft !== null
      ? { ...value, videoSeekSeconds: Number(intervalDraft) } : value;
    try {
      await optical.saveSettings(next);
      cachedSettings = next; setValue(next); setSaved(true);
      if (section === 'mediaKeys') setIntervalDraft(null);
    }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); onBusy(false); }
  }}>
    {section === 'mediaKeys' && <><div className="setting-row"><span>Windows 媒体控制 · SMTC</span><SquishSwitch checked={value.smtcEnabled} disabled={busy} onChange={next => change('smtcEnabled', next)} ariaLabel="Windows 媒体控制 · SMTC" width={36} height={20} radius={0} trackColor="#27272a" trackOnColor="#f5f5f5" colorDuration={220}/></div>
    <p className="setting-hint">在系统媒体面板显示当前播放，并支持媒体键控制。保存后生效。</p>
    <div className="settings-section">
      <div className="setting-row">
        <label htmlFor="video-seek-seconds">视频跳转间隔</label>
        <span className="video-seek-interval">
          <input id="video-seek-seconds" type="number" inputMode="decimal" required min="0.1" step="0.1"
            disabled={busy} value={intervalDraft ?? value.videoSeekSeconds}
            onChange={event => { setIntervalDraft(event.target.value); setSaved(false); }}/>
          秒
        </span>
      </div>
      <p className="setting-hint">播放视频时，按 ← 快退，按 → 快进。默认每次跳转 2 秒。</p>
    </div>
    <div className="settings-section">
      <div className="setting-row">
        <span>视频自动连播</span>
        <SquishSwitch checked={autoplay} onChange={setAutoplay} ariaLabel="视频自动连播" width={36} height={20} radius={0} trackColor="#27272a" trackOnColor="#f5f5f5" colorDuration={220}/>
      </div>
      <p className="setting-hint">按本地选集或同一张光盘的播放顺序继续播放。播放器中的开关与这里同步。</p>
    </div>
    <div className="settings-section">
      <div className="setting-row">
        <span>连播提示</span>
        <SquishSwitch checked={notice} onChange={setNotice} ariaLabel="连播提示" width={36} height={20} radius={0} trackColor="#27272a" trackOnColor="#f5f5f5" colorDuration={220}/>
      </div>
      <p className="setting-hint">片尾显示 5 秒倒计时，可取消本次连播。关闭提示不影响自动连播。</p>
    </div></>}
    {section === 'bluray' && <><div className="setting-row bluray-key-row">
      <span>蓝光密钥文件</span>
      <span className="bluray-key-actions">
        <button type="button" className="text-button" disabled={busy || downloading} onClick={() => keyFile.current?.click()}>
          {checking ? '检查中…' : keydb?.configured ? '已配置 · 更换' : '导入 KEYDB.cfg'}
        </button>
        <button type="button" className="text-button" disabled={busy || downloading} title="默认日语，英语补齐缺失条目" onClick={() => void downloadKeydb()}>
          {downloading ? '下载中…' : keydb?.configured ? '从 FindVUK 更新' : '从 FindVUK 自动下载'}
        </button>
      </span>
    </div>
    <p className="setting-hint">
      {checking && !keydb ? '检查中…' : keydb?.configured ? `已配置 · ${keydb.entries} 个条目` : '未配置，本地 libaacs 只能读取未加密或已缓存的蓝光。'}
      {' '}自动下载默认使用日语版，并用英语版补齐缺失条目；也可导入本地文件。文件安全复制到应用数据目录，不会修改原文件，也不会把密钥写入日志或发行包。
    </p>
    {keydb?.configured && <p className="setting-hint bluray-key-sources">
      已下载：{keydbSources(keydb)}
      {keydb.updatedAt ? ` · ${new Date(keydb.updatedAt).toLocaleString('zh-CN')}` : ''}
    </p>}
    {downloading && <div className="bluray-download" role="progressbar" aria-label="KEYDB.cfg 下载进度"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={downloadProgress?.percent ?? undefined}>
      <div className="bluray-download-line">
        <span>{downloadProgress?.message || '正在准备下载…'}</span>
        {downloadProgress?.percent != null && <span>{downloadProgress.percent}%</span>}
      </div>
      <div className="bluray-download-track" data-indeterminate={downloadProgress?.percent == null}>
        <span style={downloadProgress?.percent != null ? { width: `${downloadProgress.percent}%` } : undefined}/>
      </div>
    </div>}
    <input ref={keyFile} type="file" accept=".cfg,.txt,text/plain" hidden aria-label="选择 KEYDB.cfg"
      onChange={async event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) await importKeydb(file); }}/>
    {keyMessage && <p className="setting-hint bluray-key-message" role="status">{keyMessage}</p>}
    {(statusError || updateError) && <p className="form-error" role="alert">{statusError || updateError}</p>}
    <div className="make-mkv-row">
      <label>MakeMKV<div className="path-input"><input value={value.makeMkvLibrary} onChange={event => change('makeMkvLibrary', event.target.value)} disabled={busy} spellCheck={false} placeholder="libmmbd64.dll 完整路径；可留空"/><button type="button" className="text-button" disabled={busy} onClick={() => void choosePath('makeMkvLibrary', '选择 MakeMKV 兼容库', ['dll'])}>浏览</button></div></label>
      <label className="bluray-fallback">
        <input type="checkbox" checked={value.makeMkvFallback} disabled={busy} onChange={event => change('makeMkvFallback', event.target.checked)}/>
        <span>兼容兜底</span>
      </label>
    </div>
    <p className="setting-hint">仅在 libaacs 确认属于解密能力不足时自动尝试，不启动独立 MakeMKV 实例；普通读盘错误、光盘取出或停止播放不会触发。</p>
    </>}
    {section === 'engines' && <>
    <p className="setting-intro">需要指定其他播放器时，可在这里选择 MPV 或 VLC 的位置。</p>
    <label>MPV<div className="path-input"><input value={value.mpvExecutable} onChange={event => change('mpvExecutable', event.target.value)} disabled={busy} spellCheck={false} placeholder="mpv.exe 完整路径；留空自动检测"/><button type="button" className="text-button" disabled={busy} onClick={() => void choosePath('mpvExecutable', '选择 mpv.exe', ['exe'])}>浏览</button></div></label>
    <label>VLC · 本地视频 / CD / DVD / Blu-ray<div className="path-input"><input value={value.vlcLibrary} onChange={event => change('vlcLibrary', event.target.value)} disabled={busy} spellCheck={false} placeholder="留空使用内置 VLC；也可填写 libvlc.dll 完整路径"/><button type="button" className="text-button" disabled={busy} onClick={() => void choosePath('vlcLibrary', '选择 libvlc.dll', ['dll'])}>浏览</button></div></label>
    <p className="setting-hint">外置 VLC 不支持 AI 插帧。清空 VLC 路径并保存，下次播放将使用内置 VLC。</p>
    </>}
    {(readFailure || error) && <p className="form-error" role="alert">{readFailure || error}</p>}
    <footer className="settings-actions">
      {readFailure && <button type="button" className="text-button" onClick={() => {
        setBusy(true); setReadFailure(''); setReadAttempt(n => n + 1);
      }}>重新读取</button>}
      <button className="solid-button" disabled={busy}>{saved ? '已保存' : working ? '读取中' : '保存'}</button>
    </footer>
  </form>;
}
