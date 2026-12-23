import { galleryGroups } from './detailTabs';
import { useShowRatedImages } from './imagePreference';
import { Icon } from '../ui/Icon';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../ui/Modal';
import { GamePages } from './GamePages';
import type { GameMetadata } from './catalog';

function FrostedImage({url,label,shown,toggle,open}:{
  url:string; label:string; shown:boolean; toggle():void; open():void;
}) {
  const main = useRef<HTMLButtonElement>(null);
  const [state,setState] = useState<'pending'|'ready'|'failed'>('pending');
  const [attempt,retry] = useState(0);
  const clear = shown && state === 'ready';
  const action = state === 'failed' ? '重试加载' : clear ? '打开' : shown ? '取消显示' : '已满 18 岁，显示';
  return <div className="game-frost" data-clear={clear} data-ready={state === 'ready'}>
    <button type="button" ref={main} className="game-image" aria-label={action+label}
      onClick={event=>{
        if (state === 'failed') { setState('pending'); retry(n=>n+1); return; }
        if (!clear) toggle();
        else if (event.detail < 2) open();
      }}>
      <img key={attempt} src={url} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer"
        onLoad={()=>setState('ready')} onError={()=>setState('failed')}/>
      <span className="game-glass" aria-hidden="true">
        <span>{state === 'failed' ? '加载失败，点击重试' : <><Icon name="eyeOff"/>18+</>}</span>
        <LoadingIndicator active={shown && state === 'pending'}/>
      </span>
    </button>
    <button type="button" className="game-conceal" inert={!clear} aria-label={'隐藏'+label} title="重新隐藏"
      onClick={()=>{main.current?.focus({preventScroll:true});toggle();}}><Icon name="eyeOff"/></button>
  </div>;
}

interface ImageListProps {
  game:GameMetadata; urls:string[]; title:string; choose?:(url:string)=>void;
}

export function GameImages(props:ImageListProps) {
  const show = useShowRatedImages();
  return <ImageList key={String(show)} {...props} show={show}/>;
}

function ImageList({game,urls,title,choose,show}: ImageListProps & {show:boolean}) {
  const [shown,setShown] = useState<Set<string>>(()=>new Set(show ? game.details?.restricted : []));
  const [index,setIndex] = useState<number>();
  const restricted = new Set(game.details?.restricted);
  const masked = urls.filter(url=>restricted.has(url));
  const anyShown = masked.some(url=>shown.has(url));
  function toggle(url:string) {
    setShown(previous=>{
      const next = new Set(previous);
      if (next.has(url)) next.delete(url); else next.add(url);
      return next;
    });
  }
  return <>
    {masked.length > 0 && <div className="game-bar game-mask">
      <button className="text-button" type="button" onClick={()=>setShown(new Set(anyShown ? [] : masked))}>
        {anyShown?'隐藏分级图片':'已满 18 岁，全部显示'}</button>
    </div>}
    <div className="game-gallery">{urls.map((url,i)=>{
      const label = title+' '+(i+1);
      const open = () => choose ? choose(url) : setIndex(i);
      return restricted.has(url)
        ? <FrostedImage key={url} url={url} label={label} shown={shown.has(url)} toggle={()=>toggle(url)} open={open}/>
        : <button className="game-image" type="button" key={url} onClick={open}>
            <img src={url} alt={label} loading="lazy" referrerPolicy="no-referrer"/>
          </button>;
    })}</div>
    {index !== undefined && urls[index] && createPortal(
      <Modal title={title+' · '+(index+1)+' / '+urls.length} className="game-viewer" onClose={()=>setIndex(undefined)}>
        <img alt={title} src={urls[index]} referrerPolicy="no-referrer"/>
      </Modal>, document.body)}
  </>;
}
export function GameGallery({game}:{game:GameMetadata}) {
  const pages = galleryGroups(game).map(p=>({title:p.name+' · '+p.urls.length,body:<GameImages game={game} urls={p.urls} title={p.name}/>}));
  return pages.length ? <GamePages pages={pages} label="图库分类"/> : <p className="utility-copy">暂无作品图片</p>;
}
