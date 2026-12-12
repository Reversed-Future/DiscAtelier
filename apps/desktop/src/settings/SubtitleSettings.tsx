import SquishSwitch from '../ui/SquishSwitch';
import { WhisperBenchmark } from './WhisperBenchmark';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { Channel, invoke } from '../invoke';
import { useEffect, useRef, useState } from 'react';
import { Select } from '../ui/Select';
import { DisclosureBody } from '../ui/DisclosureBody';
import { errorMessage } from '../library/gateway';
import { open } from '@tauri-apps/plugin-dialog';

import { CaptionAppearanceSettings } from './CaptionAppearanceSettings';
import type { CaptionAppearance } from '../playback/captionAppearance';
import { ModelDownloadProgress, type ModelProgress } from './ModelDownloadProgress';

interface Preferences { model: string; language: string; bilingual: boolean; voiceDetection: boolean; discReadAhead: boolean; progressive: boolean; appearance: CaptionAppearance; downloadSource: string; translationProvider: string }
interface Status { preferences: Preferences; models: { id: string; bytes: number }[]; installed: string[]; incomplete: string[] }
const labels: Record<string, string> = { tiny: 'Tiny', base: 'Base', small: 'Small', medium: 'Medium', 'large-v3-turbo': 'Large V3 Turbo', 'large-v3': 'Large V3', 'anime-whisper': 'Anime Whisper', 'qwen3-asr-0.6b': 'Qwen3-ASR 0.6B' };
const parameters: Record<string, string> = { tiny: '3900 万', base: '7400 万', small: '2.44 亿', medium: '7.69 亿', 'large-v3-turbo': '8.09 亿', 'large-v3': '15.5 亿' };
const languages = [{ id: 'ja', label: '日语' }, { id: 'en', label: '英语' }, { id: 'zh', label: '中文' }, { id: 'auto', label: '自动检测' }];

export type SubtitleSection = 'appearance' | 'speech' | 'models';
const introductions: Record<SubtitleSection, string> = {
  appearance: '在播放器的字幕菜单选择原片字幕、外挂文件或 AI 听译。使用应用样式时，字幕会按下方预览显示。',
  speech: '在视频播放器的字幕菜单中开启 AI 听译。首次使用请先在「听译模型」中下载或导入模型。',
  models: '选择并下载用于本机识别对白的模型。',
};

