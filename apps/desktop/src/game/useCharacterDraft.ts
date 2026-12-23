import { useRef, useState } from 'react';
import type { GameMetadata } from './catalog';
import { defaultRows, roster, writeRows, type Row } from './characterOrder';
import { editRoster } from './characterText';

type Draft = Pick<GameMetadata,'characters'|'characterCards'>;
type Step = {snapshot:Draft;removed:Row[];manual?:number[]};

export function useCharacterDraft(game:GameMetadata,onChange:(game:GameMetadata)=>void) {
  const rows = roster(game);
  const history = useRef<Step[]>([]);
  const removed = useRef<Row[]>([]);
  const blank = useRef<{line:number;row:Row}|null>(null);
  const [manual,setManual] = useState<number[]>();
  const [error,fail] = useState('');
  const defaults = defaultRows(rows,game.details);
  const main = (r:Row)=>Number((r.role ?? game.details?.cast[r.id]?.role)==='main');
  const priority = [...rows].sort((a,b)=>main(b)-main(a));
  const unchanged = (next:Row[])=>next.every((r,i)=>r.id===rows[i].id);

  function commit(next:Row[],text?:string,order?:number[],detached:Row[]=removed.current) {
    if (next.reduce((n,r)=>n+(r.image?.length ?? 0),0)>8*1024*1024) {
      fail('本版本自定义立绘已超过 8 MB，请缩小图片再试');
      return false;
    }
    const snapshot = {characters:game.characters,characterCards:game.characterCards};
    history.current = [...history.current.slice(-29),{snapshot,removed:removed.current,manual}];
    setManual(order);removed.current=detached;blank.current=null;fail('');
    onChange(writeRows(game,next,text));
    return true;
  }

  function edit(text:string,caret:number) {
    const result=editRoster(game,text,caret,removed.current);
    const at=text.slice(0,caret).split('\n').length-1;
    const old=game.characters.split('\n'), lines=text.split('\n');
    const i=lines.slice(0,at).filter(Boolean).length;
    const anchor=blank.current;
    if (anchor && anchor.line===at && !old[at] && lines[at] && old.length===lines.length) {
      result.rows[i]={...anchor.row,name:lines[at]};
      result.removed=result.removed.filter(r=>r.id!==anchor.row.id);
    }
    const gap=old.length===lines.length && old[at] && !lines[at] ? {line:at,row:rows[i]} : null;
    if (commit(result.rows,text,undefined,result.removed)) blank.current=gap;
  }

  function undo() {
    const step = history.current.pop();
    if (!step) return;
    setManual(step.manual);removed.current=step.removed;blank.current=null;fail('');
    onChange({...game,...step.snapshot});
  }

  function togglePriority() {
    if (!manual) commit(priority,undefined,rows.map(r=>r.id));
    else {
      const positions = new Map(manual.map((id,i)=>[id,i]));
      commit([...rows].sort((a,b)=>positions.get(a.id)!-positions.get(b.id)!));
    }
  }
  function patch(id:number,change:Partial<Row>) {
    return commit(rows.map(r=>r.id===id ? {...r,...change} : r),undefined,manual);
  }
  return {rows,edit,commit,patch,undo,canUndo:!!history.current.length,error,fail,manual,togglePriority,
    canPrioritize:!!manual || !unchanged(priority),canReset:!unchanged(defaults),reset:()=>commit(defaults)};
}
