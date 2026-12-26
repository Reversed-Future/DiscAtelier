import { GameFields } from '../game/GameFields';
import { emptyGame } from '../game/catalog';
import { alignDiscFaces } from './alignDiscFaces';
import { DraftAccessories } from '../collection/archive/DraftAccessories';
import { useArchiveVisible } from '../collection/archive/visibility';
import type { Entry } from '../collection/archive/records';
import { leave } from '../ui/motion';
import { LoadingButton } from '../ui/LoadingIndicator';
import { EditionIdentity } from './EditionIdentity';
import { EditionDetails, EditionTabs } from './EditionPanels';
import { editionIssue, useEditionNavigation, type EditorPage } from './editionNavigation';
import { MobileReceive } from '../mobile/MobileReceive';
import { DiscogsReplacement, type DiscogsDraft } from './DiscogsReplacement';
import { SourceBinding } from './SourceBinding';
import { video, emptyVideo } from '../video/gateway';
import { emptyEditionContent } from './useContentDraft';
import { VideoFields } from '../video/VideoFields';
import { useRef, useState } from 'react';
import { useDraftChanges } from '../ui/useEditorGuard';
import type { CoverChange, Descriptor, DiscFace, EditionDraft, LibraryCopy } from '../library/types';
import { emptyCopy } from '../library/types';
import { library, errorMessage } from '../library/gateway';
import { validatePurchase } from './purchase/validatePurchase';
import { Modal } from '../ui/Modal';
import { PurchaseFields } from './PurchaseFields';
import { BundlePicker, applyBundlePurchase } from './BundlePicker';
import { EditionFields } from './EditionFields';
import { CoverField } from './CoverField';
import { useModelDraft } from '../models/useModelDraft';
import { ModelField } from '../models/ModelField';
import { musicbrainz } from '../metadata/musicbrainz';
import { discogs, type ImportPreview, type ReleaseSource } from '../metadata/gateway';
import { netease, type MusicSupplement } from '../integrations/gateway';
import { albumRows } from '../integrations/albumTracks';
import { NeteaseBrowser } from '../integrations/NeteaseBrowser';