export function SubtitleSettings({ section, onAssistant, onBusy }: {
  section: SubtitleSection; onAssistant(): void; onBusy(value: boolean): void;
}) {
  const [status, setStatus] = useState<Status>();
  const [draft, setDraft] = useState<Preferences>();
  const [progress, setProgress] = useState<ModelProgress | null>(null);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const alive = useRef(false), downloading = useRef(false);
  useEffect(() => {
    alive.current = true;
    void invoke<Status>('subtitle_settings').then(value => {
      if (alive.current) { setStatus(value); setDraft(value.preferences); }
    }).catch(e => { if (alive.current) setError(errorMessage(e)); });
    return () => { alive.current = false; if (downloading.current) void invoke('subtitle_download_cancel').catch(() => {}); };
  }, []);
  useEffect(() => {
    if (saving || testing) { onBusy(true); return () => onBusy(false); }
  }, [saving, testing, onBusy]);
  async function download() {
    const model = status?.models.find(m => m.id === draft?.model);
    if (!draft || !model || downloading.current) return;
    setError(''); setMessage(''); downloading.current = true;
    setProgress({ received: 0, total: model.bytes, bytesPerSecond: 0, remainingSeconds: null });
    const events = new Channel<ModelProgress>();
    events.onmessage = value => { if (alive.current) setProgress(value); };
    try {
      await invoke('subtitle_download', { id: draft.model, source: draft.downloadSource, progress: events });
      if (alive.current) setMessage('模型已下载并校验。');
    } catch (e) { if (alive.current) setError(errorMessage(e)); }
    finally {
      try {
        const updated = await invoke<Status>('subtitle_settings');
        if (alive.current) setStatus(updated);
      } catch (e) { if (alive.current) setError(errorMessage(e)); }
      downloading.current = false;
      if (alive.current) setProgress(null);
    }
  }
  async function save() {
    setSaving(true); setError(''); setMessage('');
    try { await invoke('subtitle_settings_save', { preferences: draft }); window.dispatchEvent(new Event('discatelier-subtitles-saved')); setMessage('已保存。听译设置在下次开启字幕时生效，预读设置在下次播放光盘时生效。'); }
    catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  }
  async function uninstall() {
    if (!draft) return;
    setSaving(true); setError(''); setMessage('');
    try {
      await invoke('subtitle_uninstall', { id: draft.model });
      const updated = await invoke<Status>('subtitle_settings');
      if (alive.current) { setStatus(updated); setMessage(`${labels[draft.model]} 已卸载。`); }
    } catch (e) { if (alive.current) setError(errorMessage(e)); }
    finally { if (alive.current) setSaving(false); }
  }
  async function importModel() {
    if (!draft) return;
    setSaving(true); setMessage(''); setError('');
    try {
      const file = await open({ title: `选择 ggml-${draft.model}.bin`, multiple: false, filters: [{ name: 'Whisper 模型', extensions: ['bin'] }] });
      if (typeof file !== 'string') return;
      await invoke('subtitle_import', { id: draft.model, file });
      const updated = await invoke<Status>('subtitle_settings');
      if (alive.current) { setStatus(updated); setMessage('模型已导入并校验。'); }
    } catch (e) { if (alive.current) setError(errorMessage(e)); }
    finally { if (alive.current) setSaving(false); }
  }
  const busy = saving || testing || progress !== null;
  function change(update: Partial<Preferences>) { setDraft(p => p && ({ ...p, ...update })); setMessage(''); setError(''); }
  return <section>
    <div className="subtitle-settings-intro">
      <p className="setting-intro">{introductions[section]}</p>
      <LoadingIndicator active={!status && !error} label="正在读取字幕设置"/>
    </div>
    {status && draft && <>
      {section === 'models' && <>
      <div className="setting-row"><span>听译模型</span><Select label="听译模型" value={draft.model} disabled={busy} onChange={model => change({ model })}
        options={status.models.map(m => ({ id: m.id, label: `${labels[m.id]} · ${Math.round(m.bytes / 1048576)} MiB${status.installed.includes(m.id) ? ' · 已下载' : ''}` }))}/></div>
      <p className="setting-hint">{draft.model === 'anime-whisper' ? '用于日语动画对白，识别语言固定为日语。' :
        draft.model === 'qwen3-asr-0.6b' ? '多语言识别。模型和音频编码器来自所选下载源，本地运行组件从 GitHub 下载。' :
        `${labels[draft.model]} 有 ${parameters[draft.model]} 个参数。${draft.model === 'base' ? '建议从 Base 开始试听。' : draft.model === 'tiny' ? '适合优先考虑识别速度。' : '可通过下方测试查看本机识别速度。'}`}</p>
      <div className="setting-row"><span>模型下载源</span><Select label="模型下载源" value={draft.downloadSource} disabled={busy}
        options={[{ id: 'hugging-face', label: 'Hugging Face' }, { id: 'hf-mirror', label: 'HF-Mirror' }]} onChange={downloadSource => change({ downloadSource })}/></div>
      </>}
      <div hidden={section !== 'models'}>
        <WhisperBenchmark key={draft.model} model={draft.model} disabled={saving || !!progress || !status.installed.includes(draft.model)} onRunning={setTesting}/>
      </div>
      {section === 'models' && <>
      {progress && <><ModelDownloadProgress progress={progress}/><p className="setting-hint">切换设置页时会继续下载。关闭设置窗口会取消本次下载。</p></>}
      <div className="settings-actions">
        {status.installed.includes(draft.model)
          ? <button className="text-button" disabled={busy} onClick={() => void uninstall()}>卸载 {labels[draft.model]}</button>
          : <>{draft.model !== 'qwen3-asr-0.6b' && <button className="text-button" disabled={busy} onClick={() => void importModel()}>导入本地模型</button>}
            {status.incomplete?.includes(draft.model) && !progress && <button className="text-button" disabled={busy} onClick={() => void uninstall()}>清理未完成下载</button>}
            {progress ? <button className="text-button" onClick={() => void invoke('subtitle_download_cancel')}>取消下载</button>
              : <button className="text-button" disabled={busy} onClick={() => void download()}>下载 {labels[draft.model]}</button>}</>}
      </div>
      </>}
      {section === 'speech' && <>
      <div className="setting-row"><span>对白语言</span><Select label="对白语言" value={draft.model === 'anime-whisper' ? 'ja' : draft.language} options={languages} disabled={busy || draft.model === 'anime-whisper'} onChange={language => change({ language })}/></div>
      <div className="setting-row"><span>人声检测</span>
        <SquishSwitch ariaLabel="人声检测" checked={draft.voiceDetection} disabled={busy}
          onChange={voiceDetection => change({ voiceDetection })} width={36} height={20} radius={0}
          trackColor="#27272a" trackOnColor="#f5f5f5" colorDuration={220}/>
      </div>
      <p className="setting-hint">Silero VAD 在本机跳过未检测到人声的片段。如果漏掉轻声对白，可关闭此项。</p>
      <div className="setting-row"><span>光盘听译预读（实验性）</span>
        <SquishSwitch ariaLabel="光盘听译预读" checked={draft.discReadAhead} disabled={busy}
          onChange={discReadAhead => change({ discReadAhead })} width={36} height={20} radius={0}
          trackColor="#27272a" trackOnColor="#f5f5f5" colorDuration={220}/>
      </div>
      <p className="setting-hint">下次用内置 VLC 播放 DVD 或蓝光时提前缓冲音画，为听译留出时间。启动和跳转可能稍慢。</p>
      <div className="setting-row"><span>字幕内容</span><Select label="字幕内容" value={draft.bilingual ? 'both' : 'original'} disabled={busy}
        options={[{ id: 'both', label: '原文＋简体中文' }, { id: 'original', label: '仅原文' }]} onChange={v => change({ bilingual: v === 'both' })}/></div>
      <div className="setting-row"><span>本地视频原文显示</span><Select label="本地视频原文显示" value={draft.progressive ? 'phrases' : 'sentence'} disabled={busy}
        options={[{ id: 'sentence', label: '整句显示' }, { id: 'phrases', label: '智能渐显（实验性）' }]}
        onChange={v => change({ progressive: v === 'phrases' })}/></div>
      <div className="setting-row"><span>字幕翻译服务</span><Select label="字幕翻译服务" value={draft.translationProvider} disabled={busy}
        options={[{id:'assistant',label:'沿用 AI 助手'},{id:'indexTranslate',label:'哔哩哔哩 · Index-Translate'}]}
        onChange={translationProvider=>change({translationProvider})}/></div>
      <p className="setting-hint">开启双语听译、原片或外挂字幕翻译时，仅将字幕文字发送至{draft.translationProvider==='indexTranslate'?'哔哩哔哩 Index-Translate':'助手配置的翻译服务'}。音频在本机处理。</p>
      <DisclosureBody id="subtitle-assistant-link" open={draft.translationProvider !== 'indexTranslate'}>
        <button type="button" className="text-button settings-related" disabled={saving} onClick={onAssistant}>配置 AI 翻译服务 →</button>
      </DisclosureBody>
      </>}
      {section === 'appearance' && <>
      <CaptionAppearanceSettings value={draft.appearance} bilingual={draft.bilingual} disabled={busy} onChange={appearance => change({ appearance })}/>
      </>}
      <footer className="settings-actions">
        <button className="solid-button" disabled={busy} onClick={() => void save()}>保存字幕设置</button>
      </footer></>}
    {message && <p className="setting-hint" role="status">{message}</p>}{error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
