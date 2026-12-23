import { useLayoutEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react';
import { moveRow, type Row } from './characterOrder';

type Drag = {
  moving:boolean; startX:number; startY:number; pointer:number; node:HTMLElement; x:number; y:number; gripX:number; gripY:number;
  rows:Row[]; index:number; frame:number;
};

function translate(x:number,y:number) { return 'translate('+x+'px,'+y+'px)'; }
function follow(d:Drag,box:DOMRect) {
  d.node.style.transform = translate(d.x-box.left-d.node.offsetLeft-d.gripX,d.y-box.top-d.node.offsetTop-d.gripY);
}

// Read layout slots, not the visible bounds of cards still moving out of the way.
function slot(grid:HTMLElement,box:DOMRect,d:Drag) {
  const first = grid.children[0] as HTMLElement;
  const second = grid.children[1] as HTMLElement;
  const step = second.offsetLeft-first.offsetLeft;
  const cols = step ? Math.round((grid.clientWidth-first.offsetWidth)/step)+1 : 1;
  const down = (grid.children[cols] as HTMLElement | undefined)?.offsetTop;
  const column = step ? Math.max(0,Math.min(cols-1,Math.round((d.x-box.left-d.gripX)/step))) : 0;
  const row = down ? Math.max(0,Math.round((d.y-box.top-d.gripY)/down)) : 0;
  return Math.min(d.rows.length-1,row*cols+column);
}

export function useCharacterSort(rows:Row[],commit:(rows:Row[])=>void,open:(row:Row)=>void) {
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview,show] = useState<Row[] | null>(null);
  const positions = useRef(new Map<HTMLElement,{x:number;y:number;motion?:Animation}>());

  function finish(save:boolean) {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    drag.current = null;
    delete d.node.dataset.held;
    if (grid.current?.hasPointerCapture(d.pointer)) grid.current.releasePointerCapture(d.pointer);
    show(null);
    if (!positions.current.has(d.node)) d.node.style.transform = '';
    if (save && !d.moving) open(d.rows[d.index]);
    else if (save && d.rows.some((r,i)=>r.id !== rows[i]?.id)) commit(d.rows);
  }

  function start(e:PointerEvent<HTMLElement>,index:number) {
    if (!e.isPrimary || e.button !== 0 || drag.current ||
      (e.target as HTMLElement).closest('button,input,fieldset:disabled')) return;
    e.preventDefault();
    const node = e.currentTarget;
    node.focus({preventScroll:true});
    const rect = node.getBoundingClientRect();
    const root = grid.current!;
    root.setPointerCapture(e.pointerId);
    const d:Drag = {node,index,rows,moving:false,startX:e.clientX,startY:e.clientY,pointer:e.pointerId,x:e.clientX,y:e.clientY,
      gripX:e.clientX-rect.left,gripY:e.clientY-rect.top,frame:0};
    drag.current = d;
  }

  function track(d:Drag) {
    const scroller = grid.current!.parentElement!;
    positions.current.get(d.node)?.motion?.cancel();
    d.moving = true;
    show(d.rows);
    d.node.dataset.held = 'true';
    function tick() {
      if (drag.current !== d) return;
      if (scroller.closest('[inert]')) { finish(false); return; }
      const bounds = scroller.getBoundingClientRect();
      const edge = Math.min(44,bounds.height/5);
      const speed = Math.max(0,d.y-bounds.bottom+edge)-Math.max(0,bounds.top+edge-d.y);
      if (speed) scroller.scrollTop += Math.min(14,Math.max(-14,speed*.32));
      update(d);
      d.frame = requestAnimationFrame(tick);
    }
    d.frame = requestAnimationFrame(tick);
  }

  function update(d:Drag) {
    const root = grid.current!;
    const box = root.getBoundingClientRect();
    follow(d,box);
    const to = slot(root,box,d);
    if (to === d.index) return;
    d.rows = moveRow(d.rows,d.index,to);
    d.index = to;
    show(d.rows);
  }

  function move(e:PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    if (d.rows.length < 2) return;
    if (!d.moving) {
      if (Math.hypot(e.clientX-d.startX,e.clientY-d.startY) < 6) return;
      track(d);
    }
    d.x = e.clientX; d.y = e.clientY;
    update(d);
  }

  function key(e:KeyboardEvent<HTMLElement>,index:number) {
    if (e.target !== e.currentTarget || drag.current || e.currentTarget.closest('fieldset:disabled')) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(rows[index]); return; }
    if (!e.altKey) return;
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const node = e.currentTarget;
    const next = moveRow(rows,index,index+step);
    if (next === rows) return;
    commit(next);
    requestAnimationFrame(()=>{ node.focus({preventScroll:true}); node.scrollIntoView({block:'nearest'}); });
  }

  useLayoutEffect(()=>{
    function escape(e:globalThis.KeyboardEvent) {
      if (!drag.current) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      else if (e.key === 'Tab') finish(false);
    }
    function cancel() { finish(false); }
    window.addEventListener('keydown',escape,true);
    window.addEventListener('blur',cancel);
    return ()=>{
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('blur',cancel);
      if (drag.current) cancelAnimationFrame(drag.current.frame);
    };
  },[]);

  useLayoutEffect(()=>{
    const root = grid.current;
    if (!root || !root.clientWidth) { positions.current.clear(); return; }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next:typeof positions.current = new Map();
    for (const node of root.querySelectorAll<HTMLElement>('article')) {
      const x = node.offsetLeft, y = node.offsetTop;
      const prev = positions.current.get(node);
      if (drag.current?.moving && drag.current.node === node) follow(drag.current,root.getBoundingClientRect());
      else if (prev && (prev.x !== x || prev.y !== y || node.style.transform)) {
        const transform = getComputedStyle(node).transform;
        const matrix = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform);
        prev.motion?.cancel();
        node.style.transform = '';
        if (!reduced) {
          const from = translate(prev.x-x+matrix.m41,prev.y-y+matrix.m42);
          const motion = node.animate([{transform:from},{transform:translate(0,0)}],
            {duration:190,easing:'cubic-bezier(.23,1,.32,1)'});
          next.set(node,{x,y,motion});
          continue;
        }
      } else if (prev) { next.set(node,prev); continue; }
      next.set(node,{x,y});
    }
    positions.current = next;
  });

  return {grid,start,key,preview,events:{
    onPointerMove:move,
    onPointerUp:(e:PointerEvent)=>{ if (e.pointerId === drag.current?.pointer) { move(e); finish(true); } },
    onPointerCancel:()=>finish(false),onLostPointerCapture:()=>finish(false),
  }};
}
