import assert from 'node:assert/strict';
import test from 'node:test';
import { createShelfWheelReader } from '../apps/desktop/src/collection/shelfWheel.ts';

const wheel = (deltaY, wheelDeltaY, timeStamp, extra = {}) =>
  ({ deltaX: 0, deltaY, wheelDeltaY, timeStamp, deltaMode: 0, ...extra });

test('counts rapid and coalesced wheel notches across Windows display scales', () => {
  for (const devicePixelRatio of [1, 1.25, 1.5, 1.75, 2]) {
    globalThis.window = { devicePixelRatio };
    const read = createShelfWheelReader();
    const ticks = [1, 1, 3, -2, 1];
    assert.deepEqual(ticks.map((n, i) =>
      read(wheel(n * 78, Math.trunc(-n * 120 / devicePixelRatio), i * 2))), ticks.map(n => n * 3));
  }
});

test('small touchpad movements accumulate and a gesture keeps its repeat guard', () => {
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.WheelEvent = { DOM_DELTA_PIXEL: 0 };
  const read = createShelfWheelReader();
  assert.deepEqual([
    read(wheel(8, -24, 0)), read(wheel(40, -120, 6)),
    read(wheel(40, -120, 12)), read(wheel(40, -120, 100)),
    read(wheel(50, -150, 175)), read(wheel(-4, 12, 180)),
    read(wheel(150, -240, 500)),
  ], [0, 1, 0, 0, 1, 0, 6]);
});

test('an unscaled mouse notch at 125% zoom also glides three covers', () => {
  globalThis.window = { devicePixelRatio: 1.25 };
  assert.equal(createShelfWheelReader()(wheel(100, -120, 0)), 3);
});
