import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function GamePages({label,pages,scrollable=false}: {label:string; scrollable?:boolean; pages:{title:string; body:ReactNode}[]}) {
  const [index,select] = useState(0);
  const active = pages[index] ? index : 0;
  const body = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  useLayoutEffect(() => {
    const start = from.current;
    from.current = null;
    const node = body.current;
    if (!node || start === null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const end = node.getBoundingClientRect().height;
    if (Math.abs(end-start) < 1) return;
    const resize = node.animate([{height:start+'px'},{height:end+'px'}],{duration:150,easing:'ease-out'});
    return () => resize.cancel();
  },[active]);
  return <>
    {pages.length > 1 && <nav className="disc-tabs game-tabs" aria-label={label}>
      {pages.map(({title},i) => <button key={i} type="button" aria-selected={i === active} onClick={()=>{
        if (i === active) return;
        if (!scrollable) from.current = body.current?.getBoundingClientRect().height ?? null;
        select(i);
      }}>{title}</button>)}
    </nav>}
    <div ref={body} data-scrollable={scrollable || undefined} className="pane-stack persistent-pages game-pages">
      {pages.map(({body},i) => <div key={i} inert={i !== active}>{body}</div>)}
    </div>
  </>;
}
