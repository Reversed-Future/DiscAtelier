import { useLayoutEffect, useRef, useState } from 'react';
import '../ui/paneSwitch.css';
import { sourceLabel, type VideoWork } from './gateway';
import { workKey } from './sources';
import { VideoSourceTabs } from './VideoSourceTabs';

export function VideoIntroduction({ work: initial, works }: { work?: VideoWork | null; works?: VideoWork[] }) {
  const [selected, setSelected] = useState('');
  const summaries = works?.length ? works : initial ? [initial] : [];
  const work = summaries.find(row => workKey(row) === selected) ?? summaries[0];
  const key = work && workKey(work);
  const body = useRef<HTMLDivElement>(null);
  const fromHeight = useRef<number | null>(null);

  useLayoutEffect(() => {
    const node = body.current;
    const from = fromHeight.current;
    fromHeight.current = null;
    if (!node || from === null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = node.getBoundingClientRect().height;
    if (Math.abs(to - from) < 1) return;
    const resize = node.animate([{ height: from + 'px' }, { height: to + 'px' }],
      { duration: 150, easing: 'ease-out' });
    return () => resize.cancel();
  }, [key]);

  function select(next: string) {
    if (next === key) return;
    fromHeight.current = body.current?.getBoundingClientRect().height ?? null;
    setSelected(next);
  }
  if (!work) return null;
  return <section className="edition-introduction video-introduction">
    <h4>简介 <small>{sourceLabel(work.source)}</small></h4>
    <VideoSourceTabs works={summaries} selected={workKey(work)} onChange={select}/>
    <div ref={body} className="introduction-summaries pane-stack persistent-pages">
      {summaries.map(row => <div key={workKey(row)} inert={workKey(row) !== key}><p>{row.summary?.trim() || '无'}</p></div>)}
    </div>
  </section>;
}
