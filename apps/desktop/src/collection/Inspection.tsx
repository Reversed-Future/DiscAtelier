import { GameNavigation } from '../game/GameNavigation';
import { gameDetailTabs } from '../game/detailTabs';
import { GameLauncher } from '../game/GameLauncher';
import { GameDetails, GameTabs, gameFields } from '../game/GameDetails';
import { CollectionDiscAction } from '../playback/CollectionDiscAction';
import { useCollectionDiscPlayback } from '../playback/useCollectionDiscPlayback';
import { CollectionVideoChapters } from '../video/CollectionVideoChapters';
import { workTitles } from '../video/titles';
import { VideoDetails } from '../video/VideoDetails';
import { CollectionVideoCharacters } from '../video/CollectionVideoCharacters';
import { VideoIntroduction } from '../video/VideoIntroduction';
import { videoWorks } from '../video/sources';
import { CollectionVideoGallery } from '../video/CollectionVideoGallery';
import type { VideoMetadata } from '../video/gateway';
import { partView } from '../video/parts';
import { portraitCover } from '../library/coverShape';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Descriptor, LibraryCopy } from '../library/types';
import { mediumLabel } from '../library/mediumLabel';
import { SaleDetails } from './sales/SaleSummary';
import { statuses } from '../library/types';
import { DeleteCollection } from './DeleteCollection';
import { ConvertedPrice } from '../exchange/ConvertedPrice';
import { formatPrice } from '../library/money';
import { Modal } from '../ui/Modal';
import { Icon } from '../ui/Icon';
import '../ui/paneSwitch.css';
import { useArchiveVisible } from './archive/visibility';
import { CollectionArchive } from './archive/CollectionArchive';
import { copyAction, setContextActions } from '../ui/contextActions';
import { EditionContents } from './EditionContents';
import { useEditionContent } from './useEditionContent';
import { NeteasePanel } from '../integrations/NeteasePanel';
import { CollectionSource } from '../metadata/CollectionSource';
import { useMusicSupplement } from './useMusicSupplement';
import type { PlaybackController } from '../playback/usePlayback';
import { useOpticalPresence } from '../optical/useOpticalPresence';
import { OpticalTitleBadge } from '../optical/OpticalTitleBadge';
import { useCoverTilt } from './useCoverTilt';
import { LocalItemPanel } from '../local/LocalItemPanel';

