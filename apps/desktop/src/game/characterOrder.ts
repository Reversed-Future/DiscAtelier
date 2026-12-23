import type { GameMetadata } from './catalog';
import type { GameDetails } from './supplement';

type Card = NonNullable<GameMetadata['characterCards']>[number];
export type Row = Card & {name: string};
// Local IDs 0..1023 refer to the immutable imported cast. The contract caps it at 1024.
const manualStart = 1024;
const lines = (text:string) => text.split('\n').filter(Boolean);

export function roster(game:GameMetadata):Row[] {
  const cards = game.characterCards;
  if (!cards?.length) return matchNames(game.characters,game.details);
  return lines(game.characters).map((name,i)=>({name,...cards[i]}));
}

// Occurrences are consumed once, so namesakes keep distinct voices and artwork.
export function matchNames(text:string, details?:GameDetails, previous:Row[] = []):Row[] {
  const available = new Map<string,Row[]>();
  const used = new Set<number>();
  let next = manualStart;
  function add(row:Row) {
    if (used.has(row.id)) return;
    used.add(row.id);
    next = Math.max(next,row.id+1);
    if (!available.has(row.name)) available.set(row.name,[]);
    available.get(row.name)!.push(row);
  }
  previous.forEach(add);
  details?.cast.forEach(({name},id)=>add({name,id}));
  return lines(text).map(name=>available.get(name)?.shift() ?? {name,id:next++});
}

export function writeRows(game:GameMetadata,rows:Row[],text?:string):GameMetadata {
  let i = 0;
  return {...game,
    characters:text ?? game.characters.split('\n').map(line=>line ? rows[i++].name : '').join('\n'),
    characterCards:rows.map(({name:_,...card})=>card),
  };
}

export function moveRow(rows:Row[],from:number,to:number) {
  if (from === to || from < 0 || to < 0 || to >= rows.length) return rows;
  const result = rows.slice();
  result.splice(to,0,...result.splice(from,1));
  return result;
}

export function defaultRows(rows:Row[],details?:GameDetails) {
  const rank = (row:Row) => details?.cast.length && row.id >= manualStart ? manualStart : row.id;
  return [...rows].sort((a,b)=>rank(a)-rank(b));
}

// Imported slots are stable within an edition. Refresh uniquely named sources in
// place, retaining the original slots for deleted, missing and ambiguous names.
export function withCast(game:GameMetadata,details:GameDetails) {
  const prior = game.details?.cast ?? [];
  const old = roster(game);
  if (!prior.length) {
    if (!details.cast.length) return {...game,details};
    if (!game.characters && !game.characterCards)
      return {...game,details,characters:details.cast.map(c=>c.name).join('\n')};
    if (!game.characterCards) return {...game,details};
    const matched = matchNames(game.characters,details);
    return writeRows({...game,details},old.map((row,i)=>({...row,
      id:matched[i].id < manualStart ? matched[i].id : row.id})));
  }
  const cast = prior.slice();
  const additions:Row[] = [];
  const count = (entries:GameDetails['cast'],name:string)=>entries.filter(c=>c.name === name).length;
  for (const entry of details.cast) {
    const index = prior.findIndex(c=>c.name === entry.name);
    if (index >= 0) {
      if (count(prior,entry.name) === 1 && count(details.cast,entry.name) === 1) cast[index] = entry;
    } else if (cast.length < manualStart && !old.some(row=>row.name === entry.name)) {
      additions.push({id:cast.length,name:entry.name});
      cast.push(entry);
    }
  }
  const updated = {...game,details:{...details,cast}};
  const text = [game.characters,...additions.map(row=>row.name)].filter(Boolean).join('\n');
  return writeRows(updated,[...old,...additions],text);
}
