import type { SmartCaptions } from './concert/useConcertLyrics';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { LyricOffset } from './LyricOffset';
import { useLineTranslation } from './useLineTranslation';
import { usePairedCaption } from './usePairedCaption';
import { invoke } from '../invoke';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../library/gateway';
import { Select } from '../ui/Select';
import { useSubtitleClock } from './useSubtitleClock';
import { CaptionLines } from './VideoCaptionOverlay';
import { defaultAppearance, type CaptionAppearance } from './captionAppearance';
import type { Snapshot } from './gateway';
import { playback } from './gateway';
import { fileTextAt, parseSubtitleFile, type FileCue } from './subtitleFile';

import type { LiveJob, SubtitleMode as Mode, SubtitleSession } from './useSubtitleSession';
type Language = { tag: string; name: string };
let captureQueue = Promise.resolve();
function capture(session:string, mode:string) {
  const request = captureQueue.then(() => invoke<void>('subtitle_capture_mode', { session, mode }));
  captureQueue = request.catch(() => {});
  return request;
}

export function DiscSubtitlePanel({s,open,localAI,setLocalAI,onError,memory,concert,smart}: {
  concert:boolean; smart?:SmartCaptions;
  memory?: SubtitleSession;
  s:Snapshot;open:boolean;localAI:boolean;setLocalAI(on:boolean,automatic?:boolean):void;onError(message:string):void;
}) {
  const session=s.sessionId, local=s.source.mediaToken==='local-video';
  const [mode,setMode]=useState<Mode>(memory?.mode ?? 'native'), [busy,setBusy]=useState(false);
  const [languages,setLanguages]=useState<Language[]>([]), [language,setLanguage]=useState(memory?.language ?? '');
  const [appearance,setAppearance]=useState<CaptionAppearance>(defaultAppearance);
  const [override,setOverride]=useState<boolean|undefined>(memory?.override), [lines,setLines]=useState('');
  const [bilingualJob,setBilingualJob]=useState<string>();
  const translate=override ?? (mode==='listen' && !!bilingualJob);
  const translationOverride=useRef(override);
  translationOverride.current=override;
  const [file,setFile]=useState<{name:string;cues:FileCue[]}|undefined>(memory?.file), [notice,setNotice]=useState('');
  useLayoutEffect(()=>{
    if(memory) Object.assign(memory,{mode,file,override,language,leaving:false});
  },[memory,mode,file,override,language]);
  const [selected,setSelected]=useState<number | undefined>();
  const input=useRef<HTMLInputElement>(null), latest=useRef(s);
  latest.current=s;
  const lyrics=useRef(smart);
  lyrics.current=smart;
  const verse=mode==='listen' && !s.seeking ? smart?.at(s.positionSeconds) : undefined;
  const inSong=!!verse;
  useLayoutEffect(()=>{
    if(inSong){ liveRevision.current++; setLines(''); }
  },[inSong]);
  const opticalActive=mode==='styled' || mode==='listen';
  const nativeId=selected ?? s.selectedSubtitle ?? -1;
  const [epoch,setEpoch]=useState(0);
  const liveRevision=useRef(0);
  const prev=useRef(s.positionSeconds);
  useEffect(() => { setSelected(undefined); }, [s.dvdTitle, s.selectedSubtitle]);
  useEffect(() => {
    if(!languages.length || mode==='listen' || (mode==='styled' && language)) return;
    const track=s.subtitleTracks?.find(t=>t.id===nativeId);
    const iso:Record<string,string>={eng:'en',jpn:'ja',zho:'zh',chi:'zh',kor:'ko',fra:'fr',fre:'fr',deu:'de',ger:'de',spa:'es'};
    const primary=track && (iso[track.language] ?? track.language.split('-')[0]);
    const match=languages.find(l=>l.tag.split('-')[0]===primary);
    setLanguage(match?.tag ?? '');
  },[nativeId,languages,s.dvdTitle]);
  useEffect(() => {
    if (s.seeking || Math.abs(prev.current-s.positionSeconds)>3) {
      if (mode==='listen') {
        // The VLC tap flushes on seek. Keep the resident model, drop old paints.
        liveRevision.current++;
        setLines('');
      } else if(mode==='styled') setEpoch(n=>n+1);
    }
    prev.current=s.positionSeconds;
  },[s.positionSeconds,s.seeking,mode]);
  useEffect(()=>{
    let alive=true;
    void invoke<{preferences:{appearance:CaptionAppearance}}>('subtitle_settings').then(v=>{if(alive)setAppearance(v.preferences.appearance)}).catch(e=>{if(alive)onError(errorMessage(e))});
    void invoke<Language[]>('subtitle_ocr_languages').then(v=>{if(alive)setLanguages(v)}).catch(e=>{if(alive)setNotice(errorMessage(e))});
    return ()=>{alive=false};
  },[local,session,onError]);
  useEffect(()=>{
    if(!opticalActive) return;
    let alive=true, timer:ReturnType<typeof setTimeout>, job='', previous=0;
    let liveJob:LiveJob|undefined, suspended=false;
    setLines(''); setNotice(''); setBilingualJob(undefined);
    async function tick(){
      if(!alive) return;
      try {
        if(mode==='styled') {
          const f=await invoke<{version:number;text:string}>('subtitle_disc_frame',{session,previous,language});
          if(alive && f.version!==previous){ previous=f.version; setLines(f.text); }
        } else if(job && !latest.current.paused && !latest.current.seeking){
          const now=latest.current.positionSeconds;
          const skip=!!lyrics.current?.at(now);
          if(skip!==suspended){
            suspended=skip;
            await capture(session,skip?'off':'listen');
          }
          if(!alive) return;
          if(skip){ timer=setTimeout(()=>void tick(),150); return; }
          const revision=liveRevision.current;
          const text=await invoke<string|null>('subtitle_live_dialogue',{id:job,
            completeOnly:translationOverride.current ?? liveJob?.bilingual ?? false});
          if(alive && revision===liveRevision.current && !latest.current.seeking && text!==null) {
            if(text) lyrics.current?.observe([{text,start:Math.max(0,now-3),end:now,coarse:true}]);
            setLines(text);
          }
        }
        if(alive) timer=setTimeout(()=>void tick(),150);
      } catch(e){if(alive){setNotice(errorMessage(e));setLines('');setMode('native');}}
    }
    async function start(){
      if(mode==='listen'){
        const v=memory?.take(s.selectedAudio) ?? await invoke<LiveJob>('subtitle_start',{session,trackId:s.selectedAudio});
        liveJob=v; job=v.id;
        if(!alive){await invoke('subtitle_stop',{id:job});return}
        if(v.bilingual) setBilingualJob(job);
        setNotice(v.notice);
      }
      if(!alive) return;
      await capture(session,mode);
      if(alive) void tick();
    }
    void start().catch(e=>{if(alive){setNotice(errorMessage(e));setMode('native')}});
    return ()=>{
      alive=false; clearTimeout(timer);
      void capture(session,'off').catch(()=>{});
      if(liveJob && memory?.leaving) memory.park(liveJob,s.selectedAudio);
      else if(job) void invoke('subtitle_stop',{id:job}).catch(()=>{});
    };
  },[mode,opticalActive,session,language,s.selectedAudio,nativeId,epoch,s.dvdTitle,memory]);
  const fileTime = useSubtitleClock(s, local && mode === 'file' && !!file);
  const original = mode === 'file' && file && fileTime !== null ? fileTextAt(file.cues, fileTime) : opticalActive ? lines : '';
  // A paused disc does not supply new PCM. Repaint the last visible line
  // without sending it to a translation service again.
  const [savedFrame,setSavedFrame]=useState(memory?.frame);
  const restored=mode==='listen' && s.paused && !s.seeking && !lines && savedFrame
    && savedFrame.track===s.selectedAudio && savedFrame.title===s.dvdTitle
    && Math.abs(savedFrame.position-s.positionSeconds)<1 ? savedFrame : undefined;
  const sourceText=s.seeking ? '' : verse?.text ?? restored?.source ?? original;
  const supplied=verse ? verse.translation : restored?.translation;
  const bilingual=!!supplied || translate;
  const nextLine=mode==='listen' && translate && !s.seeking ? smart?.preview(s.positionSeconds) : undefined;
  const translation=useLineTranslation(session, bilingual && !supplied ? sourceText : '', mode==='listen' ? bilingualJob : undefined,
    nextLine && !nextLine.translation ? nextLine.text : '');
  const scope=JSON.stringify([session,mode,s.selectedAudio,s.dvdTitle,nativeId,epoch,inSong,liveRevision.current]);
  const frame=usePairedCaption(scope,sourceText,bilingual,supplied || translation?.text,
    !!translation?.error,mode==='listen');
  useLayoutEffect(()=>{
    if(!memory) return;
    if(!restored && savedFrame) setSavedFrame(undefined);
    memory.frame=inSong ? undefined : mode==='listen' && frame ? {
      source:frame.source,translation:frame.translation,position:s.positionSeconds,track:s.selectedAudio,title:s.dvdTitle,
    } : restored;
  },[memory,restored,savedFrame,mode,frame,inSong,s.positionSeconds,s.selectedAudio,s.dvdTitle]);
  async function switchTrack(id:number,next:Mode,automatic=false) {
    setBusy(true);setNotice('');
    try{
      if(id!==(s.selectedSubtitle??-1) || next==='native') await playback.control(session,{action:'subtitle',id});
      if(id!==nativeId || next!==mode || automatic!==!!smart) setOverride(undefined);
      const localListen=local && next==='listen';
      setLocalAI(localListen,automatic);setSelected(id);setMode(localListen?'native':next);setLines('');
    }catch(e){setNotice(errorMessage(e))}
    finally{setBusy(false)}
  }
  async function loadFile(f?:File){
    if(!f)return;
    setBusy(true);
    try{
      if(f.size>8*1024*1024) throw new Error('请选择 8 MiB 以内的字幕文件。');
      const cues=parseSubtitleFile(new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()));
      if(!cues.length) throw new Error('没有读到字幕，请选择 UTF-8 编码的 SRT 或 WebVTT 文件。');
      if(s.selectedSubtitle!=null) await playback.control(session,{action:'subtitle',id:-1});
      setOverride(undefined);setFile({name:f.name,cues});setSelected(-1);setLocalAI(false);setMode('file');setNotice('');
    }catch(e){setNotice(errorMessage(e))}
    finally{setBusy(false)}
  }
  const tracks=s.subtitleTracks??[];
  const listening=localAI || mode==='listen';
  const showLyrics=smart && listening && !s.seeking && !!smart.at(s.positionSeconds);
  const source=listening?(smart?'smart':'listen'):mode==='file'?'file':String(nativeId);
  const trackOptions=[
    {id:'-1',label:'关闭字幕'},
    ...tracks.map(t=>({id:String(t.id),label:[t.title || '字幕轨 '+t.id,t.language].filter(Boolean).join(' · ')})),
    ...(s.selectedAudio!=null || listening ? [{id:'listen',label:'AI 听译'}] : []),
    ...(concert && (s.selectedAudio!=null || listening) ? [{id:'smart',label:'演唱会智能字幕'}] : []),
    ...(file ? [{id:'file',label:'外挂字幕'}] : []),
  ];
  function chooseSource(value:string){
    if(value===source)return;
    if(value==='smart') void switchTrack(-1,'listen',true);
    else if(value==='listen' || value==='file')void switchTrack(-1,value);
    else void switchTrack(Number(value),'native');
  }
  return <>
    {(mode==='file'||opticalActive) && <CaptionLines source={frame?.source ?? ''} translation={frame?.translation} appearance={appearance} onError={onError}/>}
    <section className="disc-subtitle-panel player-drawer" inert={!open} aria-label="字幕来源">
      <div><strong>字幕来源</strong><Select label="字幕来源" value={source} options={trackOptions} disabled={busy} onChange={chooseSource}/>
        <button type="button" className="solid-button" disabled={busy} onClick={()=>input.current?.click()}>打开外挂字幕</button>
        {listening && smart && <>
          <span className="pane-stack" style={{width:'6em'}} role="status"><AnimatePresence initial={false}>
            <SwitchPane key={showLyrics?'lyrics':'dialogue'}>{showLyrics?'网易云歌词':'AI 听译'}</SwitchPane>
          </AnimatePresence></span>
          {smart.offset && <LyricOffset {...smart.offset}/>}
        </>}
        <input hidden ref={input} type="file" accept=".srt,.vtt" onChange={e=>{void loadFile(e.target.files?.[0]);e.target.value=''}}/>
        {mode==='file' && <span className="subtitle-filename">{file?.name}</span>}
        {nativeId>=0 && !listening && mode!=='file' && <>
          <Select label="文字识别语言" placement="below" value={language} options={[{id:'',label:'图形字幕识别语言'},...languages.map(l=>({id:l.tag,label:l.name}))]} onChange={setLanguage}/>
          <button className="text-button" aria-pressed={mode==='styled'} disabled={busy} onClick={()=>void switchTrack(nativeId,mode==='styled'?'native':'styled')}>{mode==='styled'?'恢复原盘样式':'使用应用字幕样式'}</button>
        </>}
      </div>
      {(mode==='file'||opticalActive) && <label><input type="checkbox" checked={translate} onChange={e=>setOverride(e.target.checked)}/> 将字幕文字发送至所选翻译服务，翻译为简体中文</label>}
      {(notice || translation?.error) && <p role="status">{translation?.error || notice}</p>}
      {nativeId>=0 && !listening && mode!=='file' && !languages.length && <p>图形字幕重排需要在 Windows 语言设置中安装对应的文字识别组件。</p>}
    </section>
  </>;
}
