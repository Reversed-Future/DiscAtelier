import type { LocalBinding as Binding } from './localQueue';
import { useLyricFiles } from './useLyricFiles';
import type { PlaybackController } from '../playback/usePlayback';
import { useEffect, useMemo, useState } from 'react';
import { invoke } from '../invoke';
import { open } from '@tauri-apps/plugin-dialog';
import { errorMessage, library } from '../library/gateway';
import { netease } from '../integrations/gateway';
import type { LibraryCopy } from '../library/types';
import { isAudio, matchTrack, parseEpisode, parseTrack, type TrackTitle } from './match';
import { albumTrackRefs, matchAlbumTrack } from './albumTrackRefs';
import { loadVideoChapters } from './videoChapters';
import { AssociateFile, assignPosition } from './AssociateFile';
import { FolderPicker } from './FolderPicker';
import { Select } from '../ui/Select';
import { Modal } from '../ui/Modal';
import { copyAction, setContextActions } from '../ui/contextActions';

interface ScannedFile {
  path: string;
  relativePath: string;
  name: string;
  size: number;
}
interface Row {
  lyricsPath?: string | null;
  file: ScannedFile;
  number: string;
  title: string;
  disc: string | null;
}

function savedTitle(binding: Binding) {
  const parts = binding.label.split(' · ');
  return parts.length > 2 ? parts[parts.length - 1] : '';
}

function sortRows(values: Row[]) {
  return [...values].sort((left, right) => {
    const number = (Number(left.number) || Number.MAX_SAFE_INTEGER) - (Number(right.number) || Number.MAX_SAFE_INTEGER);
    return number || left.file.relativePath.localeCompare(right.file.relativePath);
  });
}

function matchRow(item: LibraryCopy, file: ScannedFile, tracks: TrackTitle[]) {
  if (item.edition.categoryId === 'music' || isAudio(file)) {
    const matched = matchAlbumTrack(`${file.relativePath} ${file.name}`, tracks, '', isAudio(file) ? 'audio' : 'video');
    if (matched) return { number: String(matched.number), title: matched.title, disc: matched.disc || null };
    // With album metadata, unmatched/ambiguous titles stay unassociated rather
    // than guessing a number that may belong to another disc.
    if (!tracks.length) {
      // An artist - title filename must not be mistaken for a trailing track number.
      if (/^\s*\d{1,3}(?:\s|[-–—])/.test(file.name)) {
        const value = parseTrack(file.name);
        if (value) return { number: String(value), title: '', disc: null };
      }
    }
    return { number: '', title: '', disc: null };
  }
  const matched = matchTrack(file.name, tracks);
  const value = tracks.find(entry => entry.title === matched?.title)?.number ?? parseEpisode(file.name);
  return { number: value ? String(value) : '', title: matched?.title || '', disc: null };
}

