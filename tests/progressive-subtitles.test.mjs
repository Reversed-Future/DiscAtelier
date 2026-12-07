import test from 'node:test';
import assert from 'node:assert/strict';
import { captionAt } from '../apps/desktop/src/playback/captionTiming.ts';

const cue = {
  start: 5, end: 8, text: '明日は、雨が降るよ。', marks: [
    {index: 0, start: 5.2, end: 5.45}, {index: 2, start: 5.45, end: 5.7},
    {index: 4, start: 6.4, end: 6.7}, {index: 6, start: 7.9, end: 8},
  ],
};

test('waits for speech, then shows the entire line through pauses and backward seeks', () => {
  assert.equal(captionAt([cue], undefined, 5.19), undefined);
  for (const t of [5.2, 6.2, 7.99, 5.3]) assert.equal(captionAt([cue], undefined, t), cue);
  assert.equal(captionAt([cue], undefined, 8), undefined);
});

test('late translation joins the current line without restarting or reviving it', () => {
  const both = {...cue, translation: '明天出门的时候记得带上雨伞。'};
  assert.equal(captionAt([cue], undefined, 6.4), cue);
  assert.equal(captionAt([both], undefined, 6.4), both);
  assert.equal(captionAt([both], undefined, 8.1), undefined);
});

test('untimed lines use the original window, including sparse VLC samples', () => {
  const line = {...cue, start: 14, end: 16, marks: []};
  for (const t of [14.005, 14.261, 15.776]) assert.equal(captionAt([line], undefined, t), line);
  assert.equal(captionAt([line], undefined, 16.026), undefined);
});

test('unusable first mark falls back to the line start', () => {
  const line = {...cue, marks: [{index: 0, start: 8, end: 8}]};
  assert.equal(captionAt([line], undefined, 5), line);
});

test('brief lines borrow a gap across windows but never displace the next voice', () => {
  const brief = {start: 11.8, end: 12, text: '好。', marks: []};
  const next = {start: 12, end: 13, text: '再见。', marks: [{index: 0, start: 12.1, end: 13}]};
  assert.equal(captionAt([], [brief], 12.1), brief);
  assert.equal(captionAt([], [brief], 12.3), undefined);
  assert.equal(captionAt([next], [brief], 12.05), brief);
  assert.equal(captionAt([next], [brief], 12.1), next);
});

test('experimental phrases reveal only the source and retain the full translation on rewind', () => {
  const both = {...cue, translation: '明天出门的时候记得带上雨伞。'};
  for (const t of [5.2, 6.2, 5.4]) {
    const partial = captionAt([both], undefined, t, true);
    assert.equal(partial.text, '明日は、');
    assert.equal(partial.translation, both.translation);
  }
  assert.equal(captionAt([both], undefined, 7.99, true), both);
  assert.equal(captionAt([both], undefined, 5.3, false), both);
  const untimed = {...both, marks: []};
  assert.equal(captionAt([untimed], undefined, 5.3, true), untimed);
});
