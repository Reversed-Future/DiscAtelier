import { useLayoutEffect, useRef, useState, type RefObject, type PointerEvent } from 'react';
import { compose, type Surface } from './displayMask';
import type { Point } from './corners';
import type { Stroke } from './maskGeometry';
import type { Retouch } from './useRetouch';
import { dragOval, drawOval, hitOval, type Gesture } from './ellipse';

type View={x:number;y:number;zoom:number};
const fit:View={x:0,y:0,zoom:1};
const clamp=(n:number,max:number)=>Math.max(-max,Math.min(max,n));

function constrain(node:HTMLElement,{x,y,zoom}:View){
  const pad=(size:number)=>size*(zoom-1)/2;
  return {x:clamp(x,pad(node.offsetWidth)),y:clamp(y,pad(node.offsetHeight)),zoom};
}

export function MaskStage({surface,tools,refresh,subject}:{
  surface:Surface; tools:Retouch; refresh():void; subject:RefObject<HTMLCanvasElement|null>;
}) {
  const {map,src,output}=surface;
  const {width:w,height:h}=src;
  const board=useRef<HTMLDivElement>(null);
  const backdrop=useRef<HTMLCanvasElement>(null);
  const guide=useRef<HTMLCanvasElement>(null);
  const lens=useRef<HTMLCanvasElement>(null);
  const [view,setView]=useState(fit);
  const pen=useRef<Stroke|null>(null);
  const gesture=useRef<Gesture|null>(null);
  const pan=useRef<Point|null>(null);
  const point=useRef<Point|null>(null);
  const frame=useRef<number|null>(null);
  const width=tools.size*Math.max(w,h)/1000;
  const {vertices}=tools;
  useLayoutEffect(()=>{
    const node=board.current!;
    setView(fit);
    const ctx=backdrop.current!.getContext('2d')!;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(src,0,0);
    ctx.fillStyle='rgba(232,57,72,.46)';
    ctx.fillRect(0,0,w,h);
    function zoom(e:WheelEvent){
      e.preventDefault();
      if(pan.current || pen.current || gesture.current)return;
      const r=node.getBoundingClientRect();
      const x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2;
      setView(last=>{
        const zoom=Math.min(12,Math.max(1,last.zoom*Math.exp(-clamp(e.deltaY*(e.deltaMode?30:1),200)*.002)));
        return constrain(node,{x:last.x+x*(1-zoom/last.zoom),y:last.y+y*(1-zoom/last.zoom),zoom});
      });
      point.current=null;
    }
    node.addEventListener('wheel',zoom,{passive:false});
    return ()=>{
      node.removeEventListener('wheel',zoom);
      if(frame.current!==null) cancelAnimationFrame(frame.current);
      frame.current=null;
      gesture.current=null;pen.current=null;pan.current=null;
    };
  },[surface]);

  function overlay(){
    const canvas=guide.current!, loupe=lens.current!;
    const ctx=canvas.getContext('2d')!;
    const r=canvas.getBoundingClientRect();
    if(!r.width || !tools.active){loupe.hidden=true;point.current=null;return;}
    const unit=w/r.width;
    ctx.clearRect(0,0,w,h);
    const hover=point.current;
    const style=()=>{
      ctx.strokeStyle='#111b';ctx.lineWidth=3*unit;ctx.stroke();
      ctx.strokeStyle='white';ctx.lineWidth=1.3*unit;ctx.stroke();
    };
    if(tools.oval) drawOval(ctx,tools.oval,unit);
    if(tools.polygon && vertices.length){
      const path=vertices.map(map.view);
      ctx.beginPath();
      for(const p of path) ctx.lineTo(p.x*w,p.y*h);
      if(hover)ctx.lineTo(hover.x*w,hover.y*h);
      style();
      path.forEach((p,i)=>{
        ctx.beginPath();ctx.arc(p.x*w,p.y*h,(i?3:5)*unit,0,2*Math.PI);
        ctx.fillStyle=i?'white':'#171717';ctx.fill();style();
      });
    }
    if(!hover || pan.current){loupe.hidden=true;return;}
    const x=hover.x*w,y=hover.y*h;
    if(tools.tool==='ellipse'){
      const grip=gesture.current?.grip ?? hitOval(tools.oval,{x,y},unit);
      canvas.style.cursor=grip==='move'?'move':grip==='draw'?'crosshair':grip.x?'ew-resize':'ns-resize';
    } else canvas.style.cursor='';
    if(tools.tool==='brush'){ctx.beginPath();ctx.arc(x,y,width/2,0,2*Math.PI);style();}
    const box=loupe.parentElement!.getBoundingClientRect();
    const lx=r.left+hover.x*r.width-box.left;
    loupe.hidden=false;
    loupe.style.left=lx>box.width/2?'12px':'auto';
    const g=loupe.getContext('2d')!;
    const radius=unit*loupe.clientWidth/6;
    g.clearRect(0,0,240,240);
    for(const source of [backdrop.current!,output.canvas]){
      g.drawImage(source,x-radius,y-radius,2*radius,2*radius,0,0,240,240);
    }
    g.save();g.beginPath();
    for(let i=0;i<4;i++){
      g.moveTo(120,113);g.lineTo(120,91);
      g.translate(120,120);g.rotate(Math.PI/2);g.translate(-120,-120);
    }
    g.strokeStyle='#111b';g.lineWidth=5;g.stroke();g.strokeStyle='#fff';g.lineWidth=2;g.stroke();g.restore();
  }
  const latestOverlay=useRef(overlay);
  useLayoutEffect(()=>{latestOverlay.current=overlay;overlay();});
  function schedule(){
    if(frame.current!==null) return;
    frame.current=requestAnimationFrame(()=>{
      frame.current=null;
      if(pen.current){compose(surface,tools.strokes,pen.current);refresh();}
      latestOverlay.current();
    });
  }
  function locate(e:PointerEvent){
    const r=board.current!.getBoundingClientRect();
    const p={x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};
    point.current=p;
    return map.original(p);
  }
  function pixel(){
    return {x:point.current!.x*w,y:point.current!.y*h};
  }
  function end(e:PointerEvent){
    const drag=gesture.current;
    if(drag){
      gesture.current=null;
      if(e.type!=='pointerup')tools.setOval(drag.previous);
    }
    pan.current=null;
    const stroke=pen.current;
    pen.current=null;
    if(stroke){
      if(e.type==='pointerup' && stroke.points.length>1) stroke.points.push(locate(e));
      if(e.type==='pointerup') tools.push(stroke);
      else {compose(surface,tools.strokes);refresh();}
    }
    schedule();
  }

  return <div className="mask-stage" onContextMenu={e=>e.preventDefault()}>
    <div className="mask-board" ref={board} tabIndex={-1}
      style={{aspectRatio:w/h,width:'min(100cqw, '+100*w/h+'cqh)',transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')'}}
      onPointerDown={e=>{
        if(!e.isPrimary || (e.button!==0 && e.button!==2))return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        if(e.button===2){pan.current={x:e.clientX-view.x,y:e.clientY-view.y};schedule();return;}
        const p=locate(e);
        if(tools.tool==='ellipse'){
          const start=pixel();
          const grip=hitOval(tools.oval,start,w/e.currentTarget.getBoundingClientRect().width);
          gesture.current={start,previous:tools.oval,grip};
          e.currentTarget.focus({preventScroll:true});
        } else if(tools.polygon){
          const first=vertices[0] && map.view(vertices[0]);
          const r=e.currentTarget.getBoundingClientRect();
          if(vertices.length>=3 && Math.hypot((first.x-point.current!.x)*r.width,(first.y-point.current!.y)*r.height)<10) tools.finish();
          else tools.setVertices([...vertices,p]);
        } else pen.current=tools.draft([p],map.scale);
        schedule();
      }}
      onPointerMove={e=>{
        if(!e.isPrimary)return;
        if(pan.current){
          setView(constrain(e.currentTarget,{zoom:view.zoom,x:e.clientX-pan.current.x,y:e.clientY-pan.current.y}));
        } else {
          const p=locate(e);
          if(gesture.current){
            const next=dragOval(gesture.current,pixel(),src,e.shiftKey,e.altKey);
            if(next) tools.setOval(next);
          } else if(pen.current) pen.current.points.push(p);
        }
        schedule();
      }}
      onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={e=>{if(pan.current || pen.current || gesture.current)end(e);}}
      onPointerLeave={()=>{point.current=null;schedule();}}>
      <canvas ref={backdrop} width={w} height={h}/>
      <canvas ref={subject} className="mask-subject" width={w} height={h}/>
      <canvas ref={guide} width={w} height={h} aria-label="手动修整画布"/>
    </div>
    <canvas ref={lens} hidden className="mask-loupe" width={240} height={240}/>
    {view.zoom>1 && <button type="button" className="mask-fit" onClick={()=>setView(fit)}>{Math.round(view.zoom*100)}% · 适应窗口</button>}
  </div>;
}
