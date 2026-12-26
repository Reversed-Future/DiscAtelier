import type { LyricLine } from '../lyrics';

export type Sample = { text:string; start:number; end:number; coarse?:boolean };
export type Point = { index:number; time:number; delta:number; score:number };
export type Verse = { start:number; end:number; text:string; translation:string };

function normalize(text:string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^一-龯々ぁ-ゖァ-ヺー\p{L}\p{N}]/gu,'');
}

// Locate distinctive fragments within a sung line. Never compare the translation.
export function indexLyrics(lines:LyricLine[]) {
  const keys=lines.map(line=>normalize(line.text));
  const grams=new Map<string,number[]>();
  keys.forEach((key,i)=>{
    for(let j=0;j+4<=key.length;j++){
      const gram=key.slice(j,j+4);
      if(new Set(gram).size<3) continue;
      const group=grams.get(gram) ?? [];
      if(group.length<10 && group.at(-1)!==i) group.push(i);
      grams.set(gram,group);
    }
  });
  return (part:Sample,origin:number)=>{
    const key=normalize(part.text).slice(0,512);
    const best=new Map<number,Point>();
    for(let j=0;j+4<=key.length;j++){
      const gram=key.slice(j,j+4);
      const group=grams.get(gram);
      if(!group || group.length>6) continue;
      for(const i of group){
        const line=lines[i], target=keys[i];
        const k=target.indexOf(gram);
        let n=4;
        while(j+n<key.length && key[j+n]===target[k+n]) n++;
        if(n<5 && (group.length>1 || /^[a-z0-9]+$/.test(gram))) continue;
        const duration=Math.min(6,(line.words?.at(-1)?.endMs ?? Infinity)/1000-line.seconds,
          (lines[i+1]?.seconds ?? Infinity)-line.seconds);
        const time=part.start+(part.end-part.start)*(j+n/2)/key.length;
        const delta=time-origin-line.seconds-duration*(k+n/2)/target.length;
        if(Math.abs(delta)>60 || group.some(other=>other!==i &&
          Math.abs(delta+line.seconds-lines[other].seconds)<=Math.abs(delta)+2)) continue;
        const score=n+(part.coarse?0:2);
        if(score>(best.get(i)?.score ?? 0)) best.set(i,{index:i,time,delta,score});
      }
    }
    return [...best.values()];
  };
}

// Require two different lines in performance order. A sustained timing jump starts
// a new span. Never interpolate through a skipped verse or a long stretch of talk.
export function alignLyrics(lines:LyricLine[],points:Point[],origin:number,limit:number) {
  const hits=points.slice().sort((a,b)=>b.score-a.score);
  const unique=new Map<number,Point>();
  for(const p of hits){
    if(!unique.has(p.index) && hits.some(q=>q.index!==p.index &&
      (p.index-q.index)*(p.time-q.time)>0 && Math.abs(p.time-q.time)>=1.5 &&
      Math.abs(p.time-q.time)<=48 && Math.abs(p.delta-q.delta)<4)) unique.set(p.index,p);
  }
  const anchors=[...unique.values()].sort((a,b)=>a.index-b.index);
  const spans:Point[][]=[];
  for(const a of anchors){
    const prev=spans.at(-1)?.at(-1);
    if(!prev || a.time-prev.time>75 || a.time<prev.time || Math.abs(prev.delta-a.delta)>5) spans.push([]);
    spans.at(-1)!.push(a);
  }
  const verses:Verse[]=[];
  const verified=spans.filter(span=>span.length>=2);
  for(const [section,span] of verified.entries()){
    const offsets=span.map(p=>{
      const near=span.filter(q=>Math.abs(p.time-q.time)<20).map(q=>q.delta).sort((a,b)=>a-b);
      return (near[Math.floor(near.length/2)]+near[Math.floor((near.length-1)/2)])/2;
    });
    const stamp=(i:number)=>{
      const t=lines[i].seconds;
      let k=span.findIndex(p=>p.index>=i);
      if(k===-1) k=span.length-1;
      let shift=offsets[k];
      if(k>0 && i<span[k].index){
        const a=lines[span[k-1].index].seconds, b=lines[span[k].index].seconds;
        shift=offsets[k-1]+(shift-offsets[k-1])*(t-a)/(b-a);
      }
      return origin+t+shift;
    };
    const first=span[0], last=span.at(-1)!;
    // Do not project past either side of a detected cut. Inside a cut the
    // subtitle engine remains responsible for anything the singer says.
    const low=Math.max(origin,first.time-32);
    const nextSpan=verified[section+1];
    const high=Math.min(limit,last.time+42,nextSpan ? nextSpan[0].time-3 : Infinity);
    const from=section===0 ? 0 : first.index;
    const to=section+1===verified.length ? lines.length : last.index+1;
    for(let i=from;i<to;i++){
      const {text,translation,words,seconds}=lines[i];
      if(!text || !normalize(text) || /^(?:作词|作曲|编曲|制作人|作詞|編曲|翻译|译者|词|曲)\s*[:：]/.test(text)) continue;
      const start=stamp(i);
      if(start<low || start>=high) continue;
      const end=Math.min(high,start+(words?.length ? words.at(-1)!.endMs/1000-seconds+0.35 : 6),
        i+1<lines.length ? stamp(i+1) : Infinity);
      if(end>start) verses.push({start,end,text,translation});
    }
  }
  return verses.sort((a,b)=>a.start-b.start);
}
