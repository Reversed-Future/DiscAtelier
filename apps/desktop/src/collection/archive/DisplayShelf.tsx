import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { useStaticArtwork } from '../../library/useStaticArtwork';
import { downloadActions } from '../../library/imageExport';
import { setContextActions } from '../../ui/contextActions';
import { Modal } from '../../ui/Modal';
import { reduced } from '../../ui/motion';
import { SwitchPane } from '../../ui/SwitchPane';
import { PhotoImage } from './ArchivePhotos';
import { label, states, conditions, type Entry, type Photo } from './records';
import './display.css';

function summary(entry:Entry) {
  const a=entry.details.record;
  return states[a.state]+(a.state==='excluded'?'':' · '+(a.state==='unknown'?'–':a.quantity)+' / '+a.expected);
}

// Keep the last decoded photo until its replacement is ready.
function Picture({photo,title,zoom=false}:{photo:Photo;title?:string;zoom?:boolean}) {
  const saved=useStaticArtwork('cover',photo.assetId);
  const url=photo.dataUrl || saved.url;
  const [shown,show]=useState({url:'',id:0});
  useLayoutEffect(()=>{
    if(!url || shown.url===url)return;
    let active=true;
    const next=new Image();
    next.src=url;
    void next.decode().then(()=>{if(active)show(prev=>({url,id:prev.id+1}));},()=>{});
    return ()=>{active=false;};
  },[url,shown.url]);
  const image=saved.failed ? <small>读取失败</small> :
    shown.url && <img src={shown.url} alt="" draggable={false}/>;
  return <span className="accessory-picture pane-stack" data-zoom={zoom} aria-busy={saved.loading}
    onContextMenu={event=>{
      // A previous photo can still be visible while the next one decodes.
      if(title && url && shown.url===url && !saved.failed)
        setContextActions(event,downloadActions('attachment',title,photo));
    }}>
    {reduced() ? <div>{image}</div> : <AnimatePresence>
      {image && <SwitchPane key={saved.failed?'failed':shown.id}>{image}</SwitchPane>}
    </AnimatePresence>}
  </span>;
}

function Gallery({entry,close,edit}:{entry:Entry;close():void;edit():void}) {
  const [index,select]=useState(0);
  const [zoom,setZoom]=useState(false);
  const photos=entry.display?[entry.display,...entry.photos]:entry.photos;
  const {record,condition,notes}=entry.details;
  const captions=photos.map((_,i)=>entry.display && !i ? '展示图' : '原图 '+(i+(entry.display?0:1)));
  const photoTitle=(i:number)=>label(record)+' · '+captions[i];
  const change=(n:number)=>{select(n);setZoom(false);};
  return createPortal(<Modal title={label(record)} onClose={close} className="accessory-gallery" wide>{dismiss=><>
    <div className="gallery-stage" data-zoom={zoom}>
      <button type="button" onClick={()=>setZoom(!zoom)} aria-label={zoom?'适应窗口':'原始大小'}
        onKeyDown={e=>{
          if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
            e.preventDefault();e.stopPropagation();
            change((index+(e.key==='ArrowLeft'?-1:1)+photos.length)%photos.length);
          }
        }}><Picture photo={photos[index]} title={photoTitle(index)} zoom={zoom}/></button>
    </div>
    {photos.length>1 && <div className="gallery-choices">
      {photos.map((photo,i)=><button key={i} type="button" aria-label={captions[i]} aria-pressed={index===i}
        title={captions[i]} onClick={()=>change(i)}><PhotoImage photo={photo} title={photoTitle(i)}/></button>)}
    </div>}
    <div className="archive-bar">
      <span>{[summary(entry),conditions[condition],record.shared?'共用清单':''].filter(Boolean).join(' · ')}</span>
      <button className="text-button" type="button" onClick={()=>void dismiss(()=>{close();edit();})}>编辑附件</button>
    </div>
    {notes && <p className="gallery-notes">{notes}</p>}
  </>}</Modal>,document.body);
}

function DisplayItem({row,open,edit}:{row:Entry;open():void;edit(entry:Entry):void}) {
  const reduced=useReducedMotion();
  const present=useIsPresent();
  const title=label(row.details.record);
  const photo=row.display || row.photos[0];
  return <motion.button inert={!present} type="button" layout={reduced?false:'position'}
    initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}}
    transition={{duration:reduced?0:.17,ease:[.23,1,.32,1]}}
    aria-label={'查看附件 '+title+' · '+summary(row)} title={title}
    onContextMenu={event=>setContextActions(event,[
      {label:'编辑附件',run:()=>edit(row)},
      ...downloadActions('attachment',title+(row.display?' · 展示图':' · 原图 1'),photo),
    ])}
    onClick={open}>
    <Picture photo={photo}/>
    <strong>{title}</strong><small>{summary(row)}</small>
  </motion.button>;
}

export function DisplayShelf({entries,edit}:{entries:Entry[];edit(entry:Entry):void}) {
  const [view,setView]=useState<Entry>();

  return <>
    <div className="accessory-shelf">
      <AnimatePresence initial={false}>
        {entries.map(row=><DisplayItem key={row.id} row={row} open={()=>setView(row)} edit={edit}/>)}
      </AnimatePresence>
    </div>
    {view && <Gallery entry={view} close={()=>setView(undefined)} edit={()=>edit(view)}/>}
  </>;
}
