import { windowSeconds } from './interlude.ts';
import { atTime, type Cue } from './timeline.ts';

type Level = {level:number; steady:boolean};
type Frame = Level & {start:number};

// A sustained, fairly even level can locate a performance without naming it.
// Never assign a title by position in a set list.
export class MusicSections {
  private frames:Frame[]=[];
  reset() { this.frames=[]; }

  observe(now:number, level:Level) {
    const start=Math.max(0,now-windowSeconds);
    const last=this.frames.at(-1);
    if (last && (start-last.start<windowSeconds || start-last.start>windowSeconds+1.5)) this.reset();
    this.frames.push({level:level.level,steady:level.steady,start});
    if (this.frames.length>16) this.frames.shift();
  }

  split(rows:Cue[], now:number):Cue[] {
    if (rows.length>=500 || rows.some(r=>!r.detected || r.start===null)) return rows;
    const index=atTime(rows,now);
    if (index!==rows.length-1) return rows;
    const active=rows[index];
    const tail=this.frames.slice(-6);
    if (tail.length<6) return rows;
    const steady=tail.filter(f=>f.steady && f.level>=54);
    if (steady.length<5 || tail[0]!==steady[0]) return rows;
    const pre=this.frames.slice(0,-6);
    const level=steady.reduce((sum,f)=>sum+f.level,0)/steady.length;
    if (tail.some(f=>f.level<level-9)) return rows;
    let onset=tail[0].start;
    // A hard cut can put silence and the start of the next song in one window.
    const edge=pre.at(-1);
    const hardCut=pre.length>=3 && edge && !edge.steady && edge.level>=level-7 &&
      pre.slice(-3,-1).every(f=>f.level<level-20);
    if (hardCut) onset=edge.start;
    if (active && !active.mc) {
      // A gap followed by a clear recovery. Don't split on a single drum break.
      if (tail[0].start-active.start!<60 || pre.length<6) return rows;
      const gap=pre.slice(-2);
      const recovery=gap.every(f=>f.level<level-7) &&
        gap.some(f=>f.level<level-12 || !f.steady);
      // At slower poll intervals a fade may leave only one fully quiet window.
      // Require a preceding steady passage and a measurable falling edge.
      const fade=!gap[0].steady && gap[1].level<level-12 &&
        pre.slice(-6,-2).every(f=>f.steady && f.level>gap[0].level+4);
      if (!hardCut && !recovery && !fade) return rows;
    }
    const start=Math.floor(onset);
    if (active && start<=active.start!) return rows;
    return [...rows,{title:'未识别曲目',start,detected:true,untitled:true}];
  }
}
