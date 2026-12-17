import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLrc, lyricLines } from '../apps/desktop/src/playback/lyrics.ts';
import { localLyricLines } from '../apps/desktop/src/playback/localLyricLines.ts';
import { wordFill } from '../apps/desktop/src/playback/lyricWords.ts';
import { lyricTimeMs, sampleLyricClock, lyricFrame } from '../apps/desktop/src/playback/lyricClock.ts';

test('enhanced LRC retains spacing and shifts repeats and inline stamps together', () => {
  const { timed } = parseLrc('[offset:-100]\n[00:01.2][00:11.2]<00:01.200>blue <00:01.55>sky<00:02>');
  assert.deepEqual(timed.map(l => l.seconds), [1.1, 11.1]);
  assert.equal(timed[0].text, 'blue sky');
  assert.deepEqual(timed[0].words, [
    { startMs: 1100, endMs: 1450, text: 'blue ' },
    { startMs: 1450, endMs: 1900, text: 'sky' },
  ]);
  assert.equal(timed[1].words[1].startMs, 11450);
});

test('inline square timestamps, last onset without end, ordinary and malformed lines', () => {
  const { timed } = parseLrc('[00:01]春[00:01.50]风\n[00:02]春<00:01.9>风\n[00:04]落日');
  assert.equal(timed[0].words.length, 2);
  assert.equal(wordFill(timed[0].words[1], 1499, false), 0);
  assert.equal(wordFill(timed[0].words[1], 1500, false), 1);
  assert.deepEqual(timed.slice(1), [{seconds: 2, text: '春风'}, {seconds: 4, text: '落日'}]);
});

test('local multilayer grouping uses the original word times in custom order', () => {
  const { lines } = localLyricLines('[00:01]微风吹过\n[00:01]<00:01>風が<00:02>吹く<00:03>\n[00:01]kaze ga fuku', 'tor');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].words[1].text, '吹く');
  assert.equal(lines[0].translation, '微风吹过');
  assert.equal(lines[0].romanization, 'kaze ga fuku');
});

test('YRC honors explicit duration and rests, keeps repeated translations and ignores credits', () => {
  const source = { original: '[00:00.9]春风\n[00:03]春风', translation: '[00:00.9]wind\n[00:03]breeze',
    romanization: '', wordTimed: '{"t":0}\n[1000,1500](1000,400,0)春(2000,500,0)风\n[3100,900](3100,900,0)春风' };
  const { lines } = lyricLines(source);
  assert.deepEqual(lines.map(l => [l.seconds, l.text, l.translation]), [[1, '春风', 'wind'], [3.1, '春风', 'breeze']]);
  const [a, b] = lines[0].words;
  assert.equal(wordFill(a, 1200, false), .5);
  assert.equal(wordFill(a, 1200, true), 1);
  assert.equal(wordFill(a, 1600, false), 1);
  assert.equal(wordFill(b, 1600, false), 0);
  for (const wordTimed of [undefined, '', '[1000,1500]no timestamps']) {
    const fallback = lyricLines({ ...source, wordTimed });
    assert.equal(fallback.lines[0].seconds, .9);
    assert.equal(fallback.lines[0].words, undefined);
  }
});

test('word time follows pause, delay, rate, scroll lead-in and backward seek', () => {
  const { lines } = localLyricLines('[00:01]春<00:02>风<00:03>\n[00:03]海<00:04>');
  const sample = {sessionId:'a', phase:'playing', paused:false, rate:2, positionSeconds:1.5, updatedAt:new Date(0).toISOString()};
  const clock = sampleLyricClock(null, sample, 0, 0, 100);
  const first = lines[0].words[0];
  assert.equal(wordFill(first, lyricTimeMs(clock, 100), false), .6);
  assert.equal(lyricFrame(lines, clock, 710).target, 1);
  assert.equal(lyricFrame(lines, clock, 710).index, 0);
  const paused = sampleLyricClock(clock, {...sample, paused:true, positionSeconds:3.5}, 900, 0, 100);
  assert.equal(lyricTimeMs(paused, 3000), 3400);
  const back = sampleLyricClock(paused, {...sample, positionSeconds:1.2}, 3100, 0, 100);
  assert.equal(wordFill(first, lyricTimeMs(back, 3100), false), .1);
});
