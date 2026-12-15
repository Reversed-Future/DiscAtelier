import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { LibraryCopy } from '../library/types';
import { netease, type MusicQueueContext } from '../integrations/gateway';
import { copyAction, type ContextAction } from '../ui/contextActions';
import { SwitchPane } from '../ui/SwitchPane';
import { Icon } from '../ui/Icon';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { Select } from '../ui/Select';
import { lyricOrderOptions } from '../playback/lyricOrder';
import { useLocalLyricOrder } from '../playback/lyricPreferences';
import { AUDIO_EXTENSIONS, extension } from './match';
import type { LocalBinding } from './localQueue';
import { cloudLyricPaths, lyricLabel, type LyricInfo } from './lyricSources';
import './local-lyrics.css';

function LyricOrderSelect({ file, busy }: { file: LocalBinding; busy: boolean }) {
  const { order, ready, change } = useLocalLyricOrder(file.copyId, file.path);
  const label = lyricOrderOptions.find(option => option.id === order)!.label;
  return <span className="local-lyric-order" data-custom={order !== 'auto'} title={'同一时间戳的歌词顺序 · ' + label}>
    <Select label={'歌词行序 · ' + label} options={lyricOrderOptions} value={order}
      disabled={busy || !ready} onChange={change} columns={2} fitContent/>
  </span>;
}

const lookupKey = (file: LocalBinding) => JSON.stringify([file.path, file.lyricsPath ?? null]);
const inspect = (files: LocalBinding[]) => invoke<LyricInfo[]>('local_lyrics_info', {
  files: files.map(({ path, lyricsPath }) => ({ path, lyricsPath: lyricsPath ?? null })),
});

function useSources(files: LocalBinding[], scan: unknown) {
  const [cache, setCache] = useState(new Map<string, LyricInfo>());
  const previous = useRef(scan);
  useEffect(() => {
    let live = true;
    const fresh = previous.current !== scan;
    previous.current = scan;
    const pending = files.filter(file => fresh || !cache.has(lookupKey(file)));
    async function check() {
      for (let i = 0; live && i < pending.length; i += 16) {
        const batch = pending.slice(i, i + 16);
        const results = await inspect(batch).catch(() => []);
        if (!live) return;
        setCache(current => {
          const next = new Map(current);
          batch.forEach((file, index) => next.set(lookupKey(file), results[index] ?? { origin: 'error', path: null }));
          return next;
        });
      }
    }
    void check();
    return () => { live = false; };
  }, [files, scan]);
  function remember(file: LocalBinding, info: LyricInfo) {
    setCache(current => new Map(current).set(lookupKey(file), info));
  }
  return { sources: cache, remember };
}

function useCloudLinks(files: LocalBinding[], items: LibraryCopy[]) {
  const contexts = useRef(new Map<string, Promise<MusicQueueContext | null>>());
  const [paths, setPaths] = useState(new Set<string>());
  useEffect(() => {
    let live = true;
    const groups = new Map<string, LocalBinding[]>();
    for (const file of files) {
      if (!file.copyId) continue;
      if (!groups.has(file.copyId)) groups.set(file.copyId, []);
      groups.get(file.copyId)!.push(file);
    }
    const linked = new Set<string>();
    void Promise.all(items.map(async item => {
      const group = groups.get(item.id);
      if (!group || item.edition.categoryId !== 'music') return;
      if (!contexts.current.has(item.editionId)) {
        contexts.current.set(item.editionId, netease.queueContext(item.editionId).catch(() => null));
      }
      const context = await contexts.current.get(item.editionId);
      if (live && context) cloudLyricPaths(context, group).forEach(path => linked.add(path));
    })).then(() => { if (live) setPaths(linked); });
    return () => { live = false; };
  }, [files, items]);
  return paths;
}

