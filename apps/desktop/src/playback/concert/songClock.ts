import { alignLyrics, indexLyrics, type Point, type Sample, type Verse } from './alignment.ts';
import type { LyricLine } from '../lyrics';

export class SongClock {
  private readonly match: ReturnType<typeof indexLyrics>;
  private readonly points:Point[]=[];
  private readonly seen=new Set<string>();
  private verses:Verse[]=[];
  private readonly lines:LyricLine[];
  private readonly origin:number;
  private readonly limit:number;

  constructor(lines:LyricLine[],origin:number,limit:number) {
    this.lines=lines;
    this.match=indexLyrics(lines);
    this.origin=origin;
    this.limit=limit;
  }

  observe(parts:Sample[]) {
    const before=this.points.length;
    for(const part of parts){
      const mid=(part.start+part.end)/2;
      if(mid<this.origin || mid>=this.limit || part.end<=part.start || !part.text) continue;
      const key=JSON.stringify([part.start,part.end,part.text]);
      if(this.seen.has(key) || this.seen.size>=800) continue;
      this.seen.add(key);
      this.points.push(...this.match(part,this.origin));
    }
    if(this.points.length===before) return false;
    this.verses=alignLyrics(this.lines,this.points,this.origin,this.limit);
    return true;
  }

  at(time:number,delay=0) {
    if(time<this.origin || time>=this.limit) return;
    let index=this.verses.length-1;
    while(index>=0 && this.verses[index].start>time-delay) index--;
    const verse=this.verses[index];
    if(verse && time-delay<verse.end) return verse;
  }

  covers(start:number,end:number,delay=0) {
    if(start<this.origin || end>this.limit) return false;
    let cursor=start;
    for(const verse of this.verses){
      if(verse.end+delay<=cursor) continue;
      if(verse.start+delay>cursor+0.4) return false;
      cursor=verse.end+delay;
      if(cursor>=end) return true;
    }
    return false;
  }
}
