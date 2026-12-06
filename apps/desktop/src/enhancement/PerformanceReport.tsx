import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import { reduced } from '../ui/motion';
import { PerformanceHeader, PerformanceResults, type Result } from './PerformanceResults';
import type { Options } from './useEnhancement';
import '../ui/segmentedPair.css';

export interface Report { rows:Result[]; runId:number; seconds:number }

export function PerformanceReport({result,busy,change}:{
  result:Report; busy:boolean; change:(options:Partial<Options>)=>void;
}) {
  const [source,setSource]=useState(1080);
  const report=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=report.current;
    if(!node || reduced() || !node.getClientRects().length) return;
    const reveal=node.animate([{height:'0px',opacity:0},{height:node.getBoundingClientRect().height+'px',opacity:1}],
      {duration:150,easing:'cubic-bezier(.23,1,.32,1)'});
    return ()=>reveal.cancel();
  },[]);
  const bodies=useRef<HTMLDivElement>(null);
  const fromHeight=useRef<number | null>(null);
  const select=(next:number)=>{
    if(next===source) return;
    fromHeight.current=bodies.current?.getBoundingClientRect().height ?? null;
    setSource(next);
  };
  useLayoutEffect(()=>{
    const host=bodies.current;
    const from=fromHeight.current;
    fromHeight.current=null;
    if(!host || from===null || reduced()) return;
    const to=host.getBoundingClientRect().height;
    if(Math.abs(from-to)<1) return;
    const resize=host.animate([{height:from+'px'},{height:to+'px'}],
      {duration:150,easing:'ease-out'});
    return ()=>resize.cancel();
  },[source]);
  const tables=useMemo(()=>[1080,1440].map(height=>{
    const rows=result.rows.filter(row=>row.source===height);
    return {height, rows, body:<PerformanceResults rows={rows}/>};
  }),[result.rows]);
  const recommended=tables.find(table=>table.height===source)?.rows.find(row=>row.target===60 && row.p95<=33);
  return <div className="benchmark-report" ref={report}>
    <div className="setting-row">
      <span>{busy?'上次测试结果':'测试结果'}</span>
      <div className="segmented-pair" role="group" aria-label="测试片源">
        <button type="button" aria-pressed={source===1080} onClick={()=>select(1080)}>1080p</button>
        <button type="button" aria-pressed={source===1440} onClick={()=>select(1440)}>2K</button>
      </div>
    </div>
    <p className="setting-hint">每次推理处理一对原帧，可能补出多帧。P95 表示 95% 的任务在该时间内完成。24 FPS 片源每对约有 41.7 ms，超出时可能掉帧。</p>
    <div className="enhancement-table-wrap">
      <div className="benchmark-tables">
        <PerformanceHeader/>
        <div className="benchmark-bodies pane-stack persistent-pages" ref={bodies}>
          {tables.map(({height,body})=>
            <div key={height} className="benchmark-source pane-stack" inert={source!==height}>
              <AnimatePresence initial={false}>
                <SwitchPane key={result.runId} className="benchmark-run">
                  {body}
                </SwitchPane>
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>
    </div>
    <p className="setting-hint">预加载按读帧时长和实测推理总耗时中较长的一项估算。首次加载模型、定位、解码及显示另需时间。缓存上限 320 MiB，10 位片源或高帧率可能缩短缓存时长。预加载只能缓解短时波动。</p>
    <div className="setting-row">
      <div className="pane-stack benchmark-advice">
        <AnimatePresence initial={false}>
          <SwitchPane key={recommended?.height ?? 0}>
            {recommended?'推荐 '+recommended.height+'p · 60 FPS':'建议保持原帧播放'}
          </SwitchPane>
        </AnimatePresence>
      </div>
      <button type="button" className="text-button" disabled={busy}
        onClick={()=>change(recommended?{height:recommended.height,factor:60,adaptive:true,enabled:true}:{enabled:false})}>
        应用推荐设置
      </button>
    </div>
  </div>;
}
