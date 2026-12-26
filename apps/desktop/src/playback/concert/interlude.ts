import { atTime, type Cue } from './timeline.ts';

export const windowSeconds = 3;
export interface SpeechRun { first:number; last:number; count:number; skipped?:boolean }

// Only bridge adjacent, non-overlapping audio windows on the media clock.
export function extendSpeech(run:SpeechRun|undefined, now:number):SpeechRun {
  const gap=now-(run?.last ?? now);
  if (run && gap>=windowSeconds && gap<=windowSeconds+1.5) {
    return {...run,last:now,count:run.count+1};
  }
  // Allow one short break for applause or a breath, never a second skip.
  if (run && !run.skipped && gap>=2*windowSeconds && gap<=2*windowSeconds+1.5) {
    return {...run,last:now,count:run.count+1,skipped:true};
  }
  return {first:Math.max(0,now-windowSeconds),last:now,count:1};
}

export function mayDetectMc(rows:Cue[], index:number) {
  const active=rows[index], next=rows[index+1];
  if (active?.mc || active?.title==='MC') return false;
  if (next?.title==='MC' && next.start===null) return true;
  if (active?.unnamed) return index>0 && !!rows[index-1].songId;
  return !!active?.detected && !!(active.songId || active.untitled) && rows.length<500 &&
    (!next || next.start===null || next.detected===true);
}

// A verified song takes precedence. Keep existing timestamps and manual labels.
export function recordMc(rows:Cue[], run:SpeechRun):Cue[] {
  const index=atTime(rows,run.last);
  if (run.count<3 || atTime(rows,run.first)!==index || !mayDetectMc(rows,index)) return rows;
  const active=rows[index], next=rows[index+1];
  const start=Math.floor(run.first*1000)/1000;
  if (active?.unnamed) {
    return rows.map((row,i)=>i===index ? {...row,title:'MC',unnamed:false,mc:true} : row);
  }
  if (active && start<=active.start!) return rows;
  const cue:Cue={title:'MC',start,detected:true,mc:true};
  if (next?.title==='MC' && next.start===null) {
    return rows.map((row,i)=>i===index+1 ? cue : row);
  }
  return [...rows.slice(0,index+1),cue,...rows.slice(index+1)];
}
