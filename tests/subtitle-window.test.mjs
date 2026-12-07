import test from 'node:test';
import assert from 'node:assert/strict';
import {blockAt, upcoming, keepBlock, captionPosition, frameClock} from '../apps/desktop/src/playback/subtitleWindow.ts';

test('recognition prioritizes current time, bounds lookahead and respects the end', () => {
  assert.deepEqual(upcoming(11.99, null, false), [0,12,24,36,48]);
  assert.deepEqual(upcoming(12, 60, true), [12,24]);
  assert.deepEqual(upcoming(121, 144, false), [120,132]);
  assert.deepEqual(upcoming(144, 144, false), []);
  assert.equal(keepBlock(60, 121), true);
  assert.equal(keepBlock(48, 121), false);
  assert.equal(keepBlock(120, 1), false);
});

test('a missing or invalid sample never selects a caption', () => {
  for (let i = 0; i < 20; ++i) {
    assert.equal(blockAt(captionPosition(11.98, false)), 0);
  }
  assert.equal(blockAt(captionPosition(12, false)), 12);
  assert.equal(captionPosition(35, true), null);
  assert.equal(captionPosition(null, false), null);
  assert.equal(captionPosition(NaN, false), null);
  assert.equal(captionPosition(1, false), 1);
});

test('bridge sparse samples only with advancing video frames and reset on seek or stall', () => {
  const read = frameClock();
  assert.equal(read([11.95, 1], 0, 1), 11.95);
  assert.equal(read([11.95, 4], 50, 1), 11.95);
  assert.equal(read([12.2, 5], 100, 1), 12.2);
  assert.equal(read([12.2, 8], 150, 1), 12.25);
  assert.equal(read([12.2, 8], 200, 1), 12.25);
  assert.equal(read([12.2, 11], 250, 1), 12.2 + 0.1);
  assert.equal(read([12.2, 15], 350, 1), 12.2 + 0.18);
  assert.equal(read([12.3, 16], 400, 1), 12.2 + 0.18);
  assert.equal(read(null, 450, 1), null);
  assert.equal(read([6, 17], 500, 1), 6);
  assert.equal(read([6, null], 550, 1), 6);
  assert.equal(read([6, 18], 600, 1), 6);
});
