import { GameContent } from '../game/GameContent';
import { DiscFaceField, type DiscFaceDraft } from './DiscFaceField';
import type { Descriptor, EditionDraft } from '../library/types';
import type { EditionContent } from '../metadata/gateway';
import type { VideoMetadata } from '../video/gateway';
import { VideoDiscEditor } from '../video/VideoDiscEditor';
import { ChapterLinkEditor } from '../video/ChapterLinkEditor';
import { videoWorks } from '../video/sources';
import { VideoPartsEditor } from '../video/VideoPartsEditor';
import { VideoSourcesEditor } from '../video/VideoSourcesEditor';
import { MusicEditor, VideoEditor } from './ContentEditor';
import { MusicMediaFields } from './MusicMediaFields';
import type { EditorPage } from './editionNavigation';

export function EditionTabs({page, video, game, purchase, accessories, copyOnly, disabled, onChange}: {
  page: EditorPage; video: boolean; game?: boolean; purchase?: boolean; accessories?: boolean; copyOnly?: boolean; disabled: boolean; onChange(page: EditorPage): void;
}) {
  const tabs: [EditorPage, string][] = copyOnly ? [] : [['edition', '版本信息'], ['discs', game ? '实体载体' : video ? '实体碟片' : '碟片与曲目'],
    ['content', game || video ? '作品资料' : '专辑资料'], ['model', '模型']];
  if (accessories) tabs.splice(2, 0, ['accessories', '实体附件']);
  if (purchase) tabs.push(['purchase', '购入信息']);
  return <nav className="detail-tabs editor-page-tabs" aria-label="版本录入">{tabs.map(([id, label]) =>
    <button key={id} type="button" disabled={disabled} aria-current={page === id ? 'page' : undefined}
      className={page === id ? 'active' : ''} onClick={() => onChange(id)}>{label}</button>)}</nav>;
}

export function EditionDetails({page, discFaces, edition, onEdition, carriers, content, onContent, metadata, onMetadata, onBusy, focusDisc, focusWork}: {
  page: 'discs' | 'content'; discFaces?: DiscFaceDraft; edition: EditionDraft; onEdition(value: EditionDraft, removedIndex?: number): void; carriers: Descriptor[];
  content: EditionContent | null; onContent(value: EditionContent): void; metadata: VideoMetadata;
  onMetadata(value: VideoMetadata): void; onBusy(value: boolean): void; focusDisc?: number; focusWork?: number;
}) {
  const game = edition.categoryId === 'game';
  carriers = carriers.filter(c => game ? c.id !== 'vinyl' : c.id !== 'cartridge');
  if (edition.categoryId === 'video' && page === 'content') return <>
    <VideoSourcesEditor value={metadata} initialQuery={edition.title} onChange={onMetadata}
      onFirstWork={work => { if (!edition.title.trim()) onEdition({...edition, title: work.title}); }}/>
    <VideoPartsEditor value={metadata} onChange={onMetadata}/>
    <ChapterLinkEditor works={videoWorks(metadata)} links={metadata.chapterLinks || []}
      onChange={chapterLinks => onMetadata({...metadata, chapterLinks})}/>
    <VideoEditor key={focusWork} initialWork={focusWork} metadata={metadata} setMetadata={onMetadata} onBusy={onBusy}/>
  </>;
  if (!content) return <p className="utility-copy">正在读取资料…</p>;
  if (edition.categoryId === 'video') return <VideoDiscEditor key={focusDisc} focusDisc={focusDisc} discFaces={discFaces} edition={edition} carriers={carriers} content={content} onEdition={onEdition} onContent={onContent}/>;
  if (game && page === 'content') return <GameContent onBusy={onBusy} edition={edition} onEdition={onEdition} carriers={carriers} content={content} onChange={onContent}/>;
  return <>{page === 'discs' && <MusicMediaFields value={edition} onChange={onEdition} carriers={carriers} content={content} onContent={onContent}/>}
    {page === 'discs' && discFaces && <DiscFaceField media={edition.media} {...discFaces}/>}
    {!game && <MusicEditor section={page} edition={edition} content={content} onChange={onContent}/>}</>;
}
