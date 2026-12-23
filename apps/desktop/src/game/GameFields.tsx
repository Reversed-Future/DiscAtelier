import { withCast } from './characterOrder';
import { createPortal } from 'react-dom';
import { Modal } from '../ui/Modal';
import { GameImages } from './GameGallery';
import { supplement } from './supplement';
import { useState, useRef, type ReactNode } from 'react';
import { invoke } from '../invoke';
import { EditionIdentity } from '../forms/EditionIdentity';
import { CoverField } from '../forms/CoverField';
import type { CoverChange, EditionDraft } from '../library/types';
import type { EditionContent } from '../metadata/gateway';
import { emptyGame, importGame, type Work } from './catalog';
import { GameImport } from './GameImport';
import './game.css';
import { IgdbImport } from './IgdbImport';
import { importIgdb } from './igdb';
import { OfflineImport } from './OfflineImport';
import { importPackage } from './offline';

// The editor remounts fields across tabs, but keeps the exact CoverChange object.
// Only an automatic import may be replaced when switching works.
const workCovers = new WeakSet<CoverChange>();

export function GameFields({editing = false, edition, onEdition, content, onContent, cover, onCover, assetId, onBusy, children}: {
  editing?: boolean; edition: EditionDraft; onEdition(value: EditionDraft): void; content: EditionContent | null; onContent(value: EditionContent): void;
  cover: CoverChange; onCover(value: CoverChange): void; assetId?: string | null; onBusy(value: boolean): void; children: ReactNode;
}) {
  const [igdb,setIgdb] = useState(false);
  const [offline,setOffline] = useState(false);
  const [open,setOpen] = useState(false);
  const [warning,setWarning] = useState('');
  const data = content?.game ?? emptyGame();
  const [picker,setPicker] = useState(false);
  const [loading,setLoading] = useState(false);
  const current = useRef(content);
  current.current = content;
  const covers = data.details?.covers ?? [];
  async function update(url?:string) {
    setLoading(true); onBusy(true); setWarning('');
    try {
      const image = url ? await invoke<string>('video_cover',{url}) : null;
      const work = !url ? await invoke<Work>('game_work',{id:Number(data.nextmoeWork),adult:true}) : null;
      const latest = current.current;
      if (!latest?.game || latest.game.nextmoeWork !== data.nextmoeWork) return;
      if (work) {
        if (work.medium !== 'galgame' || work.id !== data.nextmoeWork) throw new Error();
        const {details,screenshots} = supplement(work);
        onContent({...latest,game:withCast({...latest.game,screenshots},details)});
        setWarning('资料已补全，保存更改后生效。');
      } else if (url && image) {
        onCover({action:'replace',dataUrl:image});
        onContent({...latest,game:{...latest.game,coverUrl:url}});
        setPicker(false);
      }
    } catch { setWarning(url ? '封面读取失败，请重试。' : '无法补全资料，请稍后重试。'); }
    finally { setLoading(false); onBusy(false); }
  }
  return <EditionIdentity artwork={<>
    <CoverField edition={edition} assetId={assetId} value={cover} onChange={onCover} onBusy={onBusy}
      remoteCover={data.coverUrl ? {label:'获取资料封面', load:() => invoke<string>('video_cover',{url:data.coverUrl})} : undefined}/>
    <div className="edition-import-tools game-import-tools">
      <h3>游戏资料</h3>
      <button type="button" className="text-button" disabled={!content || loading} onClick={()=>setIgdb(true)}>从 IGDB 导入</button>
      <button type="button" className="text-button" disabled={!content || loading} onClick={()=>setOffline(true)}>从实体游戏库导入</button>
      <button type="button" className="text-button" disabled={!content} onClick={() => setOpen(true)}>从鲲 Galgame 导入</button>
      {(data.igdbGame || data.madbPackage) && <span className="form-note">{[data.igdbGame && 'IGDB #'+data.igdbGame,
        data.madbPackage && 'MADB '+data.madbPackage].filter(Boolean).join(' · ')}</span>}
      {data.nextmoeWork && data.details?.originalLanguage == null && <button type="button" disabled={loading} className="text-button"
        title="按已关联的作品编号补全资料，包含 R18 作品。分级图片默认隐藏。" onClick={()=>void update()}>{loading?'正在补全…':'补全鲲资料'}</button>}
      {!!covers.length && <button type="button" className="text-button" onClick={()=>{setWarning('');setPicker(true);}}>选择作品封面 · {covers.length}</button>}
      {picker && createPortal(<Modal className="game-picker" title="选择作品封面" busy={loading} onClose={()=>setPicker(false)}>
        {warning && <p className="form-error">{warning}</p>}
        <fieldset disabled={loading}><GameImages title="封面" game={data} urls={covers} choose={url=>void update(url)}/></fieldset>
      </Modal>,document.body)}
      {warning && <span className="form-note" role="status">{warning}</span>}
    </div>
    {igdb && content && <IgdbImport initial={edition.title} code={edition.barcode || edition.catalogNumber} previousWork={data.igdbGame}
      editing={editing || !!(data.nextmoeWork || data.vndbWork)} keepCover={!!assetId || (cover.action!=='keep' && !workCovers.has(cover))}
      onClose={()=>setIgdb(false)} onApply={(work,image,message,physical)=>{
        const draft=importIgdb(work,edition,content,editing,physical);
        onEdition(draft.edition); onContent(draft.content);
        if(image) {
          const next:CoverChange={action:'replace',dataUrl:image};
          workCovers.add(next);
          onCover(next);
        } else if (workCovers.has(cover) && data.igdbGame!==String(work.id)) {
          onCover({action:'keep'});
        }
        setWarning([draft.warning,message].filter(Boolean).join(' '));setIgdb(false);
      }}/>}
    {offline && content && <OfflineImport initial={edition.barcode || edition.catalogNumber || edition.title}
      linked={editing || !!(data.nextmoeWork || data.vndbWork)} onClose={()=>setOffline(false)}
      onApply={(row,term)=>{
        const draft = importPackage(row,term,edition,content,editing);
        onEdition(draft.edition); onContent(draft.content);
        setWarning(draft.warning); setOffline(false);
      }}/>}
    {open && content && <GameImport initial={edition.title} onClose={() => setOpen(false)}
      onApply={(work,release,image,message) => {
        const draft = importGame(work,release,edition,content);
        onEdition(draft.edition); onContent(draft.content);
        if (image && (!draft.sameEdition || (!assetId && cover.action === 'keep'))) onCover({action:'replace',dataUrl:image});
        setWarning(message); setOpen(false);
      }}/>}
  </>}>
    {children}
    {content && <div className="form-row">
      <label>平台<input placeholder="PC / Switch / PS4 / PS5 / PS Vita" maxLength={200} value={data.platform}
        onChange={e => onContent({...content,game:{...data,platform:e.target.value}})}/></label>
      <label>发行地区<input placeholder="如 日本" maxLength={200} value={data.region}
        onChange={e => onContent({...content,game:{...data,region:e.target.value}})}/></label>
    </div>}
  </EditionIdentity>;
}
