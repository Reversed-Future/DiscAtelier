import { matchNames, roster, type Row } from './characterOrder.ts';
import type { GameMetadata } from './catalog';

// Anchor unchanged lines on both sides of the insertion caret. A name alone
// cannot distinguish deleting the first occurrence from deleting the second.
export function editRoster(game:GameMetadata,text:string,caret:number,removed:Row[]) {
  const before = game.characters.split('\n');
  const after = text.split('\n');
  const pool = roster(game);
  const line = text.slice(0,caret).split('\n').length-1;
  const atStart = !caret || text[caret-1] === '\n';
  let start = 0, end = 0;
  while (start < line + Number(!atStart && caret === text.length) && start < before.length && before[start] === after[start]) start++;
  while (end < Math.min(before.length-start,after.length-start,after.length-line-(atStart?0:1))
    && before.at(-1-end) === after.at(-1-end)) end++;
  // Whole-list paste can also replace a single line with the caret at the end.
  if (before.length === after.length) {
    while (end < before.length-start && before.at(-1-end) === after.at(-1-end)) end++;
  }
  const left = before.slice(0,start).filter(Boolean).length;
  const right = before.slice(before.length-end).filter(Boolean).length;
  const changed = pool.slice(left,pool.length-right);
  const names = after.slice(start,after.length-end).filter(Boolean);
  const outside = [...pool.slice(0,left),...pool.slice(pool.length-right)];
  const locked = new Set(outside.map(r=>r.id));
  const available = [...changed,...removed].filter(r=>!locked.has(r.id));
  let next = [...pool,...removed].reduce((n,r)=>Math.max(n,r.id+1),1024);
  const existing = new Set(available.map(r=>r.id));
  const free = matchNames(names.join('\n'),game.details,available);
  const used = new Set(locked);
  const middle = names.map((name,i)=>{
    let row = free[i];
    if (changed.length === 1 && names.length === 1 && before.length === after.length)
      row = {...changed[0],name};
    else if (used.has(row.id) || (row.id >= 1024 && !existing.has(row.id)))
      row = {name,id:next++};
    used.add(row.id);
    return row;
  });
  return {
    rows:[...pool.slice(0,left),...middle,...pool.slice(pool.length-right)],
    removed:available.filter(row=>!used.has(row.id)),
  };
}
