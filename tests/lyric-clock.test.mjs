import test from 'node:test';
import assert from 'node:assert/strict';
import { followLyricCue, lyricFrame, lyricSeekSeconds, sampleLyricClock } from '../apps/desktop/src/playback/lyricClock.ts';
import { lyricLines } from '../apps/desktop/src/playback/lyrics.ts';

const { lines } = lyricLines({
  original: '[00:00]a\n[00:00.850]b\n[00:01.700]c\n[00:01.700]d\n[00:01.800]e',
  translation: '', romanization: '',
});
function sample(positionSeconds, at, overrides = {}, previous = null, offsetMs = 0) {
  return sampleLyricClock(previous, {
    sessionId: 'one', positionSeconds, updatedAt: new Date(at).toISOString(),
    phase: 'playing', paused: false, seeking: false, rate: 1, ...overrides,
  }, at, at, offsetMs);
}

test('changing lyric delay can move the cue back on the same playback sample and reset it', () => {
  const base = sample(.85, 900);
  const delayed = sample(.85, 900, {}, base, 200);
  const frame = lyricFrame(lines, delayed, 900);
  assert.deepEqual(followLyricCue({ index: 1, target: 1 }, frame, base, delayed), { index: 0, target: 0 });
  assert.equal(lyricFrame(lines, delayed, 1101).index, 1);
  assert.equal(lyricFrame(lines, sample(.85, 900, {}, delayed), 900).index, 1);
});

test('advancing lyrics shifts scroll and arrival in media time even at double speed', () => {
  const clock = sample(.35, 1000, { rate: 2 }, null, -100);
  assert.equal(lyricFrame(lines, clock, 1000).wake, 1050);
  assert.equal(lyricFrame(lines, clock, 1051).arrival, 1200);
  assert.equal(lyricFrame(lines, clock, 1201).index, 1);
});

test('lyric jumps follow the adjusted time without seeking before the start', () => {
  assert.equal(lyricSeekSeconds(.85, -100), .75);
  assert.equal(lyricSeekSeconds(.85, 200), 1.05);
  assert.equal(lyricSeekSeconds(0, -100), 0);
});

test('lyrics start moving ahead of the cue but highlight only at its timestamp between polls', () => {
  const clock = sample(.4, 400);
  assert.equal(lyricFrame(lines, clock, 400).wake, 700);
  assert.deepEqual(lyricFrame(lines, clock, 700), { index: 0, target: 1, arrival: 850, wake: 850 });
  assert.equal(lyricFrame(lines, clock, 849).index, 0);
  assert.equal(lyricFrame(lines, clock, 850).index, 1);
});

test('the clock compensates publication age and rate, targeting the last simultaneous lyric', () => {
  const clock = sample(1.5, 500, { updatedAt: new Date(450).toISOString(), rate: 2 });
  assert.equal(lyricFrame(lines, clock, 500).target, 3);
  assert.equal(lyricFrame(lines, clock, 550).index, 3);
  assert.equal(lyricFrame(lines, clock, 560).target, 3);
  assert.equal(lyricFrame(lines, clock, 580).target, 4);
  assert.equal(lyricFrame(lines, clock, 600).index, 4);
});

test('paused, buffering, seeking and unstarted playback cannot advance lyrics', () => {
  const clock = sample(.4, 400);
  for (const state of [{ paused: true }, { phase: 'paused' }, { phase: 'buffering' }, { seeking: true }]) {
    const stopped = sample(.8, 800, state, clock);
    assert.deepEqual(lyricFrame(lines, stopped, 4000), { index: 0, target: 0, arrival: 0, wake: 0 });
    const resumed = sample(.8, 4000, {}, stopped);
    assert.equal(lyricFrame(lines, resumed, 4051).index, 1);
  }
  assert.equal(lyricFrame(lines, sample(0, 0), 400).wake, 0);
});

test('stalled polls expire, small sample jitter does not flash back, seeks and new songs reset', () => {
  const clock = sample(.5, 500);
  const stalled = sample(.5, 1200, {}, clock);
  assert.equal(lyricFrame(lines, stalled, 5000).index, 1);
  const jitter = sample(.8, 870, {}, clock);
  assert.equal(lyricFrame(lines, jitter, 870).index, 1);
  assert.equal(lyricFrame(lines, sample(.79, 900, {}, jitter), 900).index, 0);
  assert.equal(lyricFrame(lines, sample(.81, 900, { sessionId: 'two' }, jitter), 900).index, 0);
  assert.equal(lyricFrame(lines, sample(2, 900, {}, jitter), 900).index, 4);
});

test('a late forward sample cannot rewind the highlight or retract a scroll in progress', () => {
  const clock = sample(.4, 400);
  for (const at of [790, 890]) {
    const visible = followLyricCue(null, lyricFrame(lines, clock, at - 5), null, clock);
    assert.deepEqual(visible, { index: at < 850 ? 0 : 1, target: 1 });
    const delayed = sample(.59, at, {}, clock);
    const correction = lyricFrame(lines, delayed, at);
    assert.equal(correction.target, 0);
    assert.equal(followLyricCue(visible, correction, clock, delayed), visible);
    assert.deepEqual(followLyricCue(visible, lyricFrame(lines, delayed, at + 270), clock, delayed),
      { index: 1, target: 1 });
  }
});

test('ignore outdated progress but allow deliberate backward movement, pause and song changes', () => {
  const old = { index: 1, target: 2 };
  const clock = sample(1.6, 1600);
  const repeated = sample(1.6, 1800, {}, clock);
  assert.equal(sample(.4, 1700, {}, repeated), repeated);
  for (const next of [
    sample(.5, 1900, {}, clock),
    sample(1.61, 1900, { paused: true }, clock),
    sample(1.61, 1900, { seeking: true }, clock),
    sample(1.61, 1900, { sessionId: 'two' }, clock),
  ]) {
    const reset = lyricFrame(lines, next, 1900);
    assert.deepEqual(followLyricCue(old, reset, clock, next), { index: reset.index, target: reset.target });
  }
});
