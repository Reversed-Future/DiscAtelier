import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createShelfCovers } from '../apps/desktop/src/library/shelfCovers.ts';

function setup(t, load, budget) {
  const previous = globalThis.Image;
  globalThis.Image = class { async decode() {} };
  t.after(() => { globalThis.Image = previous; });
  return createShelfCovers(load, budget);
}

test('the current sleeve takes priority and a reversed scroll skips obsolete work', async t => {
  const started = [], finish = [];
  const covers = setup(t, id => new Promise(resolve => {
    started.push(id);
    finish.push(() => resolve(new Blob([id])));
  }));
  const leave = covers.watch('far', 3, () => assert.fail('removed sleeve notified'));
  covers.watch('near', 1, () => {});
  covers.watch('front', 0, () => {});
  await tick();
  assert.deepEqual(started, ['front', 'near']);
  leave();
  covers.watch('back', 0, () => {});
  finish[0]();
  await tick();
  assert.deepEqual(started, ['front', 'near', 'back']);
  finish[1]();
  finish[2]();
  await tick();
  assert.equal(covers.peek('far'), undefined);
});

test('the detail portal shares its sleeve and a live URL survives eviction', async t => {
  let loads = 0, updates = 0;
  const covers = setup(t, async id => { loads++; return new Blob([id]); }, 1);
  const leave = covers.watch('A', 0, () => { updates++; });
  const close = covers.watch('A', 0, () => { updates++; });
  await tick();
  assert.equal(loads, 1);
  assert.equal(updates, 2);
  const url = covers.peek('A');
  leave();
  const other = covers.watch('B', 0, () => {});
  await tick();
  assert.equal(covers.peek('A'), url);
  close();
  await tick();
  assert.equal(covers.peek('A'), undefined);
  assert.ok(covers.peek('B'));
  other();
  await tick();
  covers.watch('B', 0, () => {});
  await tick();
  assert.equal(loads, 2);
});

test('a failed preview releases its slot and can be retried after remount', async t => {
  let attempts = 0;
  const covers = setup(t, async () => {
    if (++attempts === 1) throw Error('invalid image');
    return new Blob(['ok']);
  });
  const leave = covers.watch('A', 0, () => {});
  await tick();
  assert.equal(covers.peek('A'), null);
  leave();
  await tick();
  covers.watch('A', 0, () => {});
  await tick();
  assert.ok(covers.peek('A'));
});
