import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import SquishSwitch from '../ui/SquishSwitch';
import { Modal } from '../ui/Modal';
import { usePaneTransition } from '../ui/usePaneTransition';
import { company, localized, physicalEditions, vndbWork, type Physical, type VnRelease, type Work, type WorkSummary } from './catalog';

interface Results { query: string; page: number; works: WorkSummary[]; more: boolean }
interface Details { work: Work; releases: Physical[]; warning: string }
export function GameImport({initial, onApply, onClose}: {
  initial: string; onApply(work: Work, release: Physical | null, cover: string, warning: string): void; onClose(): void;
}) {
  const [adult,setAdult] = useState(false);
  const [query, setQuery] = useState(initial);
  const [results, setResults] = useState<Results>();
  const [details, setDetails] = useState<Details>();
  const [pending, setPending] = useState('');
  const [failedWork,setFailedWork] = useState<WorkSummary>();
  const [error, setError] = useState('');
  const ticket = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const transition = usePaneTransition(list);
  const scroll = useRef(0);
  useEffect(() => () => { ticket.current++; }, []);
  function start(key: string) {
    setPending(key); setError(''); setFailedWork(undefined);
    return ++ticket.current;
  }
  function fail(id: number, cause: unknown) {
    if (id === ticket.current) { setError(errorMessage(cause)); setPending(''); }
  }
  function show(id: number, detail?: Details, next?: Results) {
    if (id !== ticket.current) return;
    transition(true, () => {
      if (id !== ticket.current) return;
      if (next) setResults(next);
      setDetails(detail); setPending('');
      if (list.current) list.current.scrollTop = next || detail ? 0 : scroll.current;
    });
  }
  async function search(text: string, page: number) {
    if (!text.trim()) return;
    const id = start('search');
    try {
      const data = await invoke<{items:WorkSummary[]}>('game_search', {query:text, page, adult});
      show(id, undefined, {query:text, page, works:data.items.filter(w => w.medium === 'galgame'), more:data.items.length === 30});
    } catch (cause) { fail(id,cause); }
  }
  async function select(row: WorkSummary) {
    const id = start(row.id);
    if (!details) scroll.current = list.current?.scrollTop ?? 0;
    try {
      const work = details?.work ?? await invoke<Work>('game_work', {id:Number(row.id), adult});
      if (id !== ticket.current) return;
      if (work.id !== row.id || work.medium !== 'galgame') throw new Error('作品编号不一致，请重新搜索。');
      const vn = vndbWork(work);
      const releases: VnRelease[] = [];
      let warning = '';
      if (vn) {
        try {
          for (let page = 1; page <= 100; page++) {
            const data = await invoke<{results:VnRelease[];more:boolean}>('game_releases', {id:Number(vn.slice(1)), page});
            if (id !== ticket.current) return;
            releases.push(...data.results);
            if (!data.more) break;
          }
        } catch (cause) { warning = 'VNDB 发行资料未完整读取，可先填写版本。' + errorMessage(cause); }
      }
      show(id, {work, releases:physicalEditions(work,releases), warning});
    } catch (cause) {
      fail(id,cause);
      if (id === ticket.current) setFailedWork(row);
    }
  }
  async function apply(work: Work, release: Physical | null, close: (after?:()=>void)=>Promise<void>) {
    const id = start('apply');
    let cover = '', warning = '';
    const sources = [...new Set([release?.cover,work.cover?.url].filter(Boolean))];
    for (const url of sources) {
      if (id !== ticket.current) return;
      try {
        cover = await invoke<string>('video_cover',{url});
        if (release?.cover && url !== release.cover) warning = '包装图暂不可用，已使用作品封面。';
        break;
      } catch { /* Try the work cover if the packaging photo is unavailable. */ }
    }
    if (sources.length && !cover) warning = '封面读取失败，可重试或选择本地图片。';
    if (id === ticket.current) await close(() => onApply(work, release, cover, warning));
  }
  const applying = pending === 'apply';
  return createPortal(<Modal title="导入游戏资料" className="game-browser" loading={!!pending} onClose={onClose}
    beforeClose={async () => { ticket.current++; }}>{close => <>
    <form className="game-search" onSubmit={e => { e.preventDefault(); e.stopPropagation(); void search(query,1); }}>
      <input autoFocus aria-label="搜索游戏" placeholder="游戏原名、译名或英文名" value={query} maxLength={200} disabled={applying}
        onChange={e => {setQuery(e.target.value); start('');}}/>
      <button className="solid-button" disabled={applying || !query.trim()}>搜索</button>
    </form>
    <div className="setting-row game-rating">
      <label htmlFor="game-adult">搜索包含 R18 作品</label>
      <SquishSwitch id="game-adult" checked={adult} onChange={next => {
        if (applying) return;
        start(''); setAdult(next); transition(true, () => { setDetails(undefined); setResults(undefined); });
      }} width={36} height={20} radius={0} colorDuration={220}/>
    </div>
    <div className="game-results" ref={list} aria-busy={!!pending}>
      {details ? <>
        <div className="game-bar"><button type="button" className="text-button" disabled={applying} onClick={() => show(start(''))}>返回作品</button>
          <span>实体发行 · {details.releases.length}</span></div>
        <h3>{details.work.display_name}</h3>
        <p className="form-note">{[localized(details.work), company(details.work,'developer')].filter(Boolean).join(' · ')}</p>
        {details.warning && <p className="form-error" role="status">{details.warning} <button type="button" className="text-button" disabled={!!pending} onClick={() => void select(details.work)}>重试发行查询</button></p>}
        {!details.releases.length && <p className="utility-copy">未找到可确认的实体发行。可先导入作品，再按包装填写版本和载体。</p>}
        <button type="button" className="text-button" disabled={applying} onClick={() => void apply(details.work,null,close)}>仅导入作品，手动填写版本</button>
        {details.releases.map(row => <button className="game-row" type="button" key={row.vndbRelease || row.nextmoeRelease}
          disabled={applying} onClick={() => void apply(details.work,row,close)}>
          <strong>{row.label}</strong><span>{[row.platform, row.released, row.language, row.catalog, row.barcode].filter(Boolean).join(' · ')}</span>
        </button>)}
      </> : results ? <>
        <div className="game-bar"><span>第 {results.page} 页</span><div>
          <button type="button" className="text-button" disabled={results.page === 1} onClick={() => void search(results.query, results.page-1)}>上一页</button>
          <button type="button" className="text-button" disabled={!results.more || results.page >= 500} onClick={() => void search(results.query,results.page+1)}>下一页</button></div></div>
        {!results.works.length && <p className="utility-copy">本页没有匹配的 Galgame，可尝试原名或手动录入。</p>}
        {results.works.map(w => <button className="game-row" type="button" key={w.id} aria-pressed={pending === w.id} onClick={() => void select(w)}>
          <strong>{w.display_name}</strong><span>{[localized(w),company(w,'developer'),w.release_date].filter(Boolean).join(' · ')}</span>
        </button>)}
      </> : <p className="utility-copy">搜索 Galgame，选择作品后查看实体发行。</p>}
    </div>
    <div className="game-bar"><span role="status">{error || (pending ? applying ? '正在读取封面…' : pending === 'search' ? '正在搜索…' : '正在核对实体发行…' : 'NextMoe · VNDB')}</span>
      {failedWork && <button type="button" className="text-button" onClick={() => void select(failedWork)}>重试</button>}</div>
  </>}</Modal>,document.body);
}
