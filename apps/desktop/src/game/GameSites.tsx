import { useState } from 'react';
import { invoke } from '../invoke';
import { type GameDetails, webLink } from './supplement';
import { hasReferences } from './detailTabs';
import { GamePages } from './GamePages';

const sources:Record<string,string> = {vndb:'VNDB',bangumi:'Bangumi',erogamescape:'ErogameScape',
  nextmoe:'NextMoe', steam:'Steam',official_site:'官网',web:'网页'};
const label = (key:string) => Object.hasOwn(sources,key) ? sources[key] : key;

interface Resource { title:string; url:string }
function readFeed(xml:string,work:string) {
  const rss = new DOMParser().parseFromString(xml,'application/xml');
  if (rss.querySelector('parsererror') || rss.querySelector('rss > channel > link')?.textContent?.trim() !== work)
    throw new Error('资源列表与作品不匹配');
  return Array.from(rss.querySelectorAll('rss > channel > item')).flatMap(item=>{
    const title = item.querySelector('title')?.textContent?.trim();
    const url = item.querySelector('link')?.textContent?.trim();
    return title && url && /^https:\/\/www\.kungal\.com\/galgame\/resource\/[1-9]\d*$/.test(url) ? [{url,title}] : [];
  });
}
function Resources({id,open}:{id:string;open(url:string):void}) {
  const [items,setItems] = useState<Resource[]>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const work = 'https://www.kungal.com/galgame/'+id;
  async function load() {
    setBusy(true); setError(false);
    try { setItems(readFeed(await invoke<string>('game_resources',{id:Number(id)}),work)); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section>
    <div className="game-bar">
      <button type="button" className="text-button" onClick={()=>open(work)}>鲲 Galgame 作品页 ↗</button>
      <button type="button" className="text-button" disabled={busy} onClick={()=>void load()}>
        {busy?'读取中…':items?'刷新资源':error?'重试':'读取最新资源'}</button>
    </div>
    <p className="form-note" role="status">{error ? '暂时无法读取资源，请前往作品页。' :
      items?.length === 0 ? '暂无公开资源' : '点击资源前往鲲站点下载。'}</p>
    {items && <div key={items.length} className="game-resources">{items.map((row,i)=>
      <button type="button" key={i} className="game-row" onClick={()=>open(row.url)}>{row.title} ↗</button>)}</div>}
  </section>;
}
export function GameSites({details}:{details?:GameDetails}) {
  const [error,setError] = useState('');
  function open(url:string) {
    if (!webLink(url)) return;
    setError('');
    void invoke('video_open_reference',{url}).catch(()=>setError('无法打开资料链接。'));
  }
  if (!details) return <p className="utility-copy">暂无站点资料</p>;
  const {ratings,links,kunId} = details;
  const sites = <>
    {ratings.length > 0 && <div className="game-scores">{ratings.map((r,i)=>
      <div key={i}><span>{label(r.site)}</span><strong>{r.score}</strong>
        {r.votes !== null && <small>{r.votes.toLocaleString()} 人评分</small>}</div>)}</div>}
    {links.map(({site,url},i)=>{
      const target = webLink(url);
      return target && <button type="button" className="game-row game-link" key={i} title={url} onClick={()=>open(url)}>
        <span>{label(site)}</span><span>{target.host + target.pathname + target.search}</span>↗</button>;
    })}
  </>;
  return <>
    <GamePages label="站点与资源" pages={[
      ...(hasReferences(details) ? [{title:'评分与链接',body:sites}] : []),
      ...(kunId ? [{title:'在线资源',body:<Resources id={kunId} open={open}/>}] : [])]}/>
    {error && <p role="alert">{error}</p>}
  </>;
}
