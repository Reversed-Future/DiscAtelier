import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../ui/Modal';
import { CharacterBody } from './CharacterBody';
import { roster } from './characterOrder';
import type { EditionContent } from '../metadata/gateway';
import { languages, type GameMetadata } from './catalog';
import { GamePages } from './GamePages';
import { GameGallery } from './GameGallery';
import { GameSites } from './GameSites';
import { introductionPages, staffGroups } from './supplement';
import './game.css';

export function gameFields(game:GameMetadata | undefined, developer:string) {
  return [['中文名', game?.localizedTitle], ['平台', game?.platform], ['发行地区', game?.region],
    ['本版发售', game?.released], ['开发商', developer], ['发行商', game?.publisher], ['语言', game?.language],
    ['年龄分级', game?.rating]].map(([label,value]) => [label || '',value || '']);
}
export function GameDetails({content}: {content: EditionContent | null}) {
  const game = content?.game;
  if (!game) return null;
  const pages = introductionPages(game.details,content.notes);
  return <>
    {game.nextmoeWork && !game.details && <p className="form-note">在「编辑版本」中补全鲲资料，可查看角色图片、多语言简介和在线资源。</p>}
    <GamePages label="简介语言" pages={pages.map(i => ({
      title:Object.hasOwn(languages,i.lang) ? languages[i.lang] : i.lang,
      body:<p className="game-text">{i.text.replace(/^[─–—-]{6,}\s*$/gm, '').replace(/\n{3,}/g, '\n\n')}</p>,
    }))}/>
  </>;
}

export function Characters({game}:{game?:GameMetadata}) {
  const [selected,select] = useState<number>();
  const rows = game && roster(game);
  const active = rows?.find(row=>row.id === selected);
  const source = active && game?.details?.cast[active.id];
  const url = active?.image || source?.figure || source?.portrait;
  return rows?.length ? <>
    <div className="game-cast">{rows.map(row=>{
      const entry = game?.details?.cast[row.id];
      return <article key={row.id}>
        <CharacterBody row={row} details={game?.details}/>
        {(row.image || entry?.figure || entry?.portrait) && <button type="button" className="cast-enlarge"
          aria-label={'查看立绘 '+row.name} onClick={()=>select(row.id)}/>}
      </article>;
    })}</div>
    {active && url && createPortal(<Modal title={(active.translated ?? source?.translated) || active.name}
      className="game-viewer" onClose={()=>select(undefined)}>
      <img alt={active.name} src={url} referrerPolicy="no-referrer" onError={e=>{
        if (source?.portrait && e.currentTarget.src !== source.portrait) e.currentTarget.src=source.portrait;
      }}/>
    </Modal>,document.body)}
  </> : <p className="utility-copy">暂无角色资料</p>;
}

export function Staff({game}:{game?:GameMetadata}) {
  const staff = staffGroups(game?.staff ?? '');
  return staff.length ? <dl className="game-staff">
      {staff.map(({role,names})=><div key={role}><dt>{role}</dt><dd>
        {names.map(name=><span key={name}>{name}</span>)}
      </dd></div>)}</dl> : <p className="utility-copy">暂无制作人员资料</p>;
}

export function GameTabs({tab,tabs,content}: {tab:string; tabs:{id:string}[]; content:EditionContent}) {
  const game = content.game;
  return tabs.map(({id}) => {
    let page;
    switch (id) {
      case 'characters': page=<Characters game={game}/>; break;
      case 'staff': page=<Staff game={game}/>; break;
      case 'gallery': page=game && <GameGallery game={game}/>; break;
      case 'sites': page=<GameSites details={game?.details}/>; break;
      default: return null;
    }
    return <div key={id} inert={tab !== id}>{page}</div>;
  });
}
