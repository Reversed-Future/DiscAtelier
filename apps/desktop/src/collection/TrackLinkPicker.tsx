import { usePaneChange } from '../ui/usePaneChange';
import { useState } from 'react';
import { AlbumTabs } from '../integrations/AlbumTabs';
import { useCatalogLookup } from '../ui/useCatalogLookup';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { Modal } from '../ui/Modal';
import type { ReleaseTrack } from '../metadata/gateway';
import { netease, type LinkedMusicAlbum, type NeteaseSong } from '../integrations/gateway';
import { parseNeteaseShare } from '../integrations/shareLink';
import { errorMessage } from '../library/gateway';
import { time } from '../playback/gateway';

export function TrackLinkPicker({ track, positionLabel, albums, current, onClose, onSelect }: {
  track: ReleaseTrack; positionLabel: string; albums: LinkedMusicAlbum[]; current?: NeteaseSong;
  onClose(): void; onSelect(song: NeteaseSong | null): Promise<void> | void;
}) {
  const [selected, setSelected] = useState(() => current && albums.find(entry =>
    entry.album.tracks.some(song => song.id === current.id))?.album.albumId);
  const album = (albums.find(a => a.album.albumId === selected) || albums[0])?.album;
  const [saving, setBusy] = useState(false), [error, setError] = useState('');
  const lookup = useCatalogLookup(setError);
  const busy = saving || lookup.pending;
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<NeteaseSong | null>(null);
  const body = usePaneChange<HTMLDivElement>(album?.albumId);
  async function read() {
    if (busy) return;
    let reference;
    try { reference = parseNeteaseShare(query); }
    catch (cause) { setError(errorMessage(cause)); return; }
    if (!reference || reference.kind !== 'song') { setError('请粘贴网易云歌曲分享链接。'); return; }
    await lookup.run(id => netease.song(reference.id, id), setPreview);
  }
  async function select(song: NeteaseSong | null) {
    if (busy) return;
    setBusy(true); setError('');
    try { await onSelect(song); onClose(); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  return <Modal title="关联曲目" onClose={onClose} busy={saving} className="track-link-panel">
    <p className="track-link-title">{positionLabel} · {track.title}</p>
    {current && <p className="setting-hint">已关联：{[current.title, ...current.artists, `网易云 ID ${current.id}`].join(' · ')}</p>}
    <form className="integration-search" onSubmit={e => { e.preventDefault(); if (lookup.pending) lookup.stop(); else void read(); }}>
      <input aria-label="网易云歌曲分享链接" placeholder="粘贴歌曲分享链接，无需关联专辑" value={query} disabled={busy} onChange={e => { setQuery(e.target.value); setPreview(null); }}/>
      <button className="solid-button" disabled={saving || (!lookup.pending && !query.trim())}>{lookup.pending ? '停止' : '读取'}</button>
    </form>
    {!lookup.pending && preview && <section className="song-link-preview" aria-live="polite"><div><strong>{preview.title}</strong><small>{preview.artists.join(' / ')} · {time(preview.durationMs / 1000)}</small></div><button className="solid-button" disabled={busy} onClick={() => void select(preview)}>关联这首歌</button></section>}
    {!!album?.tracks.length && <p className="setting-hint">也可从已关联专辑中选择</p>}
    {albums.length > 1 && <AlbumTabs albums={albums} selected={album?.albumId} onChange={setSelected} disabled={busy}/>}
    <div ref={body} className="track-link-list lookup-results" aria-busy={lookup.pending}><LoadingIndicator active={lookup.pending} label="正在读取歌曲"/>{!lookup.pending && album?.tracks.map(t => <button key={t.id} disabled={busy} aria-pressed={current?.id === t.id} onClick={() => void select(t)}><span>{t.disc} · {t.number}</span><strong>{t.title}</strong><time>{time(t.durationMs / 1000)}</time></button>)}</div>
    <footer><button className="text-button" disabled={busy} onClick={() => void select(null)}>{album ? '恢复自动匹配' : '解除关联'}</button></footer>
    <p className="form-error" role="alert">{error}</p>
  </Modal>;
}