export function Inspection({ onSale, onRepurchase, item, carriers, onClose, onSaved, onDeleted, edit, artworkSlot, prepareClose, modelBusy, markOwned, markingOwned, player, metadata, metadataError, partId, onPart, onOptical, waitingForDisc, suspendDisc = false, hidden = false }: {
  item: LibraryCopy; carriers: Descriptor[]; onClose(): void; onSaved(): Promise<void>; onDeleted(): Promise<void>; edit(page: 'edition' | 'purchase'): void;
  artworkSlot(node: HTMLDivElement | null): void; prepareClose(): Promise<void>; modelBusy: boolean;
  onSale(undo: boolean): void; onRepurchase(): void;
  markOwned(): void; markingOwned: boolean;
  player: PlaybackController; metadata:VideoMetadata|null; metadataError:string; partId:string; onPart(id:string,instant:boolean):void; onOptical(): void; waitingForDisc: React.RefObject<boolean>; suspendDisc?: boolean; hidden?: boolean;
}) {
  const [neteaseOpen, setNeteaseOpen] = useState(false);
  const [chapterBusy, setChapterBusy] = useState(false);
  const showArchive = useArchiveVisible();
  const [requestedTab, setTab] = useState('metadata');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);
  const editionContent = useEditionContent(item);
  const optical = useOpticalPresence(true, 3000).find(value => value.copyId === item.id);
  const isGame = item.edition.categoryId === 'game';
  const game = editionContent.content?.game;
  const gameTabs = isGame ? gameDetailTabs(game,showArchive) : null;
  const available = gameTabs ? gameTabs.some(entry=>entry.id === requestedTab) : requestedTab !== 'archive' || showArchive;
  const tab = available ? requestedTab : 'metadata';
  useLayoutEffect(() => {
    if (!available) setTab('metadata');
  }, [available]);
  const isVideo = item.edition.categoryId === 'video';
  const parts = metadata?.parts || [], part = parts.find(p => p.id === partId) || parts[0];
  const [tiltNode, setTiltNode] = useState<HTMLDivElement | null>(null);
  const [tiltSurface, setTiltSurface] = useState<HTMLDivElement | null>(null);
  const coverTilt = useCoverTilt(!item.modelAssetId && parts.length !== 2, tiltSurface, tiltNode);
  const attachArtwork = useCallback((node: HTMLDivElement | null) => {
    setTiltNode(node);
    artworkSlot(node);
  }, [artworkSlot]);
  const view = partView(metadata,part);
  const supplement = useMusicSupplement(item);
  const works = videoWorks(view);
  const titles = isVideo ? workTitles(view?.work, item.edition.title, item.edition.creator) : { title: item.edition.title, subtitle: item.edition.creator };
  const discState = useCollectionDiscPlayback(item, editionContent.content?.tracks, player,
    isVideo && !editionContent.busy, !hidden && !suspendDisc && !player.open && !localOpen && !confirmDelete);
  useLayoutEffect(() => {
    waitingForDisc.current = !!discState.waiting;
    return () => { waitingForDisc.current = false; };
  }, [waitingForDisc, discState.waiting]);
  const [chapterDisc, setChapterDisc] = useState<string | null>(null);
  const actionDisc = tab === 'tracks' && chapterDisc
    ? discState.discs.find(disc => disc.key === chapterDisc)
    : discState.preferred;
  useLayoutEffect(() => { discState.cancel(); }, [actionDisc?.key, discState.cancel]);
  const trackContent = <EditionContents section="tracks" physical={isVideo ? {
    preferredKey: discState.preferred?.key, show: setChapterDisc,
  } : undefined} state={editionContent} albums={supplement.value} links={supplement.links} bindings={supplement.bindings} item={item} player={player}/>;
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (!isGame && tab !== 'archive') content.current?.querySelector(':scope > :not([inert])')?.scrollTo(0, 0); }, [tab, part?.id, isGame]);
  const fields = [
    ...(isGame ? gameFields(game,item.edition.creator) : []),
    ['版本', item.edition.editionLabel],
    ['自定义标签', item.edition.tags?.join('、') ?? ''],
    ['载体', item.edition.media.map(medium => mediumLabel(medium, carriers)).join(' / ')],
    ['条码', item.edition.barcode], ['品番', item.edition.catalogNumber],
    ['收藏时间', isGame ? '' : new Date(item.addedAt).toLocaleDateString('zh-CN')],
  ].filter(([, value]) => value);
  const purchaseFields = [
    ['状态', statuses.find(status => status.id === item.copy.status)?.label],
    ['购入日期', item.copy.acquiredAt], ['购入价格', formatPrice(item.copy.amountMinor, item.copy.currency)],
    ['购入位置', item.copy.seller], ['购买链接', item.copy.purchaseUrl], [item.copy.sale ? '原存放位置' : '存放位置', item.copy.storageLocation], ['备注', item.copy.notes],
  ].filter(([, value]) => value);
  return <><Modal title="收藏详情" onClose={onClose} busy={modelBusy || chapterBusy} beforeClose={async () => { discState.cancel(); await prepareClose(); }} inspection shared hidden={hidden}>
    <div className="inspection-layout">
      <div className="object-stage" ref={setTiltSurface}>
        <div className={`inspection-artwork-slot${item.modelAssetId && !part ? ' has-model' : ''}`} data-portrait={(!!part || !item.modelAssetId) && portraitCover(item.edition)}
          data-tilt={coverTilt ? 'true' : undefined} ref={attachArtwork}/>
        <div className="object-floor"/>
        {parts.length === 2 && <button className="rotate-button" disabled={modelBusy || chapterBusy} onClick={event => onPart(parts.find(p => p.id !== part?.id)!.id,event.detail === 0)}><Icon name="rotate"/>翻面 · {parts.find(p => p.id !== part?.id)?.label}</button>}
      </div>
      <section className="object-info">
        {part && <p className="video-part-caption" role="status">{part.label} · {parts.indexOf(part) + 1} / {parts.length}</p>}
        <div className="object-title-line"><div className="object-title-width" data-video={isVideo || isGame || undefined}><h1 title={titles.title}>{titles.title}</h1></div>{optical && <OpticalTitleBadge playing={optical.playing} drive={optical.drive} onOpen={onOptical}/>}</div>
        <p className="object-creator">{titles.subtitle}</p>
        {isGame && <GameLauncher key={item.editionId} editionId={item.editionId}/>}
        {isVideo && <CollectionDiscAction state={discState} disc={actionDisc}/>}
        {gameTabs ? <GameNavigation tabs={gameTabs} current={tab} select={setTab}/> :
        <nav className="detail-tabs" aria-label="详情内容">
          <button className={tab === 'metadata' ? 'active' : ''} onClick={() => setTab('metadata')}>资料</button>
          <button className={tab === 'tracks' ? 'active' : ''} onClick={() => setTab('tracks')}>{isVideo ? '章节' : '曲目'}</button>
          {isVideo && <button className={tab === 'characters' ? 'active' : ''} onClick={() => setTab('characters')}>角色</button>}
          {isVideo && <button className={tab === 'gallery' ? 'active' : ''} onClick={() => setTab('gallery')}>图库</button>}
          {showArchive && <button className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}>实体</button>}
          <button className={tab === 'purchase' ? 'active' : ''} onClick={() => setTab('purchase')}>购入</button>
        </nav>}
        <div ref={content} className="inspection-tab-content pane-stack persistent-pages" data-tab={tab}>
          <div inert={tab !== 'metadata'}>{isGame && <GameDetails key={item.editionId+":"+item.editionRevision} content={editionContent.content}/>}{isVideo && <VideoIntroduction key={part?.id || 'merged'} works={works}/>}<dl className="metadata">{fields.map(([key, value]) =>
            <div key={key} onContextMenu={event => setContextActions(event, [
              copyAction(`复制${key}`, value),
              ...(!modelBusy && !chapterBusy ? [{label: '编辑版本', run: () => edit('edition')}] : []),
            ])}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>{item.edition.categoryId === 'video' && <VideoDetails value={view}/>}{isGame ? editionContent.error && <p className="form-error">{editionContent.error}</p> : <EditionContents section="metadata" state={editionContent} albums={supplement.value} links={supplement.links} bindings={supplement.bindings} item={item} player={player}/>}</div>
          {gameTabs && editionContent.content && <GameTabs tabs={gameTabs} key={item.editionId+":"+item.editionRevision} tab={tab} content={editionContent.content}/>}
          {!isGame && <div className="inspection-tracks-page" inert={tab !== 'tracks'}>{isVideo ? <CollectionVideoChapters key={`${item.editionId}:${item.editionRevision}:${works.length}:${part?.id || 'merged'}`} item={item} metadata={metadata} sourceKeys={part?.sourceKeys} enabled={tab === 'tracks'} physical={trackContent} hasPhysical={discState.discs.length > 0 || item.edition.media.length > 1 || !!editionContent.content?.tracks.length} onSaved={onSaved} onBusy={setChapterBusy} player={player}/> : trackContent}</div>}
          {isVideo && <div inert={tab !== 'characters'}><CollectionVideoCharacters key={`${item.editionId}:${item.editionRevision}:${works.length}:${part?.id || 'merged'}`} item={item} metadata={metadata} sourceKeys={part?.sourceKeys} onSaved={onSaved} onBusy={setChapterBusy}/></div>}
          {isVideo && <div inert={tab !== 'gallery'}><CollectionVideoGallery key={`${item.editionId}:${item.editionRevision}:${works.length}:${part?.id || 'merged'}`} item={item} metadata={metadata} sourceKeys={part?.sourceKeys} enabled={tab === 'gallery'} onSaved={onSaved} onBusy={setChapterBusy}/></div>}
          {showArchive && <div inert={tab !== 'archive'}><CollectionArchive key={item.id+':'+item.editionRevision} item={item} enabled={tab === 'archive'} onSaved={onSaved}/></div>}
          <div inert={tab !== 'purchase'}><dl className="metadata">{purchaseFields.map(([key, value]) =>
            <div key={key} onContextMenu={event => setContextActions(event, [
              copyAction(`复制${key}`, value || ''),
              ...(!modelBusy && !chapterBusy ? [{label: '编辑购入', run: () => edit('purchase')}] : []),
            ])}><dt>{key}</dt><dd>{value}{key === '购入价格' && <ConvertedPrice amount={item.copy.amountMinor} currency={item.copy.currency} acquiredAt={item.copy.acquiredAt}/>}</dd></div>)}</dl>
            <SaleDetails copy={item.copy} disabled={modelBusy || chapterBusy} onSale={onSale} onRepurchase={onRepurchase}/>
          </div>
        </div>
        {player.error && <p className="form-error" role="alert">{player.error}</p>}
        {metadataError && <p className="form-error" role="alert">{metadataError}</p>}
        {supplement.error && <p className="form-error" role="alert">{supplement.error}</p>}
        <div className="object-actions">
          {item.copy.status === 'transit' && <button type="button" className="text-button" disabled={modelBusy || chapterBusy || markingOwned} onClick={markOwned}>标记为已购入</button>}
          <button type="button" className="text-button delete-collection" onClick={() => setConfirmDelete(true)} disabled={modelBusy || chapterBusy}>删除收藏</button>
          <button type="button" onClick={() => edit(tab === 'purchase' ? 'purchase' : 'edition')} disabled={modelBusy || chapterBusy}>{tab === 'purchase' ? '编辑购入' : '编辑版本'}</button>
        </div>
        <div className="detail-sources"><CollectionSource source={item.source}/>{item.edition.categoryId === 'music' && <button className="text-button" onClick={() => setNeteaseOpen(true)}>网易云资料</button>}{isGame ? <span className="game-source">{[game?.igdbGame && 'IGDB #'+game.igdbGame, game?.madbPackage && 'MADB '+game.madbPackage, game?.nextmoeWork && 'NextMoe #'+game.nextmoeWork, game?.vndbWork && 'VNDB '+game.vndbWork,game?.vndbRelease].filter(Boolean).join(' · ')}</span> : <button className="text-button" onClick={() => setLocalOpen(true)}>本地文件</button>}<span className="detail-status">{statuses.find(status => status.id === item.copy.status)?.label}</span></div>
      </section>
    </div>
  </Modal>
    {confirmDelete && <DeleteCollection item={item} onClose={() => setConfirmDelete(false)} onDeleted={onDeleted}/>}
    {neteaseOpen && <NeteasePanel rows={editionContent.content?.tracks || []} item={item} onClose={() => setNeteaseOpen(false)} onSaved={onSaved}/>} {localOpen && <LocalItemPanel player={player} item={item} onClose={() => setLocalOpen(false)}/>}</>;
}
