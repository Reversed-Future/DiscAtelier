import { useRef } from 'react';
import SquishSwitch from '../../ui/SquishSwitch';
import { DisclosureBody } from '../../ui/DisclosureBody';
import { Select } from '../../ui/Select';
import { accessoryTypes, conditions, countState, kinds, options, states, type Accessory, type Entry } from './records';

function Choice<K extends string>({ title, value, values, change, wide }: { title: string; wide?: boolean; value: K; values: Record<K,string>; change(v: K): void }) {
  return <label className={wide ? 'archive-wide' : undefined}>{title}<Select label={title} value={value} options={options(values)} onChange={v => change(v as K)}/></label>;
}
type AccessoryProps = { a: Accessory; change(patch: Partial<Accessory>): void };

function NameField({ a, change }: AccessoryProps) {
  return <label>名称<input maxLength={120} placeholder={a.kind === 'custom' ? '输入附件名称' : kinds[a.kind]}
    value={a.name} onChange={e => change({ name: e.target.value })}/></label>;
}

function AccessoryType({ a, change, customNames }: AccessoryProps & { customNames: string[] }) {
  const types = accessoryTypes(customNames);
  const selected = types.find(t => t.kind === a.kind && t.name === a.name.trim())?.id ?? a.kind;
  const drafts = useRef(new Map<string, string>());
  function choose(id: string) {
    const next = types.find(t => t.id === id);
    if (!next || selected === id) return;
    drafts.current.set(selected, a.name);
    change({
      kind: next.kind,
      name: next.name || drafts.current.get(id) || '',
      shared: a.kind === next.kind ? a.shared : next.kind !== 'shop',
    });
  }
  return <label>附件类型<Select label="附件类型" value={selected} options={types} onChange={choose}/></label>;
}

export function ArchiveFields({ a, change, customNames }: AccessoryProps & { customNames: string[] }) {
  function state(value: Accessory['state']) {
    if (value === 'partial') {
      const expected = Math.max(2, a.expected);
      change({ state: value, expected, quantity: Math.max(1, Math.min(expected - 1, a.quantity)) });
    } else change({ state: value, quantity: value === 'complete' ? a.expected : 0 });
  }
  return <>
    <div className="archive-fields">
      <AccessoryType a={a} change={change} customNames={customNames}/>
      <Choice title="持有状态" value={a.state} values={states} change={state}/>
      <Counts a={a} change={change}/>
    </div>
    <DisclosureBody id="archive-custom-name" open={a.kind === 'custom'}>
      <div className="archive-fields"><NameField a={a} change={change}/></div>
    </DisclosureBody>
  </>;
}

function Counts({ a, change }: AccessoryProps) {
  return <>
    <label>应有数量<input type="number" min="1" max="9999" value={a.expected || ''} onChange={e => {
      const expected = Number(e.target.value);
      change({ expected, state: a.quantity ? countState(a.quantity, expected) : a.state });
    }}/></label>
    <label>实有数量<input type="number" min="0" max="9999" value={a.quantity || ''} placeholder="0" onChange={e => {
      const quantity = Number(e.target.value);
      change({ quantity, state: countState(quantity, a.expected) });
    }}/></label>
  </>;
}
export function ArchiveOptions({ details, change }: { details: Entry['details']; change(value: Entry['details']): void }) {
  const a = details.record;
  const update = (patch: Partial<Accessory>) => change({ ...details, record: { ...a, ...patch } });
  return <div className="archive-fields">
    {a.kind !== 'custom' && <NameField a={a} change={update}/>}
    <Choice title="当前品相" wide={a.kind === 'custom'} values={conditions} value={details.condition} change={condition => change({...details,condition})}/>
    <label className="archive-wide">备注<textarea rows={2} maxLength={2000} value={details.notes} onChange={e => change({...details,notes:e.target.value})}/></label>
    <div className="archive-wide archive-shared">
      <div><strong>同版本共用清单</strong><small>仅共用类型、名称和应有数量，照片和品相各自保存。</small></div>
      <SquishSwitch checked={a.shared} onChange={shared => update({shared})}
        ariaLabel="同版本共用清单" width={36} height={20} radius={0} colorDuration={220}/>
    </div>
  </div>;
}
