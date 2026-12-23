import { type ReactNode, forwardRef, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { searchTerm, type OfflinePackage, type OfflineResults } from './offline';
import './offline.css';

interface RowProps { row: OfflinePackage; active: boolean; select(): void }

const PackageRow = forwardRef<HTMLButtonElement,RowProps>(function PackageRow({row,active,select},ref) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const info = [row.released, row.publisher, row.label, row.rating].filter(Boolean);
  const codes = [...row.products, ...row.barcodes];
  return <motion.button type="button" className="game-row" ref={ref} inert={!present} aria-pressed={active}
    layout={reduced ? false : 'position'} initial={{opacity:reduced ? 1 : 0}} animate={{opacity:1}}
    exit={{opacity:0,transition:{duration:reduced ? 0 : .105}}}
    transition={{duration:reduced ? 0 : .135, layout:{duration:.2,ease:[.23,1,.32,1]}}}
    onClick={select}>
    <strong>{row.title}</strong><span className="offline-platform">{row.platform}</span>
    <span>{info.join(' · ')}</span>
    <span>{[row.version && !row.title.includes(row.version) && row.version, ...codes, row.id].filter(Boolean).join(' · ')}</span>
  </motion.button>;
});

export function OfflineImport({initial,linked,onClose,onApply,work}: {
  work?: {names:string[];cover:ReactNode};
  initial: string; linked: boolean; onClose(): void; onApply(row: OfflinePackage, term: string): void;
}) {
  const reduced = useReducedMotion();
  const [query,setQuery] = useState(initial);
  const [platform,setPlatform] = useState('');
  const [page,setPage] = useState(1);
  const [selection,setSelection] = useState('');
  const [data,setData] = useState<OfflineResults>();
  const [error,setError] = useState('');
  const [pending,setPending] = useState(true);
  const [revision,setRevision] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const composing = useRef(false);
  const term = searchTerm(query);
  const selected = data?.items.find(row => row.id === selection);

  function change(text: string, filter: string, nextPage: number) {
    sequence.current++;
    setQuery(text); setPlatform(filter); setPage(nextPage);
    setSelection(''); setError(''); setPending(true);
    setRevision(value => value + 1);
  }
  useEffect(() => {
    if (composing.current) return;
    const ticket = ++sequence.current;
    const timer = window.setTimeout(async () => {
      try {
        const result = await invoke<OfflineResults>('game_physical_search',{query:term,platform,page});
        if (ticket !== sequence.current) return;
        setData(result);
        if (list.current) list.current.scrollTop = 0;
      } catch (cause) {
        if (ticket === sequence.current) setError(errorMessage(cause));
      } finally {
        if (ticket === sequence.current) setPending(false);
      }
    }, revision && term ? 110 : 0);
    return () => { clearTimeout(timer); sequence.current++; };
  },[term,platform,page,revision]);

  return createPortal(<Modal title="实体游戏库" className="game-browser offline-games" loading={pending}
    beforeClose={async () => { sequence.current++; }} onClose={onClose}>{close => <>
    {work && <div className="igdb-package">
      {work.cover}
      <strong>{work.names[0]}</strong>
      {work.names.length>1 && <Select label="按作品别名查找" value={work.names.includes(query)?query:''}
        options={[{id:'',label:'按别名查找'}, ...work.names.map(id=>({id,label:id}))]}
        maxHeight={260} onChange={name=>change(name || work.names[0],platform,1)}/>}
    </div>}
    <form className="game-search" onSubmit={e=>{e.preventDefault(); e.stopPropagation();}}>
      <input autoFocus aria-label="搜索实体游戏" placeholder="游戏名、条码或品番" maxLength={200}
        value={query} onCompositionStart={()=>{composing.current=true;}}
        onCompositionEnd={e=>{composing.current=false; change(e.currentTarget.value,platform,1);}}
        onChange={e=>change(e.target.value,platform,1)}
        onKeyDown={e=>{
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!pending && !error) list.current?.querySelector<HTMLButtonElement>('button:not([inert])')?.focus();
        }}/>
      <Select label="游戏平台" value={platform} fitContent maxHeight={320}
        options={[{id:'',label:'全部平台'},...(data?.platforms ?? []).map(id=>({id,label:id}))]}
        onChange={id=>change(query,id,1)}/>
    </form>
    <div className="game-results" ref={list} inert={pending || !!error} aria-busy={pending}>
      <AnimatePresence mode="popLayout">
        {data?.items.map(row=><PackageRow key={row.id} row={row} active={row.id===selection}
          select={()=>setSelection(row.id)}/>)}
        {data && !data.items.length && <motion.p key="empty" className="utility-copy"
          initial={{opacity:reduced ? 1 : 0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced ? 0 : .12}}>
          未找到实体版本，请试试原名、品番或其他平台。
        </motion.p>}
      </AnimatePresence>
    </div>
    {error ? <div className="game-bar" role="alert">{error}
      <button className="text-button" type="button" onClick={()=>change(query,platform,page)}>重试</button>
    </div> : <div className="game-bar">
      <span title={data?.notice}>MADB {data?.version} · 离线</span>
      <div className="offline-paging">
        <button type="button" className="text-button" disabled={pending || page===1} onClick={()=>change(query,platform,page-1)}>上一页</button>
        <span>第 {page} 页</span>
        <button type="button" className="text-button" disabled={pending || !data?.more} onClick={()=>change(query,platform,page+1)}>下一页</button>
      </div>
      <button className="solid-button" type="button" disabled={pending || !selected}
        onClick={()=>selected && void close(()=>onApply(selected,term))}>{linked ? '补全空白字段' : '使用此版本'}</button>
    </div>}
  </>}</Modal>,document.body);
}