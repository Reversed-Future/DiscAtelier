import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { sourceColorReader } from '../../forms/discPointColor';
import { showDiscPointLoupe } from '../../forms/discPointLoupe';
import type { useDisplayPhoto } from './useDisplayPhoto';
import { validQuad, type Quad } from './corners';
import '../../forms/disc-face-editor.css';

export function CornerSource({url, input, corners, mark, drag, mode}: {
  url:string;
} & Pick<ReturnType<typeof useDisplayPhoto>,'input'|'corners'|'mark'|'drag'|'mode'>) {
  const stage=useRef<HTMLDivElement>(null);
  const image=useRef<HTMLImageElement>(null);
  const lens=useRef<HTMLCanvasElement>(null);
  const badge=useRef<HTMLSpanElement>(null);
  const reader=useRef<ReturnType<typeof sourceColorReader> | null>(null);
  const offset=useRef({x:0,y:0});
  const [active, select]=useState<number>();
  const hide=()=>select(undefined);
  useEffect(()=>{
    window.addEventListener('blur',hide);
    return ()=>window.removeEventListener('blur',hide);
  },[]);
  useLayoutEffect(()=>{
    if(mode!=='corners') hide();
  },[mode]);
  useLayoutEffect(()=>{
    const source=image.current, canvas=lens.current;
    if(!canvas || !source || !badge.current || !stage.current) return;
    if(active===undefined || !reader.current || mode!=='corners'){
      delete canvas.dataset.visible;
      return;
    }
    const rect=stage.current.getBoundingClientRect();
    const {x,y}=corners[active];
    const point={x:x*source.naturalWidth-.5,y:y*source.naturalHeight-.5};
    const color=reader.current({
      x:Math.min(source.naturalWidth-1,Math.max(0,point.x)),
      y:Math.min(source.naturalHeight-1,Math.max(0,point.y)),
    });
    showDiscPointLoupe(canvas,badge.current,color,source,point,point,
      {x:rect.left+x*rect.width,y:rect.top+y*rect.height},rect.width/source.naturalWidth,0,'none');
  },[active,corners,mode]);
  function update(index:number,x:number,y:number) {
    const clamp=(v:number)=>Math.max(0,Math.min(1,v));
    const next=corners.slice() as Quad;
    next[index]={x:clamp(x),y:clamp(y)};
    if(validQuad(next))mark(next);
  }
  return <div className="corner-stage">
    <div className="display-source" style={{aspectRatio:input?.ratio,width:input?'min(100cqw, '+input.ratio*100+'cqh)':'100%'}}>
      {url && <img ref={image} src={url} alt="原始照片" draggable={false}
        onLoad={e=>{reader.current=sourceColorReader(e.currentTarget);}}/>}
      {input && <div inert={mode==='ai'} className="display-guides">
        <div className="corner-overlay" ref={stage}>
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            <path fillRule="evenodd" d={'M0 0H1V1H0Z M'+corners.map(p=>p.x+','+p.y).join(' L')+'Z'}/>
            <polygon points={corners.map(p=>p.x+','+p.y).join(' ')} vectorEffect="non-scaling-stroke"/>
          </svg>
          {corners.map(({x,y},i)=><button key={i} type="button" aria-label={['左上角','右上角','右下角','左下角'][i]}
            style={{left:x*100+'%',top:y*100+'%'}}
            onPointerEnter={()=>select(i)} onPointerLeave={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))hide();}}
            onBlur={()=>select(current=>current===i ? undefined : current)} onPointerDown={e=>{
              if(!e.isPrimary || e.button!==0 || !stage.current)return;
              const r=stage.current.getBoundingClientRect();
              offset.current={x:e.clientX-r.left-r.width*x,y:e.clientY-r.top-r.height*y};
              e.currentTarget.setPointerCapture(e.pointerId);
              select(i);drag(true);
            }}
            onPointerMove={e=>{
              if(!e.currentTarget.hasPointerCapture(e.pointerId) || !stage.current)return;
              const r=stage.current.getBoundingClientRect();
              update(i,(e.clientX-r.left-offset.current.x)/r.width,(e.clientY-r.top-offset.current.y)/r.height);
            }} onLostPointerCapture={()=>{drag(false);hide();}}
            onKeyDown={e=>{
              const step=e.shiftKey ? .01 : .001;
              const delta:Record<string,number[]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
              const d=delta[e.key];
              if(d){select(i);e.preventDefault();e.stopPropagation();update(i,x+d[0],y+d[1]);}
            }}/>)}
        </div>
      </div>}
    </div>
    <canvas ref={lens} className="disc-point-loupe" width="320" height="320" aria-hidden="true"/>
    <span ref={badge} className="disc-point-color" aria-label="落点原图色号"/>
  </div>;
}
