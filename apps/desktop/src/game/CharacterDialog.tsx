import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { Modal } from '../ui/Modal';
import { useDraftChanges } from '../ui/useEditorGuard';
import { SwitchPane } from '../ui/SwitchPane';
import { Select } from '../ui/Select';
import { useModelDrop } from '../models/useModelDrop';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import type { GameDetails } from './supplement';
import type { Row } from './characterOrder';
import { characterImage } from './characterImage';
import { center, crop, cutout, droppedImage, type Framing } from './portraitTools';
import { roleOptions } from './CharacterBody';

type Art = {image?:string; masked?:string; frame:Framing};
const clamp = (v:number,max:number)=>Math.max(-max,Math.min(max,v));
export function CharacterDialog({row,source,close,apply}:{
  row:Row;source?:GameDetails['cast'][number];close():void;apply(row:Row):boolean;
}) {
  const [name,setName] = useState(row.name);
  const [translated,translate] = useState(row.translated ?? source?.translated ?? '');
  const [voices,cast] = useState((row.voices ?? source?.voices ?? []).join('、'));
  const [role,choose] = useState(row.role ?? source?.role ?? '');
  const [art,setArt] = useState<Art>({image:row.image,frame:center});
  const undo = useRef<Art[]>([]);
  const [error,fail] = useState('');
  const [model,installed] = useState<boolean>();
  const [busy,working] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const grip = useRef<{x:number;y:number;start:Art}|null>(null);
  const original = source?.figure || source?.portrait;
  const url = art.masked || art.image || original;
  const {x,y,zoom} = art.frame;
  const changed = x !== 0 || y !== 0 || zoom !== 1;
  const [fallback,useFallback] = useState(false);
  const visible = fallback && !art.masked && !art.image ? source?.portrait : url;
  useEffect(()=>{void invoke<boolean>('accessory_model_ready').then(installed,()=>installed(false));},[]);
  function saveStep(step:Art) {
    undo.current = [...undo.current.slice(-11),step];
  }
  function update(next:Art) {
    saveStep(art);setArt(next);fail('');
  }
  async function run(task:()=>Promise<void>) {
    if (busy) return;
    working(true);fail('');
    try { await task(); } catch(e) { fail(errorMessage(e)); } finally { working(false); }
  }
  function replace(load:()=>Promise<string>) {
    void run(async()=>{update({image:await load(),frame:center});});
  }
  function read(file:File) { replace(()=>characterImage(file)); }
  const drop = useModelDrop(busy,paths=>replace(()=>droppedImage(paths)),cause=>fail(errorMessage(cause)));
  async function removeBackground() {
    if (!visible) return;
    if (art.masked) { update({...art,masked:undefined});return; }
    if (!model) { await invoke<void>('accessory_model_download'); installed(true); }
    update({...art,masked:await cutout(visible)});
  }
  const setZoom = (v:number)=>setArt({...art,frame:{x,y,zoom:Math.max(.5,Math.min(4,v))}});
  const hasChanges = useDraftChanges({ name, translated, voices, role, art });
  return createPortal(<Modal title="编辑角色" hasChanges={hasChanges} className="character-dialog" busy={busy} onClose={close}>
    {dismiss=><form onSubmit={e=>{
      e.preventDefault();e.stopPropagation();
      if (!name.trim()) {fail('请填写角色原名');return;}
      const cv = voices.split('、').map(s=>s.trim()).filter(Boolean);
      if (cv.length>100) {fail('配音演员最多填写 100 位');return;}
      void run(async()=>{
        const image = visible && changed ? await crop(visible,art.frame) : art.masked || art.image;
        const value = {...row,name:name.trim(),image};
        if (role !== (source?.role ?? '')) value.role = role; else value.role = undefined;
        if (translated !== (source?.translated ?? '')) value.translated = translated; else value.translated = undefined;
        if (voices !== (source?.voices ?? []).join('、')) value.voices = cv; else value.voices = undefined;
        if (!apply(value)) throw Error('本版本自定义立绘已超过 8 MB，请缩小图片再试');
        await dismiss(close);
      });
    }} onKeyDown={e=>{
      e.stopPropagation();
      if (busy || !e.ctrlKey || e.code !== 'KeyZ' || e.target instanceof HTMLInputElement && e.target.type === 'text') return;
      e.preventDefault();
      const step = undo.current.pop();if (step) setArt(step);
    }} onPaste={e=>{
      const file = e.clipboardData.files[0];
      if (file) { e.preventDefault();e.stopPropagation();read(file); }
    }}>
      <fieldset disabled={busy}>
        <div className="character-workspace">
          <div ref={drop.region} className="character-frame" data-drop={drop.hovered} tabIndex={0}
            title="拖动取景，滚轮缩放。可拖入或粘贴图片" onDragOver={e=>e.preventDefault()}
            onDrop={e=>{e.preventDefault();if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]);}}
            onPointerDown={e=>{
              if (!visible || busy || e.button!==0) return;
              grip.current={x:e.clientX,y:e.clientY,start:art};
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e=>{
              const g=grip.current;
              if (!g || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const pos=g.start.frame;
              const limit=(zoom+1)/2;
              setArt({...art,frame:{zoom,x:clamp(pos.x+(e.clientX-g.x)/e.currentTarget.clientWidth,limit),
                y:clamp(pos.y+(e.clientY-g.y)/e.currentTarget.clientHeight,limit)}});
            }}
            onLostPointerCapture={()=>{if(grip.current && grip.current.start!==art) saveStep(grip.current.start);grip.current=null;}}
            onWheel={e=>{if(visible && !busy){saveStep(art);setZoom(zoom*Math.exp(-e.deltaY*.001));}}}>
            <AnimatePresence initial={false}>
              {visible ? <SwitchPane key={visible}><img src={visible} alt="立绘预览" draggable={false} referrerPolicy="no-referrer"
                onError={()=>{if (source?.portrait && visible!==source.portrait) useFallback(true);else fail('无法读取立绘，请选择本地图片');}}
                style={{transform:'translate('+x*100+'%,'+y*100+'%) scale('+zoom+')'}}/></SwitchPane>
                : <SwitchPane key="empty"><button type="button" onClick={()=>input.current?.click()}>点击、拖入或粘贴立绘</button></SwitchPane>}
            </AnimatePresence>
          </div>
          <div className="character-scale">
            <input type="range" aria-label="立绘缩放" min="0.5" max="4" step="0.01" disabled={!visible} value={zoom}
              onPointerDown={()=>saveStep(art)} onKeyDown={()=>saveStep(art)} onChange={e=>setZoom(Number(e.target.value))}/>
            <output>{Math.round(zoom*100)}%</output>
            <button type="button" className="text-button" disabled={!changed} onClick={()=>update({...art,frame:center})}>重置</button>
          </div>
        </div>
        <div className="character-fields">
          <label>原名<input autoFocus maxLength={500} value={name} onChange={e=>setName(e.target.value)}/></label>
          <label>译名<input maxLength={500} value={translated} onChange={e=>translate(e.target.value)}/></label>
          <label>CV<input maxLength={1000} placeholder="多位用顿号分隔" value={voices} onChange={e=>cast(e.target.value)}/></label>
          <div>身份<Select label="角色身份" value={roleOptions.some(o=>o.id===role)?role:''} options={roleOptions} onChange={choose}/></div>
          <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp"
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) read(file);}}/>
          <div className="character-tools">
            <button type="button" className="text-button" onClick={()=>input.current?.click()}>选择立绘</button>
            <button type="button" className="text-button" disabled={!visible || model===undefined}
              onClick={()=>void run(removeBackground)}>{art.masked?'恢复背景':model?'AI 抠图':'下载抠图模型并抠图'}</button>
            {art.image && <button type="button" className="text-button" onClick={()=>update({frame:center})}>{original?'恢复原图':'移除立绘'}</button>}
          </div>
        </div>
      </fieldset>
      <div className="form-footer"><span role="alert" className="form-error">{error}</span>
        <button type="button" className="text-button" disabled={busy} onClick={()=>void dismiss()}>取消</button>
        <button className="solid-button" disabled={busy} type="submit">应用修改</button>
      </div>
    </form>}
  </Modal>,document.body);
}
