import { useEffect, useMemo, useState } from 'react';
import type { Point } from './corners';
import { withinLimit, type Stroke } from './maskGeometry';

import { moveOval, ovalStroke, type Oval, type OvalAction } from './ellipse';
import type { Surface } from './displayMask';

type Step=Stroke|null;
type Tool='brush'|'polygon'|'ellipse';
const arrows:Record<string,Point>={
  ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}
};
export function useRetouch(surface:Surface|undefined,initial:Stroke[] = []) {
  const [active,setActive]=useState(false);
  const [restore,setRestore]=useState(false);
  const [tool,setTool]=useState<Tool>('brush');
  const polygon=tool==='polygon';
  const [oval,setOval]=useState<Oval|null>(null);
  const [size,setSize]=useState(40);
  const [opacity,setOpacity]=useState(100);
  const [feather,setFeather]=useState(0);
  const [vertices,setVertices]=useState<Point[]>([]);
  const [history,setHistory]=useState<{past:Step[];future:Step[]}>({past:initial,future:[]});
  const [warning,warn]=useState('');
  const {past,future}=history;
  const strokes=useMemo(()=>past.slice(past.lastIndexOf(null)+1) as Stroke[],[past]);
  const draft=(points:Point[],scale:number):Stroke=>({restore,polygon,size:size/1000*scale,opacity,feather,points});
  const pending=!!vertices.length || !!oval;
  const resetPath=()=>{setVertices([]);setOval(null);};
  function applyOval(action:OvalAction){
    if(oval && surface) push(ovalStroke(oval,action,surface.src,surface.map.original,opacity,feather));
  }
  function push(step:Step) {
    if(step && !withinLimit([...strokes,step])){
      warn('修整记录已达上限，请撤销部分操作或重置。');return;
    }
    warn('');
    setHistory({past:[...past,step],future:[]});
    resetPath();
  }
  function undo() {
    warn('');
    if(oval) setOval(null);
    else if(vertices.length) setVertices(vertices.slice(0,-1));
    else if(past.length) setHistory({past:past.slice(0,-1),future:[past[past.length-1],...future]});
  }
  function redo() {
    if(future.length && !pending) setHistory({past:[...past,future[0]],future:future.slice(1)});
  }
  // Polygon corners are already mapped back to the original photo.
  function finish(){
    if(vertices.length>=3) push(draft(vertices,1));
  }
  useEffect(()=>{
    if(!active) return;
    function key(e:KeyboardEvent) {
      if(e.altKey || e.isComposing) return;
      const ctrl=e.ctrlKey || e.metaKey;
      const k=e.key.toLowerCase();
      if(ctrl && k==='z') e.shiftKey?redo():undo();
      else if(ctrl && k==='y') redo();
      else if(k==='escape' && pending) resetPath();
      else if(oval && surface && !ctrl && arrows[e.key] && !(e.target instanceof HTMLInputElement)){
        const delta=arrows[e.key];
        setOval(moveOval(oval,delta.x,delta.y,surface.src));
      }
      else if(k==='enter' && vertices.length>=3) finish();
      else return;
      e.preventDefault();e.stopPropagation();
    }
    window.addEventListener('keydown',key,true);
    return ()=>window.removeEventListener('keydown',key,true);
  });
  return {active,setActive,restore,setRestore,polygon,tool,setTool,oval,setOval,applyOval,pending,size,setSize,opacity,setOpacity,
    feather,setFeather,vertices,setVertices,resetPath,finish,strokes,draft,push,warning,
    canUndo:!!past.length || pending,canRedo:!!future.length && !pending,undo,redo};
}
export type Retouch=ReturnType<typeof useRetouch>;
