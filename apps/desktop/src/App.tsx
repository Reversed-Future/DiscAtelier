import { LoadingIndicator } from './ui/LoadingIndicator';
import { NoticeStack, useToast } from './ui/Toast';
import { ContextMenu } from './ui/ContextMenu';
import { DeleteCollection } from './collection/DeleteCollection';
import { DesktopShell } from './shell/DesktopShell';
import { useVideoMetadata } from './video/useVideoMetadata';
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from './invoke';
import type { LibraryCopy, LibraryQuery, LibrarySnapshot } from './library/types';
import { library, desktopAvailable, errorMessage } from './library/gateway';
import { Icon } from './ui/Icon';
import { WindowChrome } from './ui/WindowChrome';
import { StartupUpdateNotice } from './settings/StartupUpdateNotice';
import { OpticalJumpPrompt } from './optical/OpticalJumpPrompt';
import { CollectionMenu, type ToolsPage } from './ui/CollectionMenu';
import { settleContent } from './ui/motion';
import { shelfDefaults, shelfKey, saveShelfDefaults, replaceShelfTag } from './collection/shelfPreferences';
import { Browse } from './collection/Browse';
import { Inspection } from './collection/Inspection';
import { AddCopy } from './forms/AddCopy';
import { EditEdition } from './forms/EditEdition';
import { resetPurchaseRates } from './exchange/usePurchaseRates';
import { RestoreLibrary } from './forms/RestoreLibrary';
import { useZoom } from './ui/useZoom';
import { useScrollbars } from './ui/useScrollbars';
import { Settings } from './settings/Settings';
import { useCollectionArtwork } from './collection/useCollectionArtwork';
import { SaleDialog } from './collection/sales/SaleDialog';
import { useIncludeSold } from './collection/sales/visibility';
import { prefetchVideoMetadata } from './video/useVideoMetadata';
import { OpticalPanel } from './optical/OpticalPanel';
import { CollectionList } from './collection/CollectionList';
import { ArtistFilterChip } from './collection/ArtistFilterChip';
import { SwitchPane } from './ui/SwitchPane';
import { AnimatePresence } from 'motion/react';
import { useInsertedDiscs, useOpticalPresence } from './optical/useOpticalPresence';
import { AutomaticCd } from './optical/AutomaticCd';
import { excludedTitleMatches } from './optical/cdAssociation';
import type { OpticalPresence } from './optical/gateway';
import { PlaybackSwitchDialog } from './playback/PlaybackSwitchDialog';
import { PlaybackStatus } from './playback/PlaybackStatus';
import { usePlayback } from './playback/usePlayback';
import { useSpacePause } from './playback/useSpacePause';
import { AssistantDock } from './assistant/AssistantDock';
import { useFadePresence } from './ui/useFadePresence';
import { CdDiscSwitch, type CdDiscOrigin } from './playback/CdDiscSwitch';
import { AudioPlayer } from './playback/AudioPlayer';
import { MusicPlayer } from './playback/MusicPlayer';
import { MusicMediaSource } from './playback/MusicMediaSource';
import { PlayerLayer } from './playback/PlayerLayer';
import { PlayerView } from './playback/PlayerView';
import { MusicDock } from './playback/MusicDock';

