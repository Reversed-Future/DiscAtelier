import '../ui/paneSwitch.css';
import '../ui/segmentedPair.css';
import { useEffect, useState, type ReactNode } from 'react';
import { invoke } from '../invoke';
import type { LibraryCopy } from '../library/types';
import type { VideoMetadata } from './gateway';
import type { PlaybackController } from '../playback/usePlayback';
import { CollectionSourceData } from './CollectionSourceData';
import { EpisodeList } from './EpisodeList';
import { mergeEpisodes } from './mergedEpisodes';
import { chapterFiles } from '../local/collectionEpisodes';
import type { TrackPlayback } from '../metadata/TrackRow';

interface LocalBinding { copyId: string; path: string; label: string; episode?: number | null; track?: number | null }

export function CollectionVideoChapters({ item, metadata, enabled, physical, hasPhysical, onSaved, onBusy, sourceKeys, player }: { item: LibraryCopy; metadata: VideoMetadata | null; enabled: boolean; physical: ReactNode; hasPhysical: boolean; onSaved(): Promise<void>; sourceKeys?:string[]; onBusy(value: boolean): void; player: PlaybackController }) {
  const [selectedTab, setTab] = useState<'physical' | 'work' | null>(null);
  const tab = selectedTab ?? (hasPhysical && !sourceKeys ? 'physical' : 'work');
  const physicalVisible = hasPhysical && tab === 'physical';
  const [local, setLocal] = useState<LocalBinding[]>([]);
  useEffect(() => {
    let active = true, request = 0;
    const load = () => {
      const token = ++request;
      void invoke<LocalBinding[]>('local_files_get').then(values => {
        if (active && token === request) setLocal(values.filter(binding => binding.copyId === item.id));
      }).catch(() => {});
    };
    load();
    window.addEventListener('local-files-changed', load);
    return () => { active = false; window.removeEventListener('local-files-changed', load); };
  }, [item.id]);
  function localPlayback(binding?: LocalBinding): TrackPlayback | undefined {
    if (!binding || binding.copyId !== item.id) return undefined;
    const current = player.active && player.snapshot?.source.playlist === `local:${binding.path}`;
    const playing = current && player.open;
    return {
      playing,
      busy: player.busy,
      play: () => { void player.startLocal(item.id, binding.path); },
    };
  }
  if (!metadata?.work) return <>{physical}</>;
  return <div className="collection-video-chapters">
    {hasPhysical && <nav className="chapter-source-switch segmented-pair" aria-label="章节内容"><button type="button" aria-pressed={tab === 'physical'} onClick={() => setTab('physical')}>实体收录</button><button type="button" aria-pressed={tab === 'work'} onClick={() => setTab('work')}>作品分集</button></nav>}
    <div className="chapter-source-body pane-stack persistent-pages">
      {hasPhysical && <div className="chapter-source-page" inert={!physicalVisible}>{physical}</div>}
      <div className="chapter-source-page" inert={physicalVisible}>
        <CollectionSourceData sourceKeys={sourceKeys} item={item} metadata={metadata} kind="chapters" enabled={enabled && !physicalVisible} onSaved={onSaved} onBusy={onBusy}>{(works, loading) => {
          const groups = mergeEpisodes(works, metadata.chapterLinks || []);
          const files = chapterFiles(groups, local);
          return groups.length ? <EpisodeList groups={groups} localPlayback={key => localPlayback(files.get(key))}/> : loading ? null : <p className="utility-copy">暂无作品分集信息。</p>;
        }}</CollectionSourceData>
      </div>
    </div>
  </div>;
}
