import { usePaneChange } from '../ui/usePaneChange';
import { sourceLabel, type VideoWork } from './gateway';
import { useState } from 'react';
import { workKey } from './sources';
import { VideoSourceTabs } from './VideoSourceTabs';

export function VideoIntroduction({ work: initial, works }: { work?: VideoWork | null; works?: VideoWork[] }) {
  const [selected,setSelected] = useState('');
  const work = works?.find(row => workKey(row) === selected) || works?.[0] || initial;
  const body = usePaneChange<HTMLParagraphElement>(work ? workKey(work) : '');
  if (!work) return null;
  return <section className="edition-introduction video-introduction"><h4>简介 <small>{sourceLabel(work.source)}</small></h4>{works && <VideoSourceTabs works={works} selected={workKey(work)} onChange={setSelected}/>}<p ref={body}>{work.summary?.trim() || '无'}</p></section>;
}