export function App() {
  const { notice, notify } = useToast(3000);
  const player = usePlayback(notify);
  useSpacePause(player);
  const [cdSwitch, setCdSwitch] = useState<CdDiscOrigin | null>(null);
  const opticalPresence = useOpticalPresence(true, 3000);
  const insertedDiscs = useInsertedDiscs();
  useZoom();
  useScrollbars();
  const snapshots = useRef(new Map<string, LibrarySnapshot>());
  const prefetched = useRef(new Set<string>());
  const [query, setQuery] = useState<LibraryQuery>(() => ({ ...shelfDefaults(), query: '' }));
  const [loaded, setLoaded] = useState<{ filter: LibraryQuery; snapshot: LibrarySnapshot } | null>(null);
  const snapshot = loaded?.snapshot ?? null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const marking = useRef(new Set<string>());
  const [markingId, setMarkingId] = useState('');
  const latestQuery = useRef(query);
  latestQuery.current = query;
  const [toolsPage, setToolsPage] = useState<ToolsPage>('menu');
  const [organize, setOrganize] = useState(false);
  const includeSold = useIncludeSold();
  const [sale, setSale] = useState<{ item: LibraryCopy; undo: boolean } | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [inspected, setInspected] = useState<LibraryCopy | null>(null);
  const [add, setAdd] = useState<{ existing?: LibraryCopy } | null>(null);
  const [deletingCopy, setDeletingCopy] = useState<LibraryCopy | null>(null);
  const [editing, setEditing] = useState<{ item: LibraryCopy; page: 'edition' | 'purchase' } | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const waitingForDisc = useRef(false);
  const [opticalOpen, setOpticalOpen] = useState(false);
  const [opticalPrompt, setOpticalPrompt] = useState<OpticalPresence | null>(null);
  const knownOptical = useRef(new Set<string>());
  const [settingsPage, setSettingsPage] = useState<'home' | 'discogs' | 'about' | 'audio' | null>(null);
  const [restoring, setRestoring] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const scene = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const expiryNotice = useRef('');
  useEffect(() => {
    const openAudio = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== 'audio') return;
      player.hide();
      setSettingsPage('audio');
    };
    window.addEventListener('discatelier:open-settings', openAudio);
    return () => window.removeEventListener('discatelier:open-settings', openAudio);
  }, [player]);
  useEffect(() => {
    if (!desktopAvailable()) return;
    let live = true;
    async function checkExpiry() {
      try {
        const settings = await invoke<{
          bangumiConfigured: boolean; bangumiExpiresAt: string | null;
          bangumiExpired: boolean; bangumiDaysRemaining: number | null;
        }>('video_settings_get');
        if (!live || !settings.bangumiConfigured || !settings.bangumiExpiresAt) return;
        const key = `${settings.bangumiExpired ? 'expired' : 'soon'}:${settings.bangumiExpiresAt}`;
        if (expiryNotice.current === key) return;
        if (settings.bangumiExpired) {
          expiryNotice.current = key;
          notify('Bangumi 令牌已过期，请在设置 → 影像资料中更新');
        } else if (settings.bangumiDaysRemaining !== null && settings.bangumiDaysRemaining <= 7) {
          expiryNotice.current = key;
          notify(`Bangumi 令牌将在 ${settings.bangumiDaysRemaining} 天后过期`);
        }
      } catch { /* 凭据不可用时保持静默，设置页会显示错误。 */ }
    }
    void checkExpiry();
    const timer = setInterval(() => void checkExpiry(), 30 * 60 * 1000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  function invalidateShelf() {
    snapshots.current = new Map();
    prefetched.current.clear();
  }
  useEffect(invalidateShelf, [includeSold]);
  const refresh = useCallback(async (filter: LibraryQuery, reopen = false) => {
    const version = ++generation.current;
    if (!desktopAvailable()) { setError('请在 DiscAtelier 桌面窗口中打开收藏库。'); setLoading(false); return; }
    setLoading(true);
    try {
      if (reopen) await invoke('library_retry_open');
      const result = await library.list({ ...filter, status: filter.status ?? (includeSold ? null : 'current') });
      if (version !== generation.current) return;
      snapshots.current.set(shelfKey(filter), result);
      setLoaded({ filter, snapshot: result }); setError('');
      setInspected(previous => previous ? result.copies.find(item => item.id === previous.id) || null : null);
    } catch (cause) { if (version === generation.current) setError(errorMessage(cause)); }
    finally { if (version === generation.current) setLoading(false); }
  }, [includeSold]);
  useEffect(() => { void refresh(query); }, [query, refresh]);
  useEffect(() => {
    if (!snapshot) return;
    snapshot.categories.forEach(({ id: categoryId }) => {
      if (categoryId === query.categoryId) return;
      const filter: LibraryQuery = { categoryId, status: query.status, query: '', tags: query.tags, tagMatchMode: query.tagMatchMode };
      const key = shelfKey(filter);
      if (snapshots.current.has(key) || prefetched.current.has(key)) return;
      const cache = snapshots.current;
      prefetched.current.add(key);
      void library.list({ ...filter, status: filter.status ?? (includeSold ? null : 'current') }).then(value => {
        if (snapshots.current !== cache) return;
        cache.set(key, value);
        if (filter.categoryId === 'video') value.copies.slice(0, 8).forEach(copy => prefetchVideoMetadata(copy.editionId, copy.editionRevision));
      }).catch(() => prefetched.current.delete(key));
    });
  }, [includeSold, snapshot?.ownedCount, query.categoryId, query.status, query.tags, query.tagMatchMode]);
  useEffect(() => { if (player.error) notify(player.error); }, [player.error]);
  useEffect(() => { if (player.open) setOpticalOpen(false); }, [player.open]);
  useEffect(() => { if (player.open || player.musicQueue.open) setAssistantOpen(false); }, [player.open, player.musicQueue.open]);
  const displayedFilter = loaded?.filter ?? query;
  const displayedCategory = displayedFilter.categoryId;
  useEffect(() => {
    if (organize) scene.current?.scrollTo(0, 0);
    else settleContent(scene.current);
  }, [organize, displayedCategory]);
  function switchCategory(categoryId: string) {
    const next = { ...query, categoryId, query: '', artist: categoryId === 'music' ? query.artist : undefined };
    const cached = snapshots.current.get(shelfKey(next));
    if (cached) { setLoaded({ filter: next, snapshot: cached }); setSelectedId(''); }
    setQuery(next);
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === '/' && !document.querySelector('.player-view, dialog[open]') && !['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName)) {
        event.preventDefault(); search.current?.focus();
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const openAdd = () => setAdd({});
  const items = snapshot?.copies || [];
  const filtered = !!(query.query || query.status || query.tags?.length || query.artist);
  const modelActive = !assistantOpen && !add && !restoring && !settingsPage && !opticalOpen && !player.open;
  const current = inspected || items.find(item => item.id === selectedId) || items[0];
  const assistantCopyId = settingsPage || restoring || opticalOpen || add ? null
    : editing?.item.id ?? inspected?.id ?? null;
  const currentVideo = useVideoMetadata(current?.editionId || '',current?.editionRevision || 0,current?.edition.categoryId === 'video');
  const [partId,setPartId] = useState(''), [instantFlip,setInstantFlip] = useState(false);
  useEffect(() => {setPartId('');},[inspected?.id]);
  useEffect(() => {
    const present = new Set(opticalPresence.map(value => value.mediaToken));
    for (const value of opticalPresence) {
      if (knownOptical.current.has(value.mediaToken)) continue;
      knownOptical.current.add(value.mediaToken);
      if (!opticalOpen && !player.open && !cdSwitch && !waitingForDisc.current && inspected?.id !== value.copyId && selectedId !== value.copyId) setOpticalPrompt(value);
    }
    for (const token of [...knownOptical.current]) if (!present.has(token)) knownOptical.current.delete(token);
  }, [opticalPresence, opticalOpen, player.open, cdSwitch, inspected?.id, selectedId]);
  async function markOwned(item: LibraryCopy) {
    if (item.copy.status !== 'transit' || marking.current.has(item.id)) return;
    marking.current.add(item.id);
    setMarkingId(item.id);
    try {
      await library.update({ requestId: crypto.randomUUID(), id: item.id, expectedRevision: item.revision,
        copy: { ...item.copy, status: 'owned' } });
      snapshots.current.clear();
      await refresh(latestQuery.current);
      notify('已标记为已购入');
    } catch (cause) { notify(errorMessage(cause)); }
    finally { marking.current.delete(item.id); setMarkingId(id => id === item.id ? '' : id); }
  }
  async function jumpToOptical(value: OpticalPresence) {
    let copy = items.find(item => item.id === value.copyId);
    if (!copy) {
      const pages = await Promise.all([
        library.list({ categoryId: 'music', status: null, query: '' }),
        library.list({ categoryId: 'video', status: null, query: '' }),
      ]);
      copy = pages.flatMap(page => page.copies).find(item => item.id === value.copyId);
    }
    if (!copy || copy.copy.sale) { setOpticalPrompt(null); notify('没有找到这张光盘对应的收藏'); return; }
    setOpticalPrompt(null);
    setInspected(null);
    setSelectedId(copy.id);
    setOrganize(false);
    const next = { categoryId: copy.edition.categoryId, status: null, query: '' };
    const cached = snapshots.current.get(shelfKey(next));
    if (cached) setLoaded({ filter: next, snapshot: cached });
    setQuery(next);
  }
  // Overlay dialogs can suspend the shelf, but the visible detail owns its cover until it closes.
  const artworkActive = modelActive || !!inspected;
  const artwork = useCollectionArtwork(current, artworkActive, !!inspected, currentVideo.value, partId, instantFlip, player.open);
  const activePlaylist = player.snapshot?.source.playlist || '';
  const opticalVideoActive = activePlaylist === 'bd-menu' || activePlaylist === 'dvd-menu' || activePlaylist.endsWith('.mpls');
  const opticalPresent = insertedDiscs.length > 0 || opticalPresence.length > 0;
  const driveShortcut = useFadePresence<HTMLButtonElement>(opticalPresent && !opticalOpen && !player.open);
  const emptyFiltered = !!(displayedFilter.query || displayedFilter.status || displayedFilter.tags?.length || displayedFilter.artist);
  const emptyCollection = <div className="empty-state"><span className="disc-mark"/>
    <p>{emptyFiltered ? '没有匹配的收藏' : displayedCategory === 'music' ? '还没有音乐收藏' : displayedCategory === 'game' ? '还没有游戏收藏' : '还没有影像收藏'}</p>
    <button onClick={() => emptyFiltered ? setQuery({ categoryId: query.categoryId, query: '', status: null }) : openAdd()}>{emptyFiltered ? '清除筛选' : '添加收藏'}</button>
  </div>;
  return <div className="workspace" data-list={organize}>
    <WindowChrome playerOpen={player.open}/>
    <DesktopShell player={player} onSettings={() => setSettingsPage('home')}/>
    <ContextMenu onNotice={notify} actions={target => {
      const id = target.closest<HTMLElement>('[data-collection-id]')?.dataset.collectionId;
      const item = id ? items.find(value => value.id === id) : null;
      if (item) return [
        { label: '查看收藏', run: () => setInspected(item) },
        ...(item.copy.status === 'transit' ? [{ label: '标记为已购入', run: () => markOwned(item) }] : []),
        ...(item.copy.status === 'owned' ? [{ label: '标记为已出', run: () => setSale({ item, undo: false }) }] : []),
        ...(item.copy.sale ? [
          { label: '编辑出手记录', run: () => setSale({ item, undo: false }) },
          { label: '撤销已出', run: () => setSale({ item, undo: true }) },
          { label: '重新购入', run: () => setAdd({ existing: item }) },
        ] : []),
        { label: '编辑版本', run: () => setEditing({ item, page: 'edition' }) },
        { label: '复制名称', run: () => navigator.clipboard.writeText(`${item.edition.title} ${item.edition.creator}`.trim()) },
        ...(item.coverAssetId ? [{ label: '下载封面', run: async () => {
          const saved = await invoke<boolean>('library_export_cover', { assetId: item.coverAssetId, title: item.edition.title });
          if (saved) notify('封面已保存');
        } }] : []),
        { label: '删除收藏', separator: true, run: () => setDeletingCopy(item) },
      ];
      return [];
    }}/>
    {sale && <SaleDialog title={sale.item.edition.title} copy={sale.item.copy} undo={sale.undo}
      onClose={() => setSale(null)} onSave={async copy => {
        const { id, revision } = sale.item;
        await library.update({ requestId: crypto.randomUUID(), id, expectedRevision: revision, copy });
        invalidateShelf();
        const filter = latestQuery.current;
        const remains = filter.status ? filter.status === copy.status : includeSold || !copy.sale;
        if (!remains && (id === selectedId || id === current?.id)) {
          const index = items.findIndex(item => item.id === id);
          setSelectedId(items[index + 1]?.id ?? items[index - 1]?.id ?? '');
        }
        await refresh(filter);
        notify(sale.undo ? '已恢复为已购入' : sale.item.copy.sale ? '出手记录已保存' : '已标记为已出');
      }}/>}
    {deletingCopy && <DeleteCollection item={deletingCopy} onClose={() => setDeletingCopy(null)} onDeleted={async () => {
      snapshots.current.clear(); setInspected(null); setSelectedId(''); await refresh(query); notify('已移至最近删除');
    }}/>}
    <StartupUpdateNotice hidden={player.open || !!settingsPage} onReview={() => setSettingsPage('about')}/>
    <header className="topbar" inert={player.open} data-window-drag="true">
      <div className="wordmark loading-anchor"><span className="disc-mark"/>DiscAtelier<span className="wordmark-dot">.</span><LoadingIndicator active={loading} label="正在读取收藏"/></div>
      <nav className="categories" aria-label="收藏分区">{snapshot?.categories.map(category =>
        <button key={category.id} className={query.categoryId === category.id ? 'active' : ''} onClick={() => switchCategory(category.id)}>{category.label}</button>
      )}</nav>
      <div className="top-actions">
        <ArtistFilterChip artist={query.artist} onChoose={() => setToolsPage('artistShortcut')} onClear={() => {
          setQuery({ ...query, artist: undefined }); search.current?.focus();
        }}/>
        <div className="search-control">
          <button ref={searchTrigger} className="icon-button" aria-label="搜索收藏" data-tooltip="搜索" onClick={() => search.current?.focus()}><Icon name="search"/></button>
          <input ref={search} type="search" aria-label="搜索关键词" placeholder="搜索" value={query.query}
            onChange={event => setQuery({ ...query, query: event.target.value })}
            onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setQuery({ ...query, query: '' }); search.current?.focus(); } }}/>
        </div>
        <button className="icon-button" aria-label="添加收藏" data-tooltip="添加" disabled={!snapshot} onClick={openAdd}><Icon name="plus"/></button>
        <button className={`icon-button${filtered || organize ? ' filtered' : ''}`} id="tools-toggle" onClick={() => setToolsPage('menu')} popoverTarget="tools-popover" aria-label="更多" data-tooltip="更多"><Icon name="more"/></button>
      </div>
    </header>
    <CollectionMenu page={toolsPage} onPage={setToolsPage} query={query} onQuery={setQuery} snapshot={snapshot} organize={organize}
      onOrganize={() => setOrganize(value => !value)}
      onOptical={() => setOpticalOpen(true)} onSettings={() => setSettingsPage('home')}/>
    <main id="scene" ref={scene} aria-label="收藏展示" aria-busy={loading} inert={player.open}>
      {error ? <div className="empty-state"><span className="disc-mark"/><p role="alert">{error}</p>{desktopAvailable() && <button disabled={loading} onClick={() => void refresh(query, true)}>重试</button>}</div> :
        !snapshot ? <div className="empty-state"><span className="disc-mark"/><p>正在打开收藏库</p></div> :
        organize ? <div className="collection-list-pages"><AnimatePresence initial={false}>
          <SwitchPane key={displayedCategory + (items.length ? '-list' : '-empty')} className="collection-list-page">{items.length
            ? <CollectionList items={items} inspect={setInspected} move={async (id, beforeId) => { await library.move(id, beforeId); await refresh(latestQuery.current); }}/>
            : emptyCollection}</SwitchPane>
        </AnimatePresence></div> : items.length
          ? <Browse items={items} selectedId={selectedId} select={setSelectedId} inspect={setInspected} modelActive={artworkActive}
              takenId={inspected?.id} artworkSlot={artwork.shelfRef} onOptical={() => setOpticalOpen(true)}/>
          : emptyCollection}
    </main>
    {artwork.portal}
    {opticalOpen && !player.open && <OpticalPanel onPurchased={titles => {
      snapshots.current.clear();
      void refresh(latestQuery.current);
      notify(titles.map(title => `《${title}》`).join('、') + '已标记为已购入');
    }} player={player} onClose={() => setOpticalOpen(false)}/>}
    {player.open && <PlayerLayer onDismiss={player.hide}>
      {player.snapshot?.source.playlist.startsWith('netease-song:') || player.snapshot?.source.mediaToken === 'local-audio' ? <MusicPlayer player={player}/> : player.snapshot?.source.playlist.startsWith('cd-track:') ? <AudioPlayer player={player} onSwitchDisc={setCdSwitch}/> : <PlayerView player={player}/>}
    </PlayerLayer>}
    {!player.open && player.snapshot?.source.playlist.startsWith('cd-track:') && <AudioPlayer player={player}/>}
    {driveShortcut.mounted && <button className="video-disc-return" ref={driveShortcut.ref}
      data-shown={driveShortcut.shown} inert={driveShortcut.inert} aria-hidden={driveShortcut.inert}
      onClick={() => { if (player.active && opticalVideoActive) player.show(); else setOpticalOpen(true); }}
      aria-label={player.active && opticalVideoActive ? '返回播放界面' : '打开光驱'}
      title={player.active && opticalVideoActive ? `返回播放 · ${player.snapshot?.title || '视频光盘'}` : '光驱'}>
      <Icon name={player.snapshot?.paused && opticalVideoActive ? 'play' : 'disc'}/>
      <span className="video-disc-return-dot" data-playing={player.active && opticalVideoActive && !player.snapshot?.paused}/>
    </button>}
    {inspected && <Inspection onSale={undo => setSale({ item: inspected, undo })} onRepurchase={() => setAdd({ existing: inspected })}
      waitingForDisc={waitingForDisc} suspendDisc={!!editing || opticalOpen || !!settingsPage || !!opticalPrompt} markOwned={() => void markOwned(inspected)} markingOwned={markingId === inspected.id} metadata={currentVideo.value} metadataError={currentVideo.error} partId={partId} onPart={(id,instant) => {setPartId(id);setInstantFlip(instant);}} onOptical={() => setOpticalOpen(true)} key={inspected.id} player={player} item={inspected} carriers={snapshot?.carriers || []} artworkSlot={artwork.inspectionRef} prepareClose={artwork.prepareClose} modelBusy={artwork.busy} onClose={() => setInspected(null)} onSaved={async () => { const filter = { ...query, query: '' }; setQuery(filter); await refresh(filter); notify('已保存'); }}
      onDeleted={async () => { snapshots.current.clear(); setInspected(null); setSelectedId(''); const filter = { ...query, status: null, query: '' }; setQuery(filter); await refresh(filter); notify('已移至最近删除'); }}
      edit={page => setEditing({ item: inspected, page })}/>}
    {editing && snapshot && <EditEdition key={'edit-' + editing.item.id} item={editing.item} initialPage={editing.page} categories={snapshot.categories} carriers={snapshot.carriers}
      onClose={() => setEditing(null)}
      onSaved={categoryId => { invalidateShelf(); setSelectedId(editing.item.id); setQuery({ ...query, categoryId, artist: categoryId === 'music' ? query.artist : undefined }); notify('更改已保存'); }}/>}
    {add && snapshot && <AddCopy categoryId={query.categoryId} categories={snapshot.categories} carriers={snapshot.carriers} existing={add.existing} onClose={() => setAdd(null)}
      onSaved={async (id, categoryId) => {
        invalidateShelf();
        setSelectedId(id);
        if (add.existing?.copy.sale) {
          setInspected(null);
          setQuery({ categoryId, status: 'owned', query: '' });
        } else setQuery({ ...query, categoryId, artist: categoryId === 'music' ? query.artist : undefined });
        notify('已加入收藏');
      }}/>}
    {restoring && <RestoreLibrary onClose={() => setRestoring(false)} onRestored={() => {
      resetPurchaseRates(); snapshots.current.clear(); window.dispatchEvent(new Event('local-files-changed'));
      setInspected(null); setSelectedId(''); setQuery({ categoryId: 'music', status: null, query: '' }); notify('收藏已恢复');
    }}/>}
    {settingsPage && <Settings initialPage={settingsPage} libraryAvailable={!!snapshot}
      onTagMatchModeChange={tagMatchMode => setQuery(current =>
        (current.tags?.length ?? 0) >= 2 && current.tagMatchMode !== tagMatchMode ? { ...current, tagMatchMode } : current)}
      onTagChanged={(old, next) => {
        snapshots.current = new Map();
        prefetched.current.clear();
        setQuery(current => ({ ...current, tags: replaceShelfTag(current.tags ?? [], old, next) }));
        const defaults = shelfDefaults();
        if (old && defaults.tags.includes(old)) saveShelfDefaults({ ...defaults, tags: replaceShelfTag(defaults.tags, old, next) });
      }}
      onRecovered={() => { snapshots.current.clear(); void refresh(query); }}
      onClose={() => setSettingsPage(null)}
      onRestore={() => { setSettingsPage(null); setRestoring(true); }}/>}
    <NoticeStack notice={notice}>
      <PlaybackStatus player={player} visible={!opticalOpen && !settingsPage && !editing}/>
      <OpticalJumpPrompt value={opticalPrompt} onDismiss={() => setOpticalPrompt(null)} onConfirm={value => void jumpToOptical(value)}/>
    </NoticeStack>
    <MusicDock player={player}/>
    {(player.snapshot?.source.playlist.startsWith('netease-song:') || player.snapshot?.source.mediaToken === 'local-audio') && <MusicMediaSource player={player}/>}
    {cdSwitch && <CdDiscSwitch origin={cdSwitch} player={player} onClose={() => setCdSwitch(null)}/>}
    {insertedDiscs.map(({ drive, binding }) => {
      const medium = drive.medium;
      if (medium?.kind !== 'audioCd' || !medium.playlists.length || binding?.discKey || excludedTitleMatches.has(medium.token)) return null;
      const playing = player.open && player.snapshot?.source.mediaToken === medium.token;
      return <AutomaticCd key={JSON.stringify([drive.mountPoint, medium.token, binding?.copyId])}
        mount={drive.mountPoint} medium={medium} linkedId={binding?.copyId}
        playing={playing} interactive={!cdSwitch && (playing || opticalOpen)}/>;
    })}
    <PlaybackSwitchDialog confirmation={player.confirmation}/>
    <AssistantDock open={assistantOpen} hidden={player.open || player.confirmation.title !== null}
      copyId={assistantCopyId}
      onOpen={value => { if (value) player.musicQueue.setOpen(false); setAssistantOpen(value); }}
      onChanged={() => { snapshots.current.clear(); void refresh(latestQuery.current); }}/>
  </div>;
}
