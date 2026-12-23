import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Select } from '../ui/Select';
import { Icon } from '../ui/Icon';
import type { GameMetadata } from './catalog';
import { CharacterBody, roles, roleOptions } from './CharacterBody';
import { writeRows, type Row } from './characterOrder';
import { characterImage } from './characterImage';
import { useCharacterSort } from './useCharacterSort';

import { CharacterDialog } from './CharacterDialog';
import { useCharacterDraft } from './useCharacterDraft';
import { useModelDrop } from '../models/useModelDrop';
import { droppedImage } from './portraitTools';
import { errorMessage } from '../library/gateway';
import './character.css';

export function CharacterEditor({game,onChange,onBusy}:{
  game:GameMetadata; onChange(value:GameMetadata):void; onBusy(value:boolean):void;
}) {
  const draft = useCharacterDraft(game,onChange);
  const {rows,patch,fail,error} = draft;
  const [active,open]=useState<Row>();
  const reading=useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef(0);
  const selected = useRef<number | null>(null);
  const sort = useCharacterSort(rows,next=>draft.commit(next),open);
  const drop = useModelDrop(!!active || reading.current,(paths,target)=>{
    const id=target.closest('article')?.dataset.card;
    if (id) void upload(Number(id),()=>droppedImage(paths));
  },cause=>fail(errorMessage(cause)));

  useEffect(()=>{
    function undo(e:KeyboardEvent) {
      if (!e.ctrlKey || e.code!=='KeyZ' || e.shiftKey || e.isComposing || active || sort.preview || reading.current ||
        !list.current || list.current.closest('[inert],fieldset:disabled') || !draft.canUndo) return;
      e.preventDefault();e.stopPropagation();draft.undo();
    }
    window.addEventListener('keydown',undo,true);
    return ()=>window.removeEventListener('keydown',undo,true);
  });

  // Assigning a new value to a textarea can scroll its caret to the last line.
  useLayoutEffect(()=>{
    if (list.current && list.current !== document.activeElement) list.current.scrollTop = scroll.current;
  },[sort.preview,game.characters]);

  async function upload(id:number,load:()=>Promise<string>) {
    if (reading.current) return;
    reading.current=true;fail('');onBusy(true);
    try { patch(id,{image:await load()}); }
    catch (e) { fail(errorMessage(e)); }
    finally { reading.current=false;onBusy(false); }
  }

  return <div className="game-roster">
    <div className="game-bar"><span>角色名单</span>
      {error && <span className="form-error" role="alert">{error}</span>}
      <div className="cast-actions">
        <button type="button" className="text-button" title="Ctrl + Z" disabled={!draft.canUndo} onClick={draft.undo}>撤销</button>
        <button type="button" className="text-button" disabled={!draft.canPrioritize} onClick={draft.togglePriority}>{draft.manual?'手动排序':'主角优先'}</button>
        <button type="button" className="text-button" disabled={!draft.canReset} onClick={draft.reset}>恢复默认排序</button>
      </div>
    </div>
    <textarea ref={list} onScroll={e=>{scroll.current=e.currentTarget.scrollTop;}} aria-label="角色名单" rows={12} maxLength={24000} readOnly={!!sort.preview}
      value={sort.preview ? writeRows(game,sort.preview).characters : game.characters}
      onChange={e=>draft.edit(e.target.value,e.target.selectionStart)}/>
    <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="选择角色立绘"
      onChange={e=>{
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file && selected.current !== null) void upload(selected.current,()=>characterImage(file));
      }}/>
    <div ref={drop.region} className="roster-preview" data-drop={drop.hovered}>
      <div ref={sort.grid} className="game-cast cast-editor" {...sort.events}>
        {(sort.preview ?? rows).map((row,i)=>{
          const source = game.details?.cast[row.id];
          const role = row.role ?? source?.role ?? '';
          const original = source?.figure || source?.portrait;
          const action = original || row.image ? '更换立绘' : '上传立绘';
          const undo = original ? '恢复原图' : '移除立绘';
          return <article key={row.id} tabIndex={0} aria-label={row.name} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            data-card={row.id} title="点击编辑，拖动排序，或按 Alt + ← / → 移动"
            onPaste={e=>{const file=e.clipboardData.files[0];if(file){e.preventDefault();void upload(row.id,()=>characterImage(file));}}}
            onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const file=e.dataTransfer.files[0];if(file)void upload(row.id,()=>characterImage(file));}} onPointerDown={e=>sort.start(e,i)} onKeyDown={e=>sort.key(e,i)}>
            <CharacterBody row={row} details={game.details} editing/>
            <Select className="cast-role" label={row.name+' 身份'} options={roleOptions}
              value={Object.hasOwn(roles,role) ? role : ''} onChange={value=>patch(row.id,{role:value})}/>
            <div className="cast-art-actions">
              <button type="button" title={action} aria-label={row.name+' '+action}
                onClick={()=>{selected.current = row.id; input.current?.click();}}>
                <Icon name={original || row.image ? 'edit' : 'plus'}/>
              </button>
              {row.image && <button type="button" title={undo} aria-label={row.name+' '+undo}
                onClick={()=>patch(row.id,{image:undefined})}><Icon name={original ? 'repeat' : 'close'}/></button>}
            </div>
          </article>;
        })}
      </div>
    </div>
    {active && <CharacterDialog row={active} source={game.details?.cast[active.id]} close={()=>open(undefined)}
      apply={value=>patch(active.id,value)}/>}
  </div>;
}