export function LocalItemPanel({ player, item, onClose }: { player: PlaybackController; item: LibraryCopy; onClose(): void }) {
  const [editing, setEditing] = useState<Binding | null>(null);
  const video = item.edition.categoryId === 'video';
  const [all, setAll] = useState<Binding[]>([]);
  const [tracks, setTracks] = useState<TrackTitle[]>([]);
  const [readingChapters, setReadingChapters] = useState(video);
  const [folder, setFolder] = useState('');
  const [files, setFiles] = useState<ScannedFile[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    invoke<Binding[]>('local_files_get').then(values => {
      if (active) { setAll(values); setLoaded(true); }
    }).catch(cause => {
      if (active) { setError(errorMessage(cause)); setLoaded(true); }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (item.edition.categoryId === 'video') {
      setReadingChapters(true);
      loadVideoChapters(item.editionId).then(values => { if (active) setTracks(values); })
        .catch(cause => { if (active) setError(errorMessage(cause)); })
        .finally(() => { if (active) setReadingChapters(false); });
      return () => { active = false; };
    }
    if (item.edition.categoryId !== 'music') return;
    Promise.all([
      library.content(item.editionId).catch(() => null),
      netease.albums(item.editionId).catch(() => []),
    ]).then(([content, albums]) => {
      if (!active) return;
      if (content?.tracks.length) {
        setTracks(albumTrackRefs(content.tracks, item.edition.title, item.edition.media));
      } else {
        setTracks(albumTrackRefs(albums.flatMap(entry => entry.album.tracks.map((song, index) => ({
          title: song.title,
          position: `${song.disc || 1}-${song.number || index + 1}`,
          duration: '',
          type_: 'track',
          sub_tracks: [],
        }))), item.edition.title, item.edition.media));
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [item.editionId, item.edition.categoryId]);
  useEffect(() => {
    if (!tracks.length) return;
    setRows(current => sortRows(current.map(row => {
      const matched = matchRow(item, row.file, tracks);
      const useMatch = !row.title && !!matched.title;
      return {
        ...row,
        number: useMatch ? matched.number : row.number || matched.number,
        title: row.title || matched.title,
        disc: row.disc || matched.disc,
      };
    })));
  }, [tracks, item]);

  const own = useMemo(() => all.filter(binding => binding.copyId === item.id)
    .sort((left, right) => (left.disc || '').localeCompare(right.disc || '')
      || (left.track || Number.MAX_SAFE_INTEGER) - (right.track || Number.MAX_SAFE_INTEGER)), [all, item.id]);

  async function scan(path: string) {
    if (!path.trim()) return;
    setBusy(true); setError(''); setFolder(path);
    try {
      const scanned = await invoke<ScannedFile[]>('local_files_scan', { folder: path });
      setFiles(scanned);
      const saved = new Map(own.map(binding => [binding.path, binding.lyricsPath]));
      setRows(sortRows(scanned.map(file => ({ file, lyricsPath: saved.get(file.path), ...matchRow(item, file, tracks) }))));
      if (!scanned.length) setError('这个文件夹里没有找到支持的音视频文件。');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally { setBusy(false); }
  }

  async function chooseFolder() {
    const selected = await open({ directory: true, multiple: false, title: `选择「${item.edition.title}」的本地文件文件夹` });
    if (typeof selected === 'string') await scan(selected);
  }

  function bindings(): Binding[] {
    return rows.map(row => {
      const value = Number(row.number);
      const number = Number.isInteger(value) && value > 0 ? value : null;
      return assignPosition({ copyId: item.id, path: row.file.path, lyricsPath: row.lyricsPath, label: '' },
        item.edition.title, video, number, row.title, row.disc);
    });
  }

  async function saveBindings(next: Binding[]) {
    await invoke('local_files_save', { bindings: next });
    setAll(next);
    window.dispatchEvent(new Event('local-files-changed'));
  }

  async function saveFile(file: Binding) {
    const latest = await invoke<Binding[]>('local_files_get');
    const index = latest.findIndex(value => value.copyId === file.copyId && value.path === file.path);
    if (index < 0) throw new Error('文件关联已改变，请重新打开本地文件。');
    latest[index] = { ...latest[index], episode: file.episode, track: file.track, disc: file.disc, label: file.label };
    await saveBindings(latest);
  }

  const listed = useMemo(() => files.length ? bindings() : own, [files, rows, own, item]);
  const collection = useMemo(() => [item], [item]);
  const lyrics = useLyricFiles(listed, collection, files, busy, setBusy, setError, async (file, lyricsPath) => {
    if (files.length) {
      setRows(current => current.map(row => row.file.path === file.path ? { ...row, lyricsPath } : row));
      return;
    }
    const next = all.map(binding => binding.copyId === file.copyId && binding.path === file.path
      ? { ...binding, lyricsPath } : binding);
    await saveBindings(next);
  });

  async function save() {
    setBusy(true); setError('');
    try {
      await saveBindings([...all.filter(binding => binding.copyId !== item.id), ...bindings()]);
      setFiles([]); setRows([]);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  function updateNumber(index: number, value: string) {
    setRows(current => current.map((row, position) => {
      if (position !== index) return row;
      const number = Number(value);
      const candidates = Number.isInteger(number) && number > 0
        ? tracks.filter(track => track.number === number && (!row.disc || track.disc === row.disc)) : [];
      const album = candidates.length === 1 ? candidates[0] : null;
      return { ...row, number: value, title: album?.title || '', disc: album?.disc || row.disc };
    }));
  }

  function trackValue(row: Row) {
    const index = tracks.findIndex(track => track.title === row.title && track.number === Number(row.number) && (!row.disc || track.disc === row.disc));
    const fallback = tracks.findIndex(track => track.title === row.title);
    return index >= 0 ? String(index) : fallback >= 0 ? String(fallback) : '';
  }

  function updateTitle(index: number, value: string) {
    const track = Number(value);
    if (!value || !Number.isInteger(track) || track < 0 || !tracks[track]) {
      setRows(current => current.map((row, position) => position === index ? { ...row, title: '', number: '', disc: null } : row));
      return;
    }
    const number = tracks[track].number || track + 1;
    setRows(current => current.map((row, position) => position === index ? {
      ...row,
      title: tracks[track].title,
      disc: tracks[track].disc || null,
      number: String(number),
    } : row));
  }

  async function play(path: string) {
    setBusy(true); setError('');
    try { if (await player.startLocal(item.id, path)) onClose(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={`本地文件 · ${item.edition.title}`} onClose={onClose} wide busy={busy} className="local-files-panel">
    <div className="local-files-settings">
      <p className="setting-hint">这个文件夹只关联到当前收藏。每个文件可以单独填写章节或轨号；保存后从这里直接播放。</p>
      <FolderPicker value={folder} onChange={setFolder} busy={busy || !loaded}
        onBrowse={() => void chooseFolder()} onScan={() => void scan(folder)}/>
    </div>
    {(error || player.error) && <p className="form-error" role="alert">{error || player.error}</p>}
    {!loaded && <p className="utility-copy">正在读取关联…</p>}
    {!!own.length && !files.length && <>
      <div className="local-files-summary"><span>已扫描到 {own.length} 个文件</span><button type="button" className="text-button" disabled={busy} onClick={() => {
        setError('');
        const next = all.filter(binding => binding.copyId !== item.id);
        setBusy(true);
        void saveBindings(next).catch(cause => setError(errorMessage(cause))).finally(() => setBusy(false));
      }}>清除本收藏关联</button></div>
      <div className="local-files-table-wrap"><table className="local-files-table local-saved-items" data-lyrics={lyrics.visible}><thead><tr><th>文件</th><th>位置</th><th>{item.edition.categoryId === 'video' ? '章节' : '歌曲'}</th>{lyrics.visible && <th>歌词</th>}<th>操作</th></tr></thead><tbody>
        {own.map(binding => {
          const associated = video ? binding.episode != null : binding.track != null;
          return <tr key={binding.path} onContextMenu={event => setContextActions(event, [
            ...(associated && !busy ? [{label: '播放本地文件', run: () => play(binding.path)}] : []),
            ...(!busy && !readingChapters ? [{label: associated ? '更改关联' : '关联', run: () => setEditing(binding)}] : []),
            {label: '打开文件所在位置', run: async () => {
              setError('');
              try { await invoke('local_file_reveal', {copyId: item.id, path: binding.path}); }
              catch (cause) { setError(errorMessage(cause)); }
            }},
            copyAction('复制文件路径', binding.path), ...lyrics.actions(binding.path),
          ])}><td title={binding.path}><span>{binding.path.split(/[\\/]/).pop()}</span></td>
          <td>{binding.episode ? `第 ${binding.episode} 章` : binding.track ? `${binding.disc ? `${binding.disc} · ` : ''}第 ${binding.track} 轨` : '—'}</td>
          <td><span className="local-track-title">{item.edition.categoryId === 'video' ? (savedTitle(binding) || (binding.episode ? `第 ${binding.episode} 章` : '—')) : savedTitle(binding) || '—'}</span></td>
          {lyrics.visible && lyrics.cell(binding.path)}
          <td><button type="button" className="text-button" disabled={busy || (!associated && readingChapters)}
            onClick={() => associated ? void play(binding.path) : setEditing(binding)}>{associated ? '播放' : '关联'}</button></td></tr>;
        })}
      </tbody></table></div>
    </>}
    {!!files.length && <>
      <div className="local-files-summary"><span>{rows.length} 个文件将关联到当前收藏</span></div>
      <div className="local-files-table-wrap"><table className="local-files-table" data-lyrics={lyrics.visible}><thead><tr><th>文件</th><th>{item.edition.categoryId === 'video' ? '章节' : '轨号'}</th><th>{item.edition.categoryId === 'video' ? '关联章节' : '关联歌曲'}</th>{lyrics.visible && <th>歌词</th>}<th>操作</th></tr></thead><tbody>
        {rows.map((row, index) => <tr key={row.file.path} onContextMenu={event => setContextActions(event, [
          copyAction('复制文件路径', row.file.path), ...lyrics.actions(row.file.path),
        ])}>
          <td title={row.file.relativePath}><span>{row.file.relativePath}</span></td>
          <td><div className="local-track-cell"><input type="number" min="1" max="9999" aria-label={`${row.file.name} 的${item.edition.categoryId === 'video' ? '章节' : '轨号'}`} value={row.number}
            onChange={event => updateNumber(index, event.target.value)}/>{row.disc && <span className="local-track-manual">{row.disc}</span>}</div></td>
          <td>{tracks.length
            ? <Select label={`${row.file.name} 的${item.edition.categoryId === 'video' ? '关联章节' : '关联歌曲'}`} value={trackValue(row)}
              options={[{ id: '', label: '不指定' }, ...tracks.map((track, trackIndex) => ({ id: String(trackIndex), label: `${track.disc ? `${track.disc} · ` : ''}${track.label || track.title}` }))]}
              onChange={value => updateTitle(index, value)}/>
            : <span className={row.number ? 'local-track-manual' : 'local-files-miss'}>{item.edition.categoryId === 'video' ? (row.number ? `第 ${row.number} 章` : '未匹配到章节') : (row.number ? '手动填写' : '未匹配到曲目')}</span>}</td>
          {lyrics.visible && lyrics.cell(row.file.path)}
          <td><button type="button" className="text-button" disabled={busy} onClick={() => setRows(current => current.filter((_, position) => position !== index))}>移除</button></td>
        </tr>)}
      </tbody></table></div>
      <div className="settings-actions">
        <span className="setting-hint">留空表示只关联文件，不指定章节或轨号。</span>
        <button type="button" className="solid-button" disabled={busy || !rows.length} onClick={() => void save()}>保存关联</button>
      </div>
    </>}
    {editing && <AssociateFile file={editing} album={item.edition.title} video={video} tracks={tracks}
      onClose={() => setEditing(null)} onSave={saveFile}/>}
  </Modal>;
}
