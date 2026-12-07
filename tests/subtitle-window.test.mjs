import test from 'node:test';
import assert from 'node:assert/strict';
import {blockAt, upcoming, keepBlock, captionPosition} from '../apps/desktop/src/playback/subtitleWindow.ts';

test('recognition prioritizes current time, bounds lookahead and respects the end', () => {
  assert.deepEqual(upcoming(11.99, null, false), [0,12,24,36,48]);
  assert.deepEqual(upcoming(12, 60, true), [12,24]);
  assert.deepEqual(upcoming(121, 144, false), [120,132]);
  assert.deepEqual(upcoming(144, 144, false), []);
  assert.equal(keepBlock(60, 121), true);
  assert.equal(keepBlock(48, 121), false);
  assert.equal(keepBlock(120, 1), false);
});

test('captions follow media time across block boundaries, stalls and rate changes', () => {
  assert.equal(blockAt(captionPosition(11.9, 125, 1, true)), 12);
  assert.equal(captionPosition(11.9, 125, 1, false), 11.9);
  assert.equal(captionPosition(10, 100, 1.5, true), 10.15);
  assert.equal(captionPosition(10, 2600, 1, true), 10.35);
  assert.equal(captionPosition(2, -100, 1, true), 2);
});
