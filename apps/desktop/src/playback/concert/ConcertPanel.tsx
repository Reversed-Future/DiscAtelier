import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { invoke } from '../../invoke';
import { errorMessage } from '../../library/gateway';
import { Icon } from '../../ui/Icon';
import { SwitchPane } from '../../ui/SwitchPane';
import { time, type Snapshot } from '../gateway';
import { atTime, concertKey, editedSet, markRow, parseSet, retimeLine, segments, textFor, type Cue, type Hit, type Sheet } from './timeline';
import { nativeChapters,physicalSet } from './sources';
import { useRecognition } from './useRecognition';
import { useSinging } from './useSinging';
import './concert.css';

function readSheet(key:string):Sheet {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (data && (!data.cues || Array.isArray(data.cues) && data.cues.every((row:Cue)=>
      typeof row?.title === 'string' && (row.start===null || Number.isFinite(row.start))))) return data;
  } catch { /* Storage is optional in isolated webviews. */ }
  return {};
}

export type Timeline = {key:string; rows?:Cue[]; marks:ReturnType<typeof segments>};
export function ConcertPanel({s,open,mode,seek,close,publish}:{
  s:Snapshot; open:boolean; mode:boolean; seek:(seconds:number)=>void; close:()=>void; publish:(value:Timeline)=>void;
}) {
  const key=concertKey(s);
  const [sheet,setSheet]=useState(()=>readSheet(key));
  const enabled=mode || !!sheet.enabled;
  const [chaptersReady,setChaptersReady]=useState(false);
  const [consent,setConsent]=useState(false);
  const [native,setNative]=useState<Cue[]>([]);
  const [draft,setDraft]=useState<string|null>(null);
  const [listId,setListId]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [discs,setDiscs]=useState<Awaited<ReturnType<typeof physicalSet>>>([]);
  const [disc,setDisc]=useState(0);
  const list=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const revision=useRef(0);
  const duration=s.durationSeconds || 0;
  const ready=(enabled || open) && duration>0 && !s.dvdMenu;
  const rows=sheet.cues ?? native;
  const current=atTime(rows,s.positionSeconds);
  const marks=useMemo(()=>enabled ? segments(rows,duration) : [],[enabled,rows,duration]);
  useLayoutEffect(()=>publish({key,marks,rows:enabled ? rows : undefined}),[key,marks,enabled,rows,publish]);
  useEffect(()=>{
    setChaptersReady(false);
    if (!ready) return;
    const controller=new AbortController();
    void nativeChapters(s,controller.signal).then(values=>{
      if (!controller.signal.aborted) setNative(values.filter((v,i)=>v.start!==null && v.start>=0 &&
        v.start<duration && (!i || v.start>values[i-1].start!)));
    }).catch(()=>{if(!controller.signal.aborted) setMessage('未读到原生章节，可手动添加。');})
      .finally(()=>{if(!controller.signal.aborted) setChaptersReady(true);});
    void physicalSet(s).then(pages=>{ if(!controller.signal.aborted) setDiscs(pages); }).catch(()=>{});
    return ()=>controller.abort();
  },[ready,s.sessionId]);
  useEffect(()=>()=>{revision.current++;},[]);
  useLayoutEffect(()=>{
    if (!open || draft!==null || current<0 || !list.current) return;
    const row=list.current.children[current] as HTMLElement | undefined;
    if (row) list.current.scrollTo({top:row.offsetTop-(list.current.clientHeight-row.offsetHeight)/2,
      behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  },[open,current,draft===null]);
  function save(update:Sheet) {
    const value={...sheet,...update};
    setSheet(value);
    setMessage('');
    try {localStorage.setItem(key,JSON.stringify(value));}
    catch {setMessage('本次更改仅在当前播放中生效。');}
  }
  const online=ready && enabled && sheet.online===true && draft===null;
  const singing=online && sheet.singing===true && chaptersReady;
  const {status:analysis,scanning}=useSinging(s,singing,rows,cues=>save({cues}));
  const status=useRecognition(s,online,rows,cues=>save({cues}),scanning);
  useEffect(()=>{if(!open || !online) setConsent(false);},[open,online]);
  const previous=rows.slice(0,Math.max(0,current)).reverse().find(row=>row.start!==null);
  const next=rows.slice(current+1).find(row=>row.start!==null);
  function edit(text:string|null) {
    revision.current++;
    setBusy(false);
    setDraft(text);
    setMessage('');
  }
  function apply() {
    try {
      const cues=editedSet(draft ?? '',duration,rows);
      edit(null);
      save({cues,enabled:mode ? sheet.enabled : true});
    } catch(error) { setMessage(errorMessage(error)); }
  }
  function useTime() {
    if (draft===null) return;
    const point=input.current?.selectionStart ?? draft.length;
    const {text,caret}=retimeLine(draft,point,s.positionSeconds);
    edit(text);
    const ticket=revision.current;
    requestAnimationFrame(()=>{
      if(ticket!==revision.current) return;
      input.current?.focus();input.current?.setSelectionRange(caret,caret);
    });
  }
  async function fetchList() {
    const ticket=++revision.current;
    setBusy(true);
    setMessage('');
    try {
      const songs=await invoke<Hit[]>('concert_playlist',{id:Number(listId)});
      if (ticket!==revision.current) return;
      if (!songs.length) throw Error('歌单中没有可读取的歌曲。');
      edit(songs.map(hit=>hit.title).join('\n'));
    } catch(error) { if(ticket===revision.current) setMessage(errorMessage(error)); }
    finally {if(ticket===revision.current) setBusy(false);}
  }
  const note=consent ? '将日语短句发给网易云，不上传音视频' : message || (draft!==null ? '每行一首，可在曲名前加时间（时:分:秒）' : analysis || status);
  const align=draft!==null && native.length>0 && draft.split(/\r?\n/).filter(t=>t.trim()).length===native.length;
  return <div className="player-drawer concert" inert={!open} aria-label="演出歌单">
    <div className="concert-bar">
      <strong>演出歌单</strong>
      {draft===null && rows.length>1 && <div className="concert-navigation">
        <button className="player-icon-button" title="上一段" aria-label="上一段" disabled={!s.seekable || !previous}
          onClick={()=>previous && seek(previous.start!)}><Icon name="previous"/></button>
        <button className="player-icon-button" title="下一段" aria-label="下一段" disabled={!s.seekable || !next}
          onClick={()=>next && seek(next.start!)}><Icon name="next"/></button>
      </div>}
      <span className="concert-note pane-stack" role="status" title={note}><AnimatePresence initial={false}><SwitchPane key={note}>{note}</SwitchPane></AnimatePresence></span>
      {draft===null ? <>
        {!mode && <button className="text-button" aria-pressed={enabled} onClick={()=>save({enabled:!enabled})}>{enabled?'退出演唱会':'开启演唱会'}</button>}
        <button className="text-button" aria-pressed={enabled && !!sheet.online} title="开启后，在本机生成音频指纹，发送至网易云识曲。按当前视频记住。"
          onClick={()=>save({online:!(enabled && sheet.online),singing:false,enabled:mode ? sheet.enabled : true})}>{enabled && sheet.online?'关闭联网识曲':'启用网易云识曲'}</button>
        {enabled && sheet.online && <button className="text-button" aria-pressed={!!sheet.singing}
          title="本机转写，向网易云发送日语短句。使用已安装的 Whisper 或 Qwen3-ASR，按当前视频记住。"
          onClick={()=>{
            if(!sheet.singing && !consent) return setConsent(true);
            setConsent(false);
            save({singing:!sheet.singing});
          }}>{sheet.singing?'关闭歌词辅助':consent?'确认发送短句':'日语歌词辅助'}</button>}
        {consent ? <button className="text-button" onClick={()=>setConsent(false)}>取消</button>
          : <button className="text-button" onClick={()=>edit(textFor(rows))}>编辑歌单</button>}
      </> : <>
        <button className="text-button" onClick={()=>edit(null)}>取消</button>
        <button className="text-button" disabled={busy} onClick={apply}>保存分段</button>
      </>}
      <button className="player-icon-button" aria-label="关闭歌单" onClick={close}><Icon name="close"/></button>
    </div>
    <div className="pane-stack persistent-pages concert-content">
      <div className="concert-list" ref={list} inert={draft!==null}>
        {rows.map((row,i)=><div className="concert-line" key={row.start===null ? `draft-${i}` : row.start} aria-current={i===current}>
          <button disabled={row.start===null || !s.seekable} onClick={()=>row.start!==null && seek(row.start)}>
            <span>{String(i+1).padStart(2,'0')}</span><span className="concert-title pane-stack"><AnimatePresence initial={false}><SwitchPane key={row.title}><strong>{row.title}</strong></SwitchPane></AnimatePresence></span>
            <span>{row.start===null?'待定位':(row.detected?'≈ ':'')+time(row.start)}</span>
          </button>
          <button className="text-button" disabled={!duration || s.positionSeconds>=duration} onClick={()=>{
            try {save({cues:markRow(rows,i,s.positionSeconds),enabled:mode ? sheet.enabled : true});}
            catch(error){setMessage(errorMessage(error));}
          }}>标记当前时间</button>
        </div>)}
        {!rows.length && <div className="concert-empty">暂无分段，可在「编辑歌单」中导入或粘贴曲目。</div>}
      </div>
      <div inert={draft===null} className="concert-editor">
        <textarea ref={input} aria-label="演出曲目" value={draft??''} onChange={e=>edit(e.target.value)} placeholder="00:00:00 曲目一&#10;00:03:20 曲目二&#10;00:07:10 曲目三" />
        <div className="concert-tools">
          <div><button className="text-button" onClick={useTime}>本行标记当前时间</button>
            <button className="text-button" disabled={!align} title="请核对章节数量和顺序，含开场与 MC" onClick={()=>{
              try {edit(textFor(parseSet(draft!,duration).map((r,i)=>({...r,start:native[i].start}))));}
              catch(error){setMessage(errorMessage(error));}
            }}>按章节对齐</button></div>
          <div><input className="text-input" aria-label="网易云歌单 ID" placeholder="网易云歌单 ID" value={listId}
            onChange={e=>{setListId(e.target.value);revision.current++;setBusy(false);}}/>
            <button className="text-button" disabled={busy || !/^[1-9]\d*$/.test(listId) || !Number.isSafeInteger(Number(listId))} onClick={()=>void fetchList()}>{busy?'读取中…':'导入歌单'}</button></div>
          <div>{discs.length>1 && <button className="text-button" onClick={()=>setDisc((disc+1)%discs.length)}>{discs[disc]?.name} ›</button>}
            {discs[disc] && <button className="text-button" onClick={()=>edit(textFor(discs[disc].rows))}>导入收藏曲目</button>}
            <button className="text-button" onClick={()=>{edit(null);save({cues:undefined});}}>恢复原始章节</button></div>
        </div>
      </div>
    </div>
  </div>;
}