export function AddCopy({ categoryId, categories, carriers, existing: suppliedExisting, onClose, onSaved }: {
  categoryId: string; categories: Descriptor[]; carriers: Descriptor[]; existing?: LibraryCopy;
  onClose(): void; onSaved(id: string, categoryId: string): Promise<void>;
}) {
  const [imported, setImported] = useState<ImportPreview | null>(null);
  const [detached, setDetached] = useState(false);
  const [duplicate, setDuplicate] = useState<DiscogsDraft | null>(null);
  const [scanning, setScanning] = useState(false);
  const [sourceOpen, setSourceOpen] = useState<ReleaseSource | null>(null);
  const existing = duplicate?.preview.existing || suppliedExisting;
  const navigation = useEditionNavigation(existing ? 'purchase' : 'edition');
  const tab = navigation.page;
  const [edition, setEdition] = useState<EditionDraft>(suppliedExisting?.edition || {
    categoryId,
    title: '',
    creator: '',
    editionLabel: '',
    barcode: '',
    catalogNumber: '',
    media: [{ carrierId: categoryId === 'music' ? 'cd' : categoryId === 'game' ? 'dvd' : 'bd', label: '' }],
  });
  const [faces, setFaces] = useState<(DiscFace | null)[]>(() => edition.media.map(() => null));
  const [accessories, setAccessories] = useState<Entry[]>([]);
  const showAccessories = useArchiveVisible() || accessories.length > 0 || tab === 'accessories';
  function changeEdition(next: EditionDraft, removedIndex?: number) {
    if (next.media !== edition.media) setFaces(previous => alignDiscFaces(previous, next.media, removedIndex));
    setEdition(next);
  }
  const [discContent, setDiscContent] = useState(emptyEditionContent);
  const [videoDraft, setVideoDraft] = useState(emptyVideo);
  const [copy, setCopy] = useState(emptyCopy);
  const [music, setMusic] = useState<MusicSupplement | null>(null);
  const [musicOpen, setMusicOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [bundle, setBundle] = useState<LibraryCopy[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [model, setModel] = useModelDraft();
  const [modelActionsHost, setModelActionsHost] = useState<HTMLDivElement | null>(null);
  const [cover, setCover] = useState<CoverChange>({ action: 'keep' });
  const [coverWarning, setCoverWarning] = useState('');
  const [retryingCover, setRetryingCover] = useState(false);
  const attempt = useRef({ payload: '', requestId: crypto.randomUUID() });
  const seededTracks = useRef(discContent.tracks);
  const automaticCover = useRef<string | null>(null);
  const locked = busy || reading || retryingCover;
  const hasChanges = useDraftChanges({
    edition: { ...edition, tags: edition.tags ?? [] }, faces, accessories, discContent, videoDraft,
    copy, amount, bundle, model, music, imported, duplicate, detached,
    cover: cover.action === 'replace' ? cover.dataUrl : null,
  });
  const displayEdition = existing?.edition || edition;
  const isGame = edition.categoryId === 'game';
  const isVideo = edition.categoryId === 'video';
  function navigate(next: EditorPage) {
    setError('');
    const issue = next === 'purchase' && !existing && editionIssue(edition, carriers, videoDraft);
    if (issue) navigation.report(issue); else navigation.navigate(next);
  }
  function applyImport({preview, content}: DiscogsDraft) {
    setDuplicate(null);
    setDetached(!!preview.existing);
    setImported(preview);
    changeEdition({ ...preview.edition, tags: edition.tags });
    setDiscContent(content);
    if (preview.cover) setCover({action: 'replace', dataUrl: preview.cover});
    else if (cover.action === 'replace' && cover.dataUrl === imported?.cover) setCover({ action: 'keep' });
    setCoverWarning(preview.coverError || '');
    navigate('edition');
  }
  async function useDuplicateDetails(draft: DiscogsDraft) {
    const {preview} = draft;
    const asset = preview.existing?.coverAssetId;
    setReading(true);
    try {
      const image = preview.cover || (asset ? await library.cover(asset) : null);
      applyImport({ ...draft, preview: { ...preview, cover: image } });
    } catch (cause) {
      applyImport({ ...draft, preview: { ...preview, coverError: errorMessage(cause) } });
    } finally { setReading(false); }
  }
  async function retryCover() {
    if (!imported || retryingCover) return;
    setRetryingCover(true); setCoverWarning(''); setError('');
    try {
      const dataUrl = imported.source.providerId === 'musicbrainz'
        ? await musicbrainz.retryCover(imported.source.externalId)
        : await discogs.retryCover(Number(imported.source.externalId));
      if (dataUrl) setCover({ action: 'replace', dataUrl });
      else setCoverWarning('这个发行没有可用封面，可手动选择本地图片。');
    } catch (cause) { setCoverWarning(errorMessage(cause)); }
    finally { setRetryingCover(false); }
  }
  async function selectMusic(album: MusicSupplement) {
    setError('');
    setMusic(album); setMusicOpen(false);
    if (!imported) {
      if (!discContent.tracks.length || discContent.tracks === seededTracks.current) {
        const tracks = albumRows({album, legacyPositions: true});
        seededTracks.current = tracks;
        setDiscContent(current => ({ ...current, tracks }));
      }
      setEdition(current => ({ ...current, title: album.title, creator: album.artists.join(' / ') }));
      if (cover.action === 'keep' || (cover.action === 'replace' && cover.dataUrl === automaticCover.current)) {
        setReading(true);
        try {
          const dataUrl = await netease.albumCover(album.albumId);
          automaticCover.current = dataUrl;
          setCover({ action: 'replace', dataUrl });
        } catch (cause) { setError(`资料已读取，封面未获取：${errorMessage(cause)}`); } finally { setReading(false); }
      }
    }
  }
  const identity = <EditionFields value={edition} onChange={changeEdition} categories={categories}/>;
  return <><Modal hasChanges={hasChanges} title={existing ? '再收一套' : isGame ? '添加游戏版本' : isVideo ? '添加影片版本' : '添加音乐版本'} onClose={onClose} busy={locked} loading={reading || retryingCover} wide className="editor-panel">
    {(!existing || showAccessories) && <EditionTabs copyOnly={!!existing} accessories={showAccessories} page={tab} video={isVideo} game={isGame} purchase disabled={locked} onChange={navigate}/>}
    <form className="editor-form" data-game={isGame || undefined} ref={navigation.form} onChange={navigation.clear} noValidate onSubmit={async event => {
      if (event.target !== event.currentTarget) return;
      const dialog = event.currentTarget.closest('dialog');
      event.preventDefault();
      if (locked) return;
      if (tab !== 'purchase') { navigate('purchase'); return; }
      const issue = !existing && editionIssue(edition, carriers, videoDraft);
      if (issue) { navigation.report(issue); return; }
      const checked = validatePurchase(copy, amount);
      if ('issue' in checked) { navigation.report(checked.issue); return; }
      try {
        const purchase = checked.value;
        const coverData = !existing && cover.action === 'replace' ? cover.dataUrl : null;
        const modelToken = !existing && model.action === 'prepared' ? model.token : null;
        const neteaseAlbumId = !existing && !isVideo ? music?.albumId || null : null;
        const source = duplicate?.preview || (!isVideo && !detached ? imported : null);
        const discFaces = !existing && faces.some(Boolean) ? faces : undefined;
        const physical = discFaces || accessories.length ? { discFaces, accessories } : undefined;
        const payload = JSON.stringify({ physical, edition, purchase, coverData, modelToken, existingEditionId: existing?.editionId, token: source?.token, neteaseAlbumId, videoDraft, discContent, bundle: bundle.map(entry => entry.id) });
        if (payload !== attempt.current.payload) attempt.current = { payload, requestId: crypto.randomUUID() };
        setBusy(true); setError('');
        const manualRequest = { requestId: attempt.current.requestId, edition: existing ? null : edition, existingEditionId: existing?.editionId || null, copy: purchase, cover: coverData, model: null, physical, modelToken };
        const id = source
          ? await discogs.importCopy({ requestId: attempt.current.requestId, token: source.token, edition: displayEdition, copy: purchase, cover: coverData, model: null, physical, modelToken,
            existingEditionId: existing?.editionId || null, expectedRevision: existing?.editionRevision || null, neteaseAlbumId }, existing ? null : discContent)
          : existing ? await library.create(manualRequest)
          : isGame ? await library.create(manualRequest, { ...discContent, game: discContent.game ?? emptyGame() })
          : isVideo ? await video.create(manualRequest, videoDraft, discContent.tracks.length ? discContent : null)
          : await netease.createCopy(manualRequest, neteaseAlbumId, discContent);
        await applyBundlePurchase(purchase, bundle);
        await onSaved(id, displayEdition.categoryId);
        if (dialog?.isConnected) {
          dialog.setAttribute('data-closing', 'true');
          await leave(dialog);
        }
        onClose();
      } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    }}>
      {existing && <p className="existing-edition">{displayEdition.title}<span>{displayEdition.editionLabel}</span>
        {duplicate && <span>已收藏 {existing.editionCopyCount} 套</span>}
        {duplicate && edition.categoryId === 'music' && <button type="button" className="text-button" disabled={locked}
          title="以这些资料另建版本，原收藏不变" onClick={() => void useDuplicateDetails(duplicate)}>仅使用资料</button>}
        {duplicate && <button type="button" className="text-button" disabled={locked} onClick={() => { setDuplicate(null); navigate('edition'); }}>返回版本信息</button>}</p>}
      {imported && cover.action !== 'replace' && (coverWarning || retryingCover) && <p className="form-note cover-retry-note" role="status">
        {retryingCover ? '正在重试封面…' : <>
          <span>{coverWarning}</span><button type="button" className="text-button" onClick={() => void retryCover()}>重试封面</button>
        </>}
      </p>}
      <fieldset key={tab} disabled={locked}>
      {tab === 'edition' ? isGame
        ? <GameFields edition={edition} onEdition={changeEdition} content={discContent} onContent={setDiscContent} cover={cover} onCover={setCover} onBusy={setReading}>{identity}</GameFields>
        : isVideo
        ? <VideoFields value={videoDraft} onChange={setVideoDraft} edition={edition} onEdition={changeEdition} cover={cover} onCover={setCover} onBusy={setReading}>{identity}</VideoFields>
        : <EditionIdentity artwork={<>
          <CoverField edition={edition} value={cover} onChange={setCover} onBusy={setReading} remoteCover={music ? {label: '使用网易云封面', load: () => netease.albumCover(music.albumId)} : undefined}/>
          <div className="edition-import-tools"><h3>导入资料</h3>
            <button type="button" className="text-button" onClick={() => setSourceOpen('Discogs')}>{imported?.source.providerId === 'discogs' ? '更换 Discogs 资料' : '从 Discogs 导入'}</button>
            <button type="button" className="text-button" onClick={() => setSourceOpen('MusicBrainz')}>{imported?.source.providerId === 'musicbrainz' ? '更换 MusicBrainz 资料' : '从 MusicBrainz 导入'}</button>
            {imported && !imported.existing && <SourceBinding source={imported.source} detached={detached} onChange={setDetached}/>}
            <button type="button" className="text-button" onClick={() => setMusicOpen(true)}>{music ? '更换网易云专辑' : '从网易云导入'}</button>
            <button type="button" className="text-button" onClick={() => setScanning(true)}>手机扫条码</button>
            {music && <><span className="form-note">{music.title}</span><button type="button" className="text-button" onClick={() => setMusic(null)}>解除网易云关联</button></>}
          </div></>}>{identity}</EditionIdentity>
        : tab === 'discs' || tab === 'content' ? <EditionDetails discFaces={{faces, onChange: setFaces, onBusy: setReading}} page={tab} edition={edition} carriers={carriers} onEdition={changeEdition}
          content={discContent} onContent={setDiscContent} metadata={videoDraft} onMetadata={setVideoDraft} onBusy={setReading} focusDisc={navigation.target.disc} focusWork={navigation.target.work}/>
        : tab === 'accessories' ? <DraftAccessories entries={accessories} onChange={setAccessories} copyOnly={!!existing}/>
        : tab === 'model' ? <ModelField value={model} actionsHost={modelActionsHost} onChange={setModel} onBusy={setReading} disabled={busy || reading}/> : <PurchaseFields value={copy} amount={amount} setAmount={setAmount} onChange={setCopy} title={displayEdition.title} creator={displayEdition.creator} onBusy={setReading}
        afterDate={<BundlePicker value={bundle} onChange={setBundle}/>}/>}
      </fieldset>
      <p id="edition-validation" className="form-error" role="alert">{navigation.issue?.message || error}</p>
      <footer className="form-footer"><div className="model-footer-actions" ref={setModelActionsHost}/><LoadingButton type="submit" className="solid-button" loading={busy} disabled={reading || retryingCover}>{tab === 'purchase' ? '加入收藏' : '填写购入信息'}</LoadingButton></footer>
    </form>
  </Modal>
  {sourceOpen && <DiscogsReplacement provider={sourceOpen} edition={edition} onClose={() => setSourceOpen(null)} onApply={draft => {
    if (draft.preview.existing) { setDuplicate(draft); navigation.navigate('purchase'); }
    else applyImport(draft);
    setSourceOpen(null);
  }}/>}
  {scanning && <MobileReceive mode="barcode" onClose={() => setScanning(false)} onReceive={value => {
    if (value.kind === 'barcode') setEdition(current => ({...current, barcode: value.value}));
  }}/>}
  {musicOpen && <NeteaseBrowser initialQuery={`${edition.title} ${edition.creator}`.trim()} autoSearch={!!edition.title.trim()} onClose={() => setMusicOpen(false)} confirmLabel="使用此资料" onConfirm={selectMusic}/>}</>;
}
