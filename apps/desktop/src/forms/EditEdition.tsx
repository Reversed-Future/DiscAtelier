import { GameFields } from '../game/GameFields';
import { LoadingButton } from '../ui/LoadingIndicator';
import { PurchaseEditorPanel, usePurchaseEditor } from './EditPurchase';
import { EditionIdentity } from './EditionIdentity';
import { SourceBinding } from './SourceBinding';
import { EditionDetails, EditionTabs } from './EditionPanels';
import { editionIssue, useEditionNavigation } from './editionNavigation';
import { video, emptyVideo } from '../video/gateway';
import { VideoFields } from '../video/VideoFields';
import { leave } from '../ui/motion';
import { measureAsync, measureSync } from '../models/timing';
import { useEffect, useRef, useState } from 'react';
import type { CoverChange, Descriptor, DiscFace, EditionDraft, LibraryCopy } from '../library/types';
import { library, errorMessage } from '../library/gateway';
import { Modal } from '../ui/Modal';
import { useDraftChanges } from '../ui/useEditorGuard';
import { sameDraft } from '../ui/draftChanges';
import { CoverField } from './CoverField';
import { alignDiscFaces } from './alignDiscFaces';
import { useModelDraft } from '../models/useModelDraft';
import { ModelField } from '../models/ModelField';
import { modelChangeRequest } from '../models/assets';
import { EditionFields } from './EditionFields';
import { DiscogsReplacement } from './DiscogsReplacement';
import { discogs, type ImportPreview, type ReleaseSource } from '../metadata/gateway';
import { useContentDraft } from './useContentDraft';
import { Select } from '../ui/Select';
import { netease } from '../integrations/gateway';
import { EditionMusicLinks } from './EditionMusicLinks';
import { useEditionMusicLinks } from './useEditionMusicLinks';

