import { MusicSections } from './musicSections.ts';
import { extendSpeech, mayDetectMc, recordMc, windowSeconds, type SpeechRun } from './interlude.ts';
import { atTime, type Cue, type Hit } from './timeline.ts';

export type Feature = {level:number; steady:boolean; talking:boolean};

// Keep the same boundaries across decoder batches. Do not use playlist order to infer titles.
export class AudioSections {
  private music=new MusicSections();
  private speech?:SpeechRun;
  rows:Cue[]=[];
  append(start:number,features:Feature[]) {
    for (const [i,frame] of features.entries()) {
      const now=start+(i+1)*windowSeconds;
      this.music.observe(now,frame);
      const classify=mayDetectMc(this.rows,atTime(this.rows,now));
      if (!classify || (this.speech && now-this.speech.last>7.5)) this.speech=undefined;
      if (classify && frame.talking) this.speech=extendSpeech(this.speech,now);
      const next=this.speech && this.speech.count>=3 ? recordMc(this.rows,this.speech) : this.music.split(this.rows,now);
      if (next!==this.rows) {
        this.rows=next;
        this.music.reset();
        this.speech=undefined;
      }
    }
  }
}

export function needsTitle(row:Cue) {
  return row.start!==null && !row.mc && !row.songId && (row.unnamed || row.detected && row.untitled);
}

// Fill holes around existing detections. Never shift chapters, saved titles or manual timings.
export function mergeSections(rows:Cue[], scanned:Cue[]) {
  if (rows.some(r=>!r.detected || r.start===null)) return rows;
  const additions=scanned.filter(r=>!rows.some(old=>Math.abs(old.start!-r.start!)<20));
  if (!additions.length) return rows;
  return [...rows,...additions.slice(0,500-rows.length)].sort((a,b)=>a.start!-b.start!);
}

// Never include recognized text in a persisted sheet.
export const singingSamples=new WeakMap<Cue,{track:number|null; parts:NonNullable<Hit['samples']>}>();
export function applyTitle(rows:Cue[],target:Cue,hit:Hit,track:number|null=null) {
  if (!rows.includes(target) || !needsTitle(target)) return rows;
  const named={title:hit.title,songId:hit.id,start:target.start,detected:target.detected};
  if(hit.samples?.length) singingSamples.set(named,{track,parts:hit.samples});
  return rows.map(row=>row===target ? named : row);
}
