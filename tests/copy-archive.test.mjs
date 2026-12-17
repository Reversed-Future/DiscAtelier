import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEntry, completeness, countState, validate, label, accessoryTypes } from '../apps/desktop/src/collection/archive/records.ts';

test('saved accessory names are distinct from built-in options and carry only a name', () => {
  const types = accessoryTypes(['腰封', '签名票根', 'custom']);
  assert.equal(new Set(types.map(t => t.id)).size, types.length);
  assert.equal(types.find(t => t.id === 'obi').label, '腰封');
  assert.equal(types.find(t => t.name === '腰封').label, '腰封（自定义）');
  assert.equal(types.find(t => t.id === 'custom').name, '');
  const saved = types.find(t => t.name === '签名票根');
  assert.equal(saved.kind, 'custom');
  assert.equal(saved.label, '签名票根');
  for (const key of ['quantity', 'expected', 'shared', 'photos', 'condition', 'notes']) {
    assert.ok(!(key in saved));
  }
});

function accessory(patch) {
  const entry = newEntry();
  Object.assign(entry.details.record,patch);
  return entry;
}

test('accessory summary counts pieces, caps duplicates and excludes non-applicable items', () => {
  const rows = [
    accessory({state:'partial',expected:3,quantity:2}), accessory({state:'complete',quantity:2}),
    accessory({state:'excluded'}), accessory({state:'missing'}), accessory({}),
  ];
  assert.deepEqual(completeness(rows),{held:3, expected:6, unknown:1});
  assert.equal(new Set(rows.map(r=>r.id)).size,5);
  assert.deepEqual([0,1,2,3].map(n=>countState(n,2)),['missing','partial','complete','complete']);
});

test('archives start independent and custom accessories require a name', () => {
  const item = accessory({kind:'custom',name:' '});
  assert.ok(validate(item));
  item.details.record.name='  票根  ';
  assert.equal(label(item.details.record),'票根');
  assert.equal(validate(item),'');
  assert.ok(validate(accessory({expected:0})));
  assert.notEqual(newEntry().photos,item.photos);
  assert.equal('discIndex' in item,false);
});
