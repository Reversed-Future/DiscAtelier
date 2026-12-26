import { useEffect, useMemo, useReducer } from 'react';
import type { Snapshot } from '../gateway';
import { lyricLines } from '../lyrics';
import { useLyricOffset } from '../LyricOffset';
import { WINDOW, blockAt } from '../subtitleWindow';
import { cloudLyrics } from '../useLyrics';
import { singingSamples } from './audioSections';
import { SongClock } from './songClock';
import type { Sample } from './alignment';
import { atTime, type Cue } from './timeline';

export type SmartCaptions = NonNullable<ReturnType<typeof useConcertLyrics>>;

export function useConcertLyrics(s:Snapshot|null, key:string, rows?:Cue[]) {
  const position=s?.positionSeconds ?? 0;
  const track=s?.selectedAudio ?? null;
  const current=rows?.[atTime(rows,position)];
  const song=current && !current.mc && current.songId ? current : undefined;
  const offset=useLyricOffset(song ? 'concert.offset.'+JSON.stringify([key,song.start,song.songId]) : 'session:concert');
  const [,refresh]=useReducer(x=>x+1,0);
  const library=useMemo(()=>new WeakMap<Cue,{end:number; clock:SongClock}>(),[key,track,s?.sessionId]);
  const duration=s?.durationSeconds || Infinity;
  // Bound work to the current section and the local recognition lookahead.
  const windowStart=blockAt(position);
  useEffect(()=>{
    if(!rows) return;
    let disposed=false;
    async function load(row:Cue,end:number){
      if(!row.songId || row.mc || row.start===null || library.get(row)?.end===end) return;
      try {
        const data=await cloudLyrics(row.songId);
        if(disposed) return;
        const clock=new SongClock(lyricLines(data).lines,row.start,end);
        const samples=singingSamples.get(row);
        if(samples && samples.track===track) clock.observe(samples.parts);
        library.set(row,{end,clock});
        refresh();
      } catch { /* No timed lyrics or network. Keep listening, retry next window. */ }
    }
    const timed=rows.filter(row=>row.start!==null);
    timed.forEach((row,i)=>{
      const end=timed[i+1]?.start ?? duration;
      if(end>windowStart && row.start!<windowStart+5*WINDOW) void load(row,end);
    });
    return ()=>{disposed=true;};
  },[rows,windowStart,library,duration,track]);
  if(!rows) return;
  function lookup(time:number) {
    if(!rows) return;
    const row=rows[atTime(rows,time)];
    const entry=library.get(row);
    if(!entry || row.mc) return;
    return {clock:entry.clock,delay:row===song ? offset.offsetMs/1000 : 0};
  }
  return {
    offset:song ? offset : undefined,
    at(time:number){
      const entry=lookup(time);
      return entry?.clock.at(time,entry.delay);
    },
    preview(time:number){
      const entry=lookup(time);
      if(entry && rows[atTime(rows,time)]===rows[atTime(rows,time+3)])
        return entry.clock.at(time+3,entry.delay);
    },
    covers(start:number,end:number){
      const entry=lookup(start);
      return !!entry && rows[atTime(rows,start)]===rows[atTime(rows,end-0.001)]
        && entry.clock.covers(start,end,entry.delay);
    },
    observe(parts:Sample[]){
      const groups=new Map<SongClock,Sample[]>();
      for(const part of parts){
        const clock=lookup((part.start+part.end)/2)?.clock;
        if(!clock) continue;
        const group=groups.get(clock) ?? [];
        group.push(part);
        groups.set(clock,group);
      }
      for(const [clock,group] of groups) if(clock.observe(group)) refresh();
    }
  };
}