export function EditEdition({ item, categories, carriers, initialPage = 'edition', onClose, onSaved }: {
  item: LibraryCopy; initialPage?: 'edition' | 'purchase'; categories: Descriptor[]; carriers: Descriptor[]; onClose(): void; onSaved(categoryId: string): void;
}) {
  const navigation = useEditionNavigation(initialPage);
  const purchase = usePurchaseEditor(item);
  const [showPurchase, setShowPurchase] = useState(initialPage === 'purchase');
  const page = navigation.page;
  const [sourceOpen, setSourceOpen] = useState<ReleaseSource | null>(null);
  const [sourceDraft, setSourceDraft] = useState<ImportPreview | null>(null);
  const [detached, setDetached] = useState(false);
  const replacement = detached ? null : sourceDraft;
  const detachSource = detached ? item.source : null;
  const [videoDraft, setVideoDraft] = useState(emptyVideo);
  const originalVideo = useRef(videoDraft);
  const [videoChanged, setVideoChanged] = useState(false);
  const [videoLoaded, setVideoLoaded] = useState(item.edition.categoryId !== 'video');
  useEffect(() => {
    let live = true;
    if (item.edition.categoryId === 'video') void video.metadata(item.editionId).then(value => {
      if (!live) return;
      originalVideo.current = value || emptyVideo();
      setVideoDraft(originalVideo.current);
      setVideoLoaded(true);
    }).catch(cause => { if (live) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, [item.editionId]);
  const [coverAlbum, setCoverAlbum] = useState('');
  const [musicOpen, setMusicOpen] = useState(false);
  const [edition, setEdition] = useState(item.edition);
  const isGame = edition.categoryId === 'game';
  const content = useContentDraft(item.editionId, isGame || !!sourceOpen || musicOpen || page === 'discs' || (page === 'content' && edition.categoryId !== 'video'));
  const [cover, setCover] = useState<CoverChange>({ action: 'keep' });
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [faces, setFaces] = useState<(DiscFace | null)[]>(() => item.edition.media.map((_, i) => {
    const asset = item.discAssets?.find(row => row.discIndex === i + 1);
    return asset ? { action: 'keep', assetId: asset.assetId, discIndex: asset.discIndex } : null;
  }));
  const [facesChanged, setFacesChanged] = useState(false);
  function changeEdition(next: EditionDraft, removedIndex?: number) {
    if (next.media !== edition.media) {
      setFaces(previous => alignDiscFaces(previous, next.media, removedIndex));
    }
    setEdition(next);
  }
  const discFaces = facesChanged || item.discAssets?.length ? faces : undefined;
  const [model, setModel] = useModelDraft();
  const [modelActionsHost, setModelActionsHost] = useState<HTMLDivElement | null>(null);
  const [error, setError] = useState('');
  const attempt = useRef({ payload: '', requestId: crypto.randomUUID() });
  const locked = busy || reading || (page !== 'purchase' && !videoLoaded);
  const isVideo = edition.categoryId === 'video';
  const links = useEditionMusicLinks(item.editionId, edition.categoryId === 'music');
  const coverSources = links.albums.map(entry => entry.album);
  const selectedCover = coverSources.find(album => String(album.albumId) === coverAlbum) ?? coverSources[0];
  const musicLinks = isVideo || isGame ? null : links.selection;
  const draftChanged = useDraftChanges({
    edition: { ...edition, tags: edition.tags ?? [] }, faces, model,
    cover: !item.coverAssetId && cover.action === 'remove' ? { action: 'keep' } : cover,
    replacement, detachSource, musicLinks,
  });
  function hasChanges() {
    if (draftChanged() || content.hasChanges() || !sameDraft(originalVideo.current, videoDraft)) return true;
    const result = purchase.changes();
    return 'issue' in result || result.edits.length > 0;
  }
  const editionChanged = facesChanged || edition !== item.edition || videoChanged || cover.action !== 'keep' || model.action !== 'keep'
    || !!content.changed || !!replacement || !!detachSource || !!musicLinks;
  const saveBlocked = busy || reading || (editionChanged && (!videoLoaded || content.pending));
  function changeVideo(value: typeof videoDraft) { setVideoDraft(value); setVideoChanged(true); }
  const identity = <EditionFields value={edition} onChange={changeEdition} categories={categories}/>;
  return <><Modal hasChanges={hasChanges} title={isGame ? '编辑游戏版本' : isVideo ? '编辑影片版本' : '编辑音乐版本'} onClose={onClose} busy={busy || reading} loading={reading || (page !== 'purchase' && !videoLoaded && !error) || (content.pending && !content.error)} wide className="editor-panel">
    <EditionTabs purchase page={page} video={isVideo} game={isGame} disabled={busy || reading} onChange={next => { if (next === 'purchase') setShowPurchase(true); setError(''); navigation.navigate(next); }}/>
    <form className="editor-form" data-game={isGame || undefined} ref={navigation.form} onChange={navigation.clear} noValidate onSubmit={async event => {
      const dialog = event.currentTarget.closest('dialog');
      event.preventDefault(); if (saveBlocked) return;
      const issue = editionChanged && editionIssue(edition, carriers, videoDraft);
      if (issue) { navigation.report(issue); return; }
      const result = purchase.changes();
      if ('issue' in result) { setShowPurchase(true); navigation.report(result.issue); return; }
      const purchases = result.edits;
      const payload = measureSync('draft_encode', () => JSON.stringify({ purchases, discFaces, edition, cover, model, videoDraft, content: content.changed, sourceToken: replacement?.token, detachSource, musicLinks }));
      if (payload !== attempt.current.payload) attempt.current = { payload, requestId: crypto.randomUUID() };
      setBusy(true); setError('');
      try {
        const request = { purchases, discFaces, requestId: attempt.current.requestId, editionId: item.editionId, expectedRevision: item.editionRevision, edition, cover, model: modelChangeRequest(model) };
        if (editionChanged) await measureAsync('save_ipc', () => {
          if (replacement && content.value) return discogs.updateEdition(request, replacement.token, content.value, isVideo ? videoDraft : null, musicLinks);
          if (isVideo) return video.update(request, videoDraft, content.changed);
          return library.updateEdition(request, content.changed, musicLinks, detachSource);
        });
        else if (purchases.length) await library.updatePurchases(request.requestId, purchases);
        dialog?.setAttribute('data-closing', 'true'); await leave(dialog); onClose();
        onSaved(edition.categoryId);
      } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    }}>
      {page !== 'purchase' && <fieldset key={page} disabled={locked}>
      {page === 'edition' ? <>
        {item.editionCopyCount > 1 && <p className="form-note">本版本共 {item.editionCopyCount} 套，资料、封面与模型会同步更新。</p>}
        {isGame ? <GameFields editing edition={edition} onEdition={changeEdition} content={content.value} onContent={content.change} assetId={item.coverAssetId} cover={cover} onCover={setCover} onBusy={setReading}>{identity}</GameFields>
        : isVideo ? <VideoFields value={videoDraft} onChange={changeVideo} edition={edition} onEdition={changeEdition} onCover={setCover} cover={cover} assetId={item.coverAssetId} onBusy={setReading}>{identity}</VideoFields>
        : <EditionIdentity artwork={<>
        {coverSources.length > 1 && selectedCover && <label className="cover-album-choice">网易云封面来源<Select label="网易云封面来源" value={String(selectedCover.albumId)} options={coverSources.map(album => ({id:String(album.albumId),label:album.title}))} onChange={setCoverAlbum}/></label>}
        <CoverField edition={edition} assetId={item.coverAssetId} value={cover} onChange={setCover} onBusy={setReading}
          remoteCover={selectedCover ? {label: '使用网易云封面', load: () => netease.albumCover(selectedCover.albumId)} : undefined}/>
        <div className="edition-import-tools"><h3>导入资料</h3>
          <button type="button" className="text-button" onClick={() => setSourceOpen('Discogs')}>更换 Discogs 资料</button>
          <button type="button" className="text-button" onClick={() => setSourceOpen('MusicBrainz')}>更换 MusicBrainz 资料</button>
          <SourceBinding source={sourceDraft?.source ?? item.source} detached={detached} onChange={setDetached}/>
          <button type="button" className="text-button" onClick={() => setMusicOpen(true)}>管理网易云关联</button>
          {links.selection && <span className="form-note">关联修改将在保存更改后生效</span>}
        </div></>}>{identity}</EditionIdentity>}
      </> : page === 'discs' || page === 'content' ? <EditionDetails page={page} edition={edition} carriers={carriers} onEdition={changeEdition}
        content={content.value} onContent={content.change} metadata={videoDraft} onMetadata={changeVideo} onBusy={setReading} focusDisc={navigation.target.disc} focusWork={navigation.target.work}
        discFaces={{ faces, saved: item.discAssets, onBusy: setReading, onChange: next => { setFaces(next); setFacesChanged(true); } }}/>
        : <ModelField value={model} title={item.modelTitle} assetId={item.modelAssetId} actionsHost={modelActionsHost} onChange={setModel} onBusy={setReading} disabled={locked}/>}
      </fieldset>}
      {showPurchase && <fieldset hidden={page !== 'purchase'} disabled={busy || reading}>
        <PurchaseEditorPanel draft={purchase} id={item.id} title={edition.title} creator={edition.creator} onBusy={setReading}/>
      </fieldset>}
      <p id="edition-validation" className="form-error" role="alert">{navigation.issue?.message || error || content.error}</p>
      <footer className="form-footer"><div className="model-footer-actions" ref={setModelActionsHost}/><LoadingButton type="submit" className="solid-button" loading={busy} disabled={saveBlocked}>保存更改</LoadingButton></footer>
    </form>
    {sourceOpen && edition.categoryId !== 'video' && <DiscogsReplacement provider={sourceOpen} editionId={item.editionId} edition={edition}
      onClose={() => setSourceOpen(null)} onApply={value => {
        changeEdition({ ...value.preview.edition, tags: edition.tags }); content.change(value.content); setSourceDraft(value.preview); setDetached(false);
        if (value.preview.cover) setCover({ action: 'replace', dataUrl: value.preview.cover });
        setSourceOpen(null);
      }}/>}
  </Modal>
    {musicOpen && !isVideo && <EditionMusicLinks edition={edition} rows={content.value?.tracks} rowsError={content.error} links={links} onClose={() => setMusicOpen(false)}/>}
  </>;
}
