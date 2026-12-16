import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { invoke } from '../invoke';
import { videoDiscPages } from '../video/physicalContents';
import { mixedAlbum, musicPages, playable } from '../playback/mixedQueue';
import { DiscTabs, DiscTrackPanel } from '../metadata/DiscTrackView';
import type { ReleaseTrack } from '../metadata/gateway';
import type { LinkedMusicAlbum, DiscAlbumLink, SongLink } from '../integrations/gateway';
import { albumMatches, albumRowLabel, trackLeaves } from '../integrations/albumTracks';
import { trackKey } from '../integrations/trackMatches';
import type { PlaybackController } from '../playback/usePlayback';
import type { LibraryCopy } from '../library/types';
import type { TrackPlayback } from '../metadata/TrackRow';
import { localBindingByTrack } from '../local/albumTrackRefs';

interface LocalBinding { copyId: string; path: string; label: string; episode?: number | null; track?: number | null; disc?: string | null }

export interface PhysicalDiscSelection {
  preferredKey?: string;
  show(key: string | null): void;
}

export function CollectionTracks({ rows, albums, links, bindings, item, player, physical }: { physical?: PhysicalDiscSelection; rows: ReleaseTrack[]; albums: LinkedMusicAlbum[]; links: SongLink[]; bindings: DiscAlbumLink[]; item: LibraryCopy; player: PlaybackController }) {
  const [page, setPage] = useState<number | null>(null);
  const [local, setLocal] = useState<LocalBinding[]>([]);
  useEffect(() => {
    let active = true;
    const load = () => {
      void invoke<LocalBinding[]>('local_files_get').then(values => {
        if (active) setLocal(values.filter(binding => binding.copyId === item.id));
      }).catch(() => {});
    };
    load();
    window.addEventListener('local-files-changed', load);
    return () => { active = false; window.removeEventListener('local-files-changed', load); };
  }, [item.id]);
  const pages = useMemo(() => item.edition.categoryId === 'video' && (rows.length || !albums.length) ? videoDiscPages(rows, item.edition) : musicPages({ tracks: rows, title: item.edition.title, media: item.edition.media, albums }), [rows, albums, item.edition]);
  const music = useMemo(() => {
    if (item.edition.categoryId !== 'music') return new Map<string, never>();
    const album = mixedAlbum(item.editionId, item.id, { title: item.edition.title, media: item.edition.media,
      revision: item.editionRevision, tracks: rows, links, bindings, albums }, local);
    return new Map(album.filter(playable).map(row => [row.trackId, row]));
  }, [item, rows, links, bindings, albums, local]);
  function enqueue(track: ReleaseTrack): TrackPlayback['enqueue'] {
    const row = music.get(trackKey(track));
    return row && row.key !== player.musicQueue.activeTrack?.key ? where => player.musicQueue.add(row, where) : undefined;
  }
  const localByTrack = useMemo(() => localBindingByTrack(pages, local), [local, pages]);
  function localPlayback(track: ReleaseTrack): TrackPlayback | undefined {
    const binding = localByTrack.get(trackKey(track));
    if (!binding) return undefined;
    const playing = player.active && player.snapshot?.source.playlist === `local:${binding.path}`;
    return {
      playing, enqueue: enqueue(track),
      busy: player.busy,
      play: () => { void player.startLocal(item.id, binding.path); },
    };
  }
  const matches = useMemo(() => albumMatches(rows, albums, links, bindings, item.edition.media), [rows, albums, links, bindings, item.edition.media]);
  const preferredIndex = physical?.preferredKey ? pages.findIndex(disc => disc.key === physical.preferredKey) : 0;
  const index = Math.min(page ?? Math.max(0, preferredIndex), Math.max(0, pages.length - 1));
  const selectedKey = pages[index]?.key ?? null;
  const reportDisc = physical?.show;
  useLayoutEffect(() => {
    if (!reportDisc) return;
    reportDisc(selectedKey);
    return () => reportDisc(null);
  }, [reportDisc, selectedKey]);
  function playback(track: ReleaseTrack) {
    const song = matches.get(trackKey(track));
    const selected = song && player.snapshot?.source.mountPoint === item.editionId && player.snapshot.source.playlist === `netease-song:${song.id}` && player.active;
    if (!song) return undefined;
    return { playing: !!selected, enqueue: enqueue(track), busy: player.busy, play: () => { void player.startNetease(item.editionId, song.id, undefined, undefined, item.id); } };
  }
  return pages.length ? <div className="collection-tracks">{(!physical || pages.length > 1) && <DiscTabs pages={pages} page={index} onChange={setPage}/>}<DiscTrackPanel emptyLabel={item.edition.categoryId === 'video' ? '这张碟片还没有录入内容。' : undefined} disc={pages[index]} index={index} playback={playback} localPlayback={localPlayback} positionLabel={trackLeaves(rows).length ? undefined : row => albumRowLabel(row, albums)}/></div> : <p className="utility-copy">{item.edition.categoryId === 'video' ? '暂无本版章节资料' : '暂无曲目'}</p>;
}
