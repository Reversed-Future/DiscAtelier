import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import { reduced } from '../ui/motion';
import { Modal } from '../ui/Modal';
import { usePaneTransition } from '../ui/usePaneTransition';
import { IgdbSettings } from './IgdbSettings';
import { OfflineImport } from './OfflineImport';
import type { OfflinePackage } from './offline';
import { companies, coverUrl, packageNames, type IgdbGame } from './igdb';
import './igdb.css';

export function WorkCover({game}: {game:IgdbGame}) {
  const url = coverUrl(game,true);
  const [state,setState] = useState<'loading'|'failed'|'ready'>('loading');
  return <span className="igdb-cover" aria-hidden="true">
    {url && state !== 'failed' ? <img alt="" src={url} referrerPolicy="no-referrer" loading="lazy"
      data-loaded={state==='ready'} onLoad={()=>setState('ready')} onError={()=>setState('failed')}/> : '暂无封面'}
  </span>;
}

interface Props {
  initial:string; code:string; previousWork?:string; editing:boolean; keepCover:boolean;
  onClose():void;
  onApply(game:IgdbGame, image:string, message:string, physical?:{row:OfflinePackage;term:string}):void;
}
interface Page {items:IgdbGame[]; page:number; query:string}

export function IgdbImport({initial,code,previousWork,editing,keepCover,onClose,onApply}:Props) {
  const [query,setQuery]=useState(initial);
  const [data,setData]=useState<Page>();
  const [configured,setConfigured]=useState<boolean>();
  const [selected,select]=useState<IgdbGame>();
  const [packages,setPackages]=useState(false);
  const [pending,setPending]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const settings=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const transition=usePaneTransition(list);
  const oldHeight=useRef(0);
  const outdated=!!data && data.query.trim()!==query.trim();
  useLayoutEffect(()=>{
    const panel=list.current?.closest<HTMLElement>('.igdb-browser');
    if(!panel || !oldHeight.current || reduced()) return;
    panel.animate([{height:oldHeight.current+'px'},{height:panel.offsetHeight+'px'}],
      {duration:150,easing:'cubic-bezier(.23,1,.32,1)'});
    oldHeight.current=0;
  },[configured]);
  const sequence=useRef(0);
  useEffect(()=>{
    let live=true;
    void invoke<boolean>('igdb_configured').then(ok=>{if(live)setConfigured(ok);})
      .catch(e=>{if(live){setError(errorMessage(e));setConfigured(false);}});
    return ()=>{live=false;sequence.current++;};
  },[]);

  async function search(text:string,page:number) {
    if(!text.trim() || busy || pending) return;
    const id=++sequence.current;
    setPending(true);setError('');
    try {
      const items=await invoke<IgdbGame[]>('igdb_search',{query:text,page});
      if(id!==sequence.current)return;
      transition(items.map(i=>i.id).join()!==data?.items.map(i=>i.id).join(),()=>{
        if(id!==sequence.current)return;
        setData({query:text,items,page});select(undefined);setPending(false);
        if(list.current)list.current.scrollTop=0;
      });
    } catch(e) {
      if(id===sequence.current){setError(errorMessage(e));setPending(false);}
    }
  }

  async function apply(game:IgdbGame,close:(after?:()=>void)=>Promise<void>,physical?:{row:OfflinePackage;term:string}) {
    const ticket=++sequence.current;
    setBusy(true);setPackages(false);
    const url=coverUrl(game);
    let image='',message='';
    if(url && !keepCover) {
      try { image=await invoke<string>('video_cover',{url}); }
      catch { message='封面下载失败，可点击「获取资料封面」重试。'; }
    }
    if(ticket===sequence.current) await close(()=>onApply(game,image,message,physical));
  }

  if(configured===undefined) return null;
  return createPortal(<Modal busy={!configured && busy} className="game-browser igdb-browser" title="从 IGDB 导入" onClose={onClose}
    loading={pending || busy} beforeClose={async()=>{sequence.current++;}}>
    {close=><>
      {configured===false && <div ref={settings}><IgdbSettings onBusy={setBusy} onReady={()=>{
        oldHeight.current=settings.current?.closest<HTMLElement>('.igdb-browser')?.offsetHeight ?? 0;
        setError('');setConfigured(true);
      }}/></div>}
      {configured && <>
        <form className="game-search" onSubmit={e=>{e.preventDefault();e.stopPropagation();void search(query,1);}}>
          <input aria-label="搜索 IGDB 游戏" autoFocus maxLength={200} value={query} disabled={busy}
            placeholder="游戏名或别名" onChange={e=>{
              sequence.current++;setPending(false);setError('');select(undefined);setQuery(e.target.value);
            }}/>
          <button className="solid-button" disabled={busy || pending || !query.trim()}>搜索</button>
        </form>
        <div className="game-bar">
          <span role="status">{busy?'正在获取封面…':outdated?'按回车搜索':data ? '第 '+data.page+' 页' : '游戏作品 · IGDB'}</span>
          <div>
            <button type="button" className="text-button" disabled={busy || pending || !data || outdated || data.page===1}
              onClick={()=>data && void search(data.query,data.page-1)}>上一页</button>
            <button type="button" className="text-button" disabled={busy || pending || !data || outdated || data.items.length<20 || data.page>=500}
              onClick={()=>data && void search(data.query,data.page+1)}>下一页</button>
          </div>
        </div>
        <div className="game-results" ref={list} inert={busy || pending || outdated} aria-busy={pending}>
          {data?.items.map(game=><button className="game-row" key={game.id} type="button"
            aria-pressed={selected?.id===game.id} onClick={()=>select(game)}>
            <WorkCover game={game}/>
            <span className="igdb-summary">
              <strong>{game.name}</strong>
              <span>{[game.first_release_date!=null && new Date(game.first_release_date*1000).getUTCFullYear(),
                companies(game,'developer')].filter(Boolean).join(' · ')}</span>
              <span>{game.platforms.map(p=>p.name).join(' / ')}</span>
            </span>
          </button>)}
          {data && !data.items.length && <p className="utility-copy">未找到游戏，试试原名或英文名。</p>}
        </div>
        <div className="game-bar">
          <span>作品封面可能与实际包装不同</span>
          <button type="button" className="text-button" disabled={!selected || busy || pending}
            onClick={()=>selected && void apply(selected,close)}>仅导入作品</button>
          <button type="button" className="solid-button" disabled={!selected || busy || pending}
            onClick={()=>setPackages(true)}>选择实体版本</button>
        </div>
        {packages && selected && <OfflineImport initial={code && (!previousWork || previousWork===String(selected.id)) ? code : selected.name} linked={editing}
          work={{names:packageNames(selected),cover:<WorkCover game={selected}/>}}
          onClose={()=>setPackages(false)} onApply={(row,term)=>void apply(selected,close,{row,term})}/>}
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </>}
  </Modal>,document.body);
}