import { useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import type { GameDetails } from './supplement';
import type { Row } from './characterOrder';

export const roles:Record<string,string> = {main:'主角',secondary:'配角',appears:'登场'};

export const roleOptions = [...Object.entries(roles).map(([id,label])=>({id,label})),{id:'',label:'不标注'}];

function Portrait({name,src,backup}:{name:string;src:string;backup?:string}) {
  const [ready,setReady] = useState('');
  return <div className="game-portrait pane-stack">
    {src && src !== ready && <img key={src} className="game-image-loader" loading="lazy" alt="" referrerPolicy="no-referrer"
      src={src} onLoad={e=>setReady(e.currentTarget.src)}
      onError={e=>{
        if (backup && e.currentTarget.src !== backup) e.currentTarget.src=backup;
        else setReady('');
      }}/>}
    <AnimatePresence initial={false}>
      {src && ready && <SwitchPane key={ready}><img draggable={false} alt={name} referrerPolicy="no-referrer" src={ready}/></SwitchPane>}
    </AnimatePresence>
  </div>;
}

export function CharacterBody({row,details,editing}:{row:Row;details?:GameDetails;editing?:boolean}) {
  const c = details?.cast[row.id];
  const translated = row.translated ?? c?.translated;
  const voices = row.voices ?? c?.voices;
  const role = row.role ?? c?.role ?? "";
  const src = row.image || c?.figure || c?.portrait || '';
  return <>
    {(editing || src) && <Portrait name={row.name} src={src} backup={c?.portrait}/>}
    {!editing && Object.hasOwn(roles,role) && <small>{roles[role]}</small>}
    <div className="game-name"><strong>{translated || row.name}</strong>
      {translated && row.name !== translated && <span>{row.name}</span>}
      {!!voices?.length && <span>CV {voices.join('、')}</span>}
    </div>
  </>;
}