export function useLyricFiles(bindings: LocalBinding[], items: LibraryCopy[], scan: unknown,
  busy: boolean, setBusy: (value: boolean) => void, setError: (message: string) => void,
  update: (file: LocalBinding, path: string | null) => Promise<void>) {
  const files = useMemo(() => bindings.filter(file => AUDIO_EXTENSIONS.has(extension(file.path))), [bindings]);
  const { sources, remember } = useSources(files, scan);
  const linked = useCloudLinks(files, items);
  const byPath = useMemo(() => new Map(files.map(file => [file.path, file])), [files]);
  const changing = useRef(false);

  async function change(file: LocalBinding, remove = false) {
    if (busy || changing.current) return;
    changing.current = true;
    setError('');
    setBusy(true);
    try {
      let selected: string | null = null;
      if (!remove) {
        const path = await open({ title: '关联本地歌词', multiple: false, filters: [{ name: 'LRC 歌词', extensions: ['lrc'] }] });
        if (typeof path !== 'string') return;
        selected = path;
      }
      const next = { ...file, lyricsPath: selected };
      const [result] = await inspect([next]);
      if (!remove && result.origin !== 'manual') {
        setError('无法读取这份歌词，请选择包含歌词正文且不超过 1 MiB 的 LRC 文件。');
        return;
      }
      // Resolve the new source before changing the binding, including on unlink.
      remember(next, result);
      await update(file, selected);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { changing.current = false; setBusy(false); }
  }

  function actions(path: string): ContextAction[] {
    const file = byPath.get(path);
    if (!file || busy) return [];
    const active = sources.get(lookupKey(file))?.path;
    const actions: ContextAction[] = [];
    if (active) actions.push({
      label: '打开歌词所在位置', run: async () => {
        try { await invoke('local_lyrics_reveal', { path: active }); }
        catch (cause) { setError(errorMessage(cause)); }
      },
    }, copyAction('复制歌词路径', active));
    if (file.copyId) {
      actions.push({ label: file.lyricsPath ? '更换歌词文件' : '关联歌词文件', run: () => change(file) });
      if (file.lyricsPath) actions.push({ label: '解除歌词关联', run: () => change(file, true) });
    }
    if (actions.length) actions[0].separator = true;
    return actions;
  }

  function cell(path: string) {
    const file = byPath.get(path);
    if (!file) return <td className="local-files-miss">—</td>;
    const info = sources.get(lookupKey(file));
    const cloud = linked.has(path);
    const label = info ? lyricLabel(info, cloud) : '';
    const missing = file.lyricsPath && info && info.origin !== 'manual' && info.origin !== 'error';
    const hint = [missing && '手动关联不可用 · ' + file.lyricsPath, info?.path,
      info?.origin === 'missing' && cloud && '已关联网易云歌曲，播放时尝试获取歌词',
      file.copyId ? '点击选择 LRC 文件' : '请先选择收藏条目'].filter(Boolean).join('\n');
    return <td className="local-lyric-cell">
      <div className="local-lyric-row">
        <button type="button" className="local-lyric-pick" title={hint} aria-label={'选择歌词 · ' + (label || '正在检查')}
          disabled={!file.copyId} aria-disabled={busy} onClick={() => void change(file)}>
          <span className="pane-stack"><AnimatePresence initial={false}>
            {info && <SwitchPane key={JSON.stringify([info.origin, info.path, label, missing])}>
              {label}{missing && <span className="local-lyric-warning"> · 关联失效</span>}
            </SwitchPane>}
          </AnimatePresence></span>
          <LoadingIndicator active={!info} label="正在检查歌词"/>
        </button>
        {file.copyId && (info?.path || info?.origin === 'embedded') && <LyricOrderSelect file={file} busy={busy}/>}
        {file.lyricsPath && <button type="button" className="local-lyric-clear" disabled={busy}
          title="解除歌词关联，恢复自动匹配" aria-label="解除歌词关联" onClick={() => void change(file, true)}><Icon name="close"/></button>}
      </div>
    </td>;
  }
  return { visible: files.length > 0, cell, actions };
}
