import { useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '../../invoke';
import { errorMessage } from '../../library/gateway';
import type { Snapshot } from '../gateway';
import { AudioSections, applyTitle, mergeSections, needsTitle, type Feature } from './audioSections';
import { atTime, type Cue, type Hit } from './timeline';

export function useSinging(s:Snapshot, enabled:boolean, rows:Cue[], save:(rows:Cue[])=>void) {
  const latest=useRef({s,rows,save});
  latest.current={s,rows,save};
  const [status,setStatus]=useState('');
  const [scanning,setScanning]=useState(false);
  const session=s.sessionId, trackId=s.selectedAudio;
  const local=s.source.mediaToken==='local-video';
  const duration=Math.ceil(s.durationSeconds || 0);
  const active=enabled && trackId!=null && (local
    ? s.phase==='playing' || s.phase==='paused' || s.phase==='buffering'
    : s.phase==='playing' && !s.paused && !s.seeking && s.rate===1);

  useLayoutEffect(()=>{
    setStatus('');
    setScanning(false);
    if (!active) return;
    let stopped=false, id='', timer:number|undefined;
    const cancel=()=>{
      if (id) void invoke('concert_cancel',{id}).catch(()=>{});
      id='';
    };
    const update=(next:Cue[])=>{
      if (stopped || next===latest.current.rows) return;
      latest.current.rows=next;
      latest.current.save(next);
    };
    async function scan() {
      const sections=new AudioSections();
      if (latest.current.rows.every(r=>r.detected && r.start!==null)) {
        setScanning(true);
        for(let start=0;start+3<=duration && !stopped;start+=120){
          setStatus('分析分段 · '+Math.floor(start/duration*100)+'%');
          const features=await invoke<Feature[]>('concert_scan',{id,start});
          if (stopped) return;
          sections.append(start,features);
        }
        update(mergeSections(latest.current.rows,sections.rows));
        setScanning(false);
      }
      const pending=latest.current.rows.filter(needsTitle);
      // Prioritize the currently playing section, then work forward and wrap.
      const now=latest.current.s.positionSeconds;
      const first=atTime(pending,now);
      if (first>0) pending.push(...pending.splice(0,first));
      for (const [i,target] of pending.entries()){
        if(stopped) return;
        const current=latest.current.rows;
        const index=current.indexOf(target);
        if(index<0 || !needsTitle(target)) continue;
        // An earlier live pass can have a slightly different polling phase.
        // Use the decoder's onset for ASR while preserving the displayed timestamp.
        const onset=sections.rows.find(r=>r.untitled && Math.abs(r.start!-target.start!)<20);
        const start=Math.floor(onset?.start ?? target.start!)+1;
        const end=Math.floor(current.slice(index+1).find(r=>r.start!==null)?.start ?? duration);
        if (end-start<28) continue;
        setStatus('识别歌名 · '+(i+1)+' / '+pending.length);
        const hit=await invoke<Hit|null>('concert_identify',{id,start,end});
        if (stopped) return;
        const updated=latest.current.rows;
        const at=updated.indexOf(target);
        const boundary=updated.slice(at+1).find(r=>r.start!==null)?.start ?? duration;
        if (hit && at>=0 && Math.floor(boundary)===end) update(applyTitle(updated,target,hit,trackId));
      }
      const confirmed=latest.current.rows.filter(r=>r.songId).length;
      if(!stopped) setStatus(latest.current.rows.some(needsTitle)?'部分曲目未确认':confirmed?'已确认 '+confirmed+' 首':'');
    }
    async function listen(){
      if(stopped) return;
      const {rows,s}=latest.current;
      const target=rows[atTime(rows,s.positionSeconds)];
      if(target && needsTitle(target)){
        const hit=await invoke<Hit|null>('concert_identify',{id,start:Math.floor(target.start!),end:Math.floor(s.positionSeconds)});
        if(stopped) return;
        if(hit && latest.current.rows[atTime(latest.current.rows,latest.current.s.positionSeconds)]===target)
          update(applyTitle(latest.current.rows,target,hit,trackId));
      }
      timer=window.setTimeout(()=>void listen().catch(failed),750);
    }
    function failed(error:unknown){
      if(!stopped) {setStatus(errorMessage(error));setScanning(false);}
      cancel();
    }
    async function begin(){
      id=await invoke<string>('concert_begin',{session,trackId});
      if(stopped) return cancel();
      if(local) {
        try {await scan();} finally {cancel();}
      } else await listen();
    }
    void begin().catch(failed);
    return ()=>{stopped=true;window.clearTimeout(timer);cancel();};
  },[active,session,trackId,local,duration]);
  return {scanning,status:enabled && trackId==null ? '等待音轨…' : status};
}
