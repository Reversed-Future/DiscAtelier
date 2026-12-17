import type { DisplayEdit } from './maskGeometry';

export const kinds = { obi: '腰封', booklet: '歌词本', photo: '生写真', card: '特典卡', shop: '店铺特典', box: '外盒', poster: '海报', insert: '封入特典', custom: '自定义附件' };
export const conditions = { '': '未评级', sealed: '全新未拆', mint: '近全新', good: '良好', light: '轻微损伤', worn: '明显损伤', damaged: '严重损伤' };
export const states = { unknown: '未确认', complete: '已持有', partial: '部分持有', missing: '缺失', excluded: '不适用' };
export type Photo = { assetId: string | null; dataUrl?: string };
export type Accessory = { type: 'accessory'; kind: keyof typeof kinds; name: string; expected: number; quantity: number; state: keyof typeof states; shared: boolean };
export type Entry = { id: string; details: { record: Accessory; condition: keyof typeof conditions; notes: string; displayEdit?: DisplayEdit }; photos: Photo[]; display?: Photo };
export type Archive = { revision: number; entries: Entry[]; customNames: string[] };
export const options = (values: Record<string,string>) => Object.entries(values).map(([id,label]) => ({id,label}));

// Picker IDs are local to the UI. Saved names still use the existing custom record kind.
export function accessoryTypes(customNames: readonly string[]) {
  const standard = (Object.keys(kinds) as Accessory['kind'][]).map(kind => ({
    id: kind, label: kinds[kind], kind, name: '',
  }));
  const saved = customNames.map(name => ({
    id: 'saved:' + name, kind: 'custom' as const, name,
    label: standard.some(type => type.label === name) ? name + '（自定义）' : name,
  }));
  return [...saved, ...standard];
}
export const label = (a: Accessory) => a.name.trim() || kinds[a.kind];
export const newEntry = (): Entry => ({
  id: crypto.randomUUID(), photos: [], details: {
    condition: '', notes: '',
    record: { type: 'accessory', kind: 'obi', name: '', expected: 1, quantity: 0, state: 'unknown', shared: true },
  },
});

export function countState(quantity: number, expected: number): Accessory['state'] {
  return quantity === 0 ? 'missing' : quantity < expected ? 'partial' : 'complete';
}
export function completeness(rows: Entry[]) {
  let expected = 0, held = 0, unknown = 0;
  for (const { details: { record: a } } of rows) {
    if (a.state === 'excluded') continue;
    expected += a.expected;
    held += Math.min(a.quantity, a.expected);
    if (a.state === 'unknown') unknown++;
  }
  return { held, expected, unknown };
}
export function validate(entry: Entry) {
  const a = entry.details.record;
  if (a.kind === 'custom' && !a.name.trim()) return '请填写自定义附件名称。';
  if (!Number.isInteger(a.expected) || a.expected < 1 || a.expected > 9999 ||
    !Number.isInteger(a.quantity) || a.quantity < 0 || a.quantity > 9999) return '应有数量为 1–9999，实有数量为 0–9999。';
  if (a.state === 'partial' && a.quantity >= a.expected) return '部分持有时，实有数量需要小于应有数量。';
  return '';
}

// The first original owns the optional transparent display. Keep all other photos in order.
export function presentPhoto(photos:Photo[], index:number, display?:Photo) {
  return { photos:[photos[index], ...photos.filter((_,i)=>i!==index)], display };
}
