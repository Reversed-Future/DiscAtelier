export interface Result {
  source:number; height:number; target:number; average:number; p95:number; samples:number;
  preload:number; coverage:number;
}

const columns = ['推理画质','目标','次数','平均','P95','预计预加载','缓存时长'];

function Headings() {
  return <thead><tr>{columns.map(label=>
    <th key={label} className={label==='目标'?'enhancement-target':undefined} scope="col">{label}</th>
  )}</tr></thead>;
}

// The shared visible header stays in the scroll container. Each body also
// owns its semantic column headers for assistive technology.
export function PerformanceHeader() {
  return <table className="enhancement-results benchmark-heading" aria-hidden="true"><Headings/></table>;
}

export function PerformanceResults({rows}:{rows:Result[]}) {
  return <table className="enhancement-results benchmark-data" aria-label="本机插帧性能与预加载估算">
    <Headings/>
    {Array.from(new Set(rows.map(row=>row.height))).map(height=>{
      const group=rows.filter(row=>row.height===height);
      return <tbody key={height}>{group.map((r,index)=>{
        const multiplier=r.target<=4;
        return <tr key={r.target}>
          {index===0 && <th scope="rowgroup" rowSpan={group.length}>{height===1440?'2K · 1440p':height+'p'}</th>}
          <td className="enhancement-target">{r.target}{multiplier?' 倍':' FPS'}</td>
          <td>{r.samples}</td>
          <td>{r.average.toFixed(1)} ms</td><td>{r.p95.toFixed(1)} ms</td>
          <td>{multiplier?'无需':r.preload>4000?'可能超时':'约 '+(r.preload/1000).toFixed(1)+' 秒'}</td>
          <td>{multiplier?'—':(r.coverage/1000).toFixed(1)+' 秒'}</td>
        </tr>;
      })}</tbody>;
    })}
  </table>;
}
