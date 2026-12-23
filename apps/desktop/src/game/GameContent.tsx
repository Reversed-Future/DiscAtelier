import { useState } from 'react';
import type { Descriptor, EditionDraft } from '../library/types';
import { mediumLabel } from '../library/mediumLabel';
import type { EditionContent } from '../metadata/gateway';
import { emptyGame, languages, type GameMetadata } from './catalog';
import { introductionPages } from './supplement';
import { CharacterEditor } from './CharacterEditor';
import { Staff } from './GameDetails';
import { galleryGroups, hasSites } from './detailTabs';
import { GameGallery } from './GameGallery';
import { GamePages } from './GamePages';
import { GameSites } from './GameSites';

interface Draft {
  content: EditionContent;
  onChange(value: EditionContent): void;
}

function Introductions({content,onChange}:Draft) {
  const game = content.game;
  const details = game?.details;
  // Keep slots stable while typing, even when two translations have identical text.
  const [slots] = useState(()=>{
    const rows = introductionPages(details,content.notes);
    const primary = details?.intros.findIndex(row=>row.text === content.notes) ?? -1;
    return rows.map(row=>({lang:row.lang,index:details?.intros.indexOf(row) ?? -1,primary}));
  });
  if (!details?.intros.length || !game) return <label>简介
    <textarea rows={8} maxLength={24000} value={content.notes} onChange={e=>onChange({...content,notes:e.target.value})}/>
  </label>;
  return <section className="game-intro-editor">
    <GamePages label="简介语言" pages={slots.map(({lang,index,primary})=>{
      const title = Object.hasOwn(languages,lang) ? languages[lang] : lang;
      return {title,body:<label>{slots.length === 1 ? title+'简介' : '简介'}
        <textarea rows={8} maxLength={24000} aria-label={title+'简介'}
          value={index < 0 ? content.notes : details.intros[index].text}
          onChange={event=>{
            const text = event.target.value;
            if (index < 0) { onChange({...content,notes:text}); return; }
            const intros = details.intros.map((row,i)=>i === index ? {...row,text} : row);
            onChange({...content,notes:index === primary ? text : content.notes,game:{...game,details:{...details,intros}}});
          }}/>
      </label>};
    })}/>
  </section>;
}

export function GameContent({content,onChange,edition,onEdition,carriers,onBusy}: Draft & {
  onBusy(value:boolean):void;
  edition:EditionDraft; onEdition(value:EditionDraft):void; carriers:Descriptor[];
}) {
  const game = content.game ?? emptyGame();
  function field(key:keyof Pick<GameMetadata,'localizedTitle'|'platform'|'region'|'released'|'language'|'publisher'|'rating'>,title:string) {
    return <label>{title}<input maxLength={200} value={game[key]}
      onChange={e=>onChange({...content,game:{...game,[key]:e.target.value}})}/></label>;
  }
  function identity(key:'title'|'creator'|'editionLabel'|'barcode'|'catalogNumber',title:string) {
    return <label>{title}<input maxLength={200} value={edition[key]}
      onChange={e=>onEdition({...edition,[key]:e.target.value})}/></label>;
  }
  const basics = <>
    <div className="game-facts">
      {identity('title','名称')}{field('localizedTitle','中文名')}{identity('editionLabel','版本')}
      {identity('creator','开发商')}{field('publisher','发行商')}{field('released','本版发售日期')}
      {field('platform','平台')}{field('region','发行地区')}{field('language','语言')}
      {field('rating','年龄分级')}{identity('barcode','条码')}{identity('catalogNumber','品番')}
    </div>
    <Introductions content={content} onChange={onChange}/>
    <dl className="metadata">
      {!!edition.media.length && <div><dt>载体</dt><dd>{edition.media.map(m=>mediumLabel(m,carriers)).join(' / ')}</dd></div>}
      {!!edition.tags?.length && <div><dt>自定义标签</dt><dd>{edition.tags.join('、')}</dd></div>}
    </dl>
  </>;
  return <div className="game-copy">
    <GamePages label="游戏作品资料" scrollable pages={[
      {title:'基本资料',body:basics},
      {title:'角色',body:<CharacterEditor game={game} onBusy={onBusy} onChange={value=>onChange({...content,game:value})}/>},
      {title:'制作人员',body:<div className="game-roster">
        <div className="game-bar">制作人员名单</div>
        <textarea aria-label="制作人员名单" rows={12} maxLength={24000} value={game.staff}
          onChange={e=>onChange({...content,game:{...game,staff:e.target.value}})}/>
        <div className="roster-preview"><Staff game={game}/></div>
      </div>},
      ...(galleryGroups(game).length ? [{title:'图库',body:<GameGallery game={game}/>}]:[]),
      ...(hasSites(game.details)
        ? [{title:'站点与资源',body:<GameSites details={game.details}/>}]:[]),
    ]}/>
  </div>;
}
