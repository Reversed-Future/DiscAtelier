import { useEffect, useRef, useState } from 'react';
import { invoke } from '../../invoke';
import { errorMessage } from '../../library/gateway';
import type { Snapshot } from '../gateway';
import { atTime, recordHit, type Cue, type Hit } from './timeline';
import { extendSpeech, mayDetectMc, recordMc, windowSeconds, type SpeechRun } from './interlude';
import { MusicSections } from './musicSections';

type Sample = { talking:boolean; steady:boolean; level:number; hits:Hit[]|null };

export function useRecognition(s:Snapshot, online:boolean, rows:Cue[], save:(rows:Cue[])=>void, scanning=false) {
  const [status,setStatus] = useState('');
  const latest = useRef({s,rows,save,scanning});
  latest.current = {s,rows,save,scanning};
  const session = s.sessionId;
  const ready = online && s.phase === 'playing' && !s.paused && !s.seeking && !s.dvdMenu && s.rate === 1;
  useEffect(()=>{
    if (!ready) return;
    let stopped=false, busy=false, next=0, nextLookup=0, serial=0;
    let speech:SpeechRun|undefined;
    const music=new MusicSections();
    let lastRows=latest.current.rows;
    let previous: { id:number; first:number; at:number } | undefined;
    let last=latest.current.s.positionSeconds;
    const match = (enabled:boolean, classify=false, lookup=false) =>
      invoke<Sample|null>('concert_match',{session,enabled,classify,lookup});
    setStatus('正在采样…');
    async function poll() {
      const {s,rows} = latest.current;
      const now = s.positionSeconds;
      if (lastRows!==rows) {
        music.reset();
        speech=undefined;
        previous=undefined;
        lastRows=rows;
      }
      if (now < last-1 || now > last+3) {
        music.reset();
        serial++;
        previous=undefined;
        speech=undefined;
        next=nextLookup=0;
        setStatus('正在采样…');
      }
      last=now;
      if (busy || now < next) return;
      const index=atTime(rows,now);
      const active=rows[index];
      const known = active && !active.detected && active.start !== null && !active.unnamed;
      if (known && rows.every(r=>r.start !== null)) {
        setStatus('已使用歌单时间');
        previous=undefined;
        speech=undefined;
        return;
      }
      // Observe speech locally between normal requests. The third window
      // must be checked against the music service before inserting an MC.
      const classify=mayDetectMc(rows,index);
      const lookup=now>=nextLookup || (classify && (speech?.count ?? 0)>=2);
      if (!classify && !lookup && rows.some(r=>!r.detected)) return;
      const ticket=serial;
      busy=true;
      try {
        const sample=await match(true,classify,lookup);
        if (stopped || serial!==ticket || latest.current.rows!==rows || Math.abs(latest.current.s.positionSeconds-now)>8 ||
            atTime(latest.current.rows,latest.current.s.positionSeconds)!==index) return;
        if (!sample) {
          music.reset();
          previous=undefined;
          speech=undefined;
          setStatus('等待有效音频…');
          return;
        }
        const {hits,talking}=sample;
        next=now+windowSeconds;
        music.observe(now,sample);
        if (!classify || hits?.length || (speech && now-speech.last>7.5)) speech=undefined;
        if (classify && talking && !hits?.length) speech=extendSpeech(speech,now);
        if (!hits?.length && latest.current.scanning) {
          previous=undefined;
          speech=undefined;
          if(hits) nextLookup=now+6;
          setStatus('');
          return;
        }
        if (!hits?.length) {
          previous=undefined;
          if (hits) nextLookup=now+6;
          if (hits && speech && speech.count>=3) {
            const updated=recordMc(rows,speech);
            speech=undefined;
            if (updated!==rows) {
              latest.current.save(updated);
              nextLookup=next;
              setStatus('识别到 · MC');
              return;
            }
          }
          const updated=music.split(rows,now);
          if (updated!==rows) {
            latest.current.save(updated);
            nextLookup=next;
            setStatus('已检测到音乐');
          } else if (hits) setStatus(active?.mc ? 'MC' : active?.songId ? '已识别 · '+active.title : '未匹配，稍后重试');
          return;
        }
        const titles=new Set(latest.current.rows.map(row=>row.title));
        const hit=hits.find(h=>titles.has(h.title)) ?? hits[0];
        nextLookup=next;
        // A short intro sting at the start of a video is not a full song.
        if (now>=12 && previous?.id===hit.id && now-previous.at<=12 && now-previous.at>=windowSeconds) {
          const current=latest.current.rows;
          if (atTime(current,previous.first) === atTime(current,now)) {
            const updated=recordHit(current,hit,active?.untitled && active.start!==null ? active.start : previous.first);
            if (updated!==current) latest.current.save(updated);
          }
          setStatus('识别到 · '+hit.title);
          previous=undefined;
          nextLookup=now+15;
        } else {
          previous={id:hit.id,first:previous?.id===hit.id && now<12 ? previous.first : Math.max(0,Math.floor(now-windowSeconds)),at:now};
          setStatus('正在核对 · '+hit.title);
        }
      } catch (error) {
        if (!stopped && ticket===serial) {
          previous=undefined; speech=undefined; next=nextLookup=now+30; setStatus(errorMessage(error));
        }
      } finally { busy=false; }
    }
    void poll();
    const timer=window.setInterval(()=>void poll(),750);
    return ()=>{ stopped=true; clearInterval(timer); void match(false).catch(()=>{}); };
  },[ready,session,s.selectedAudio]);
  return !online ? '' : ready ? status : s.rate!==1 ? '原速播放时识曲' : '识曲已暂停';
}
