import { useEffect, useState } from 'react';
import { ArchiveEditor } from './ArchiveEditor';
import { Accessories } from './CollectionArchive';
import { getArchiveNames } from './gateway';
import type { Entry } from './records';

export function DraftAccessories({ entries, onChange, copyOnly }: {
  entries: Entry[]; onChange(next: Entry[]): void; copyOnly: boolean;
}) {
  const [editing, edit] = useState<Entry>();
  const [names, setNames] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    getArchiveNames().then(values => { if (active) setNames(values); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const existing = !!editing && entries.includes(editing);
  const custom = entries.map(row => row.details.record).filter(r => r.kind === 'custom').map(r => r.name.trim());
  return <div className="archive">
    <p className="utility-copy">{copyOnly && '已沿用同版碟面和共用清单。'}附件将在点击「加入收藏」后一起保存。</p>
    <Accessories entries={entries} edit={edit}/>
    {failed && <p role="status" className="form-note">未能读取已用附件名称，仍可手动填写。</p>}
    {editing && <ArchiveEditor draft initial={editing} existing={existing} title={existing ? '编辑附件' : '添加附件'}
      customNames={[...new Set([...names, ...custom])]} onClose={() => edit(undefined)}
      onSave={async (row, remove) => {
        if (remove) onChange(entries.filter(entry => entry.id !== row.id));
        else if (existing) onChange(entries.map(entry => entry.id === row.id ? row : entry));
        else onChange([...entries, row]);
      }}/>}
  </div>;
}
