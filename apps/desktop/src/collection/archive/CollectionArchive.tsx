import { useEffect, useState } from 'react';
import { errorMessage } from '../../library/gateway';
import type { LibraryCopy } from '../../library/types';
import { DisclosureBody } from '../../ui/DisclosureBody';
import { SwitchPane } from '../../ui/SwitchPane';
import { ArchiveDiscs } from './ArchiveDiscs';
import { ArchiveEditor } from './ArchiveEditor';
import { DisplayShelf } from './DisplayShelf';
import { completeness, conditions, kinds, label, newEntry, states, type Archive, type Entry } from './records';
import { getArchive, saveArchive } from './gateway';
import './archive.css';

type Actions = { entries: Entry[]; edit(row: Entry): void };

export function Accessories({ entries: rows, edit }: Actions) {
  const {held, expected, unknown} = completeness(rows);
  const pictured=rows.filter(row=>row.photos.length);
  const plain=rows.filter(row=>!row.photos.length);
  const [open,setOpen] = useState('');
  return <>
    <div className="archive-bar"><strong className="accessory-heading">附件</strong><span>{expected ? '已确认持有 '+held+' / '+expected+' 件' : ''}{unknown ? ' · '+unknown+' 项待确认' : ''}</span>
      <button type="button" className="text-button" onClick={()=>edit(newEntry())}>添加附件</button></div>
    {!rows.length && <p className="utility-copy">还没有附件。可添加腰封、歌词本、生写真或其他特典。</p>}
    <DisplayShelf entries={pictured} edit={edit}/>
    {!!pictured.length && !!plain.length && <strong className="archive-others">其他附件</strong>}
    {plain.map(row=>{
      const a = row.details.record;
      const active = row.id === open;
      return <section className="archive-row" key={row.id}>
        <button type="button" className="archive-summary" aria-controls={row.id} aria-expanded={active} onClick={()=>setOpen(active ? '' : row.id)}>
          <strong>{label(a)}<small>{[a.name && kinds[a.kind],a.shared && '共用清单',row.details.condition && conditions[row.details.condition]].filter(Boolean).join(' · ')}</small></strong>
          <span>{states[a.state]}{a.state !== 'excluded' && ' · '+(a.state === 'unknown' ? '–' : a.quantity)+' / '+a.expected}</span>
        </button>
        <DisclosureBody id={row.id} open={active}>
          {row.details.notes && <p>{row.details.notes}</p>}
          <button type="button" className="text-button" onClick={()=>edit(row)}>编辑附件</button>
        </DisclosureBody>
      </section>;
    })}
  </>;
}

export function CollectionArchive({item, enabled, onSaved}: {item: LibraryCopy; enabled: boolean; onSaved(): Promise<void>}) {
  const [archive,setArchive] = useState<Archive>();
  const [error,setError] = useState('');
  const [editing,edit] = useState<Entry>();
  const [visited, setVisited] = useState(enabled);
  useEffect(()=>{
    if (!enabled || archive || error) return;
    setVisited(true);
    let current = true;
    getArchive(item.id).then(data=>{if(current) setArchive(data);},cause=>{if(current) setError(errorMessage(cause));});
    return ()=>{current=false;};
  },[item.id,enabled,archive,error]);
  const existing = !!editing && !!archive?.entries.includes(editing);
  return <div className="archive">
    {(enabled || visited) && <ArchiveDiscs item={item} onSaved={onSaved}/>}
    {error && <p className="form-error" role="alert">{error} <button onClick={()=>setError('')}>重试</button></p>}
    {archive && <SwitchPane><Accessories entries={archive.entries} edit={edit}/></SwitchPane>}
    {editing && archive && <ArchiveEditor initial={editing} existing={existing} customNames={archive.customNames}
      title={existing ? '编辑附件' : '添加附件'}
      onClose={()=>edit(undefined)} onSave={async(row,remove)=>setArchive(await saveArchive(item,archive.revision,row,remove))}/>}
  </div>;
}
