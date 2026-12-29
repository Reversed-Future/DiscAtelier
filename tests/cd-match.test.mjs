import test from 'node:test';
import assert from 'node:assert/strict';
import { matchCd } from '../apps/desktop/src/optical/cdMatch.ts';
import { linkedCdTracks } from '../apps/desktop/src/playback/linkedLyricSong.ts';

const row = (position, title, duration = '') => ({ position, title, duration, type_: 'track' });
const set = {
  copyId: 'set', title: 'Test', creator: 'Band', revision: 1,
  media: ['cd', 'bd', 'cd'].map(carrierId => ({ carrierId, label: carrierId })),
  tracks: [row('CD1-1', 'A', '1:41'), row('CD1-2', 'B', '1:42'),
    row('BD-1', 'C'), row('BD-2', 'D'), { type_: 'heading', title: 'Part 2' },
    row('CD2-1', 'C', '2:01'), row('CD2-2', 'D', '2:02')],
};
const toc = (...values) => values.map((durationSeconds, index) => ({ number: index + 1, durationSeconds }));
const tags = (...titles) => titles.map((title, index) => ({ number: index + 1, title }));
const second = toc(120, 123);
const untimed = { ...set, tracks: set.tracks.map(t => ({ ...t, duration: '' })) };

test('CD matching skips BD and headings and passes the original disc key to cloud lyrics', () => {
  const match = matchCd([set], second, [], 'set').automatic;
  assert.equal(match.number, 3);
  assert.equal(match.key, 'CD2');
  const context = { ...set, albums: [], bindings: [], links: [{ position: 'CD2-1', title: 'C', song: { id: 81 } }] };
  assert.deepEqual(linkedCdTracks(context, match.key).map(t => t.songId), [81, null]);
  assert.equal(matchCd([set], second, tags('A', 'B'), 'set').automatic, undefined);
});

test('a known copy can use unique count or ordered VLC names but never generated titles', () => {
  const short = { ...untimed, tracks: untimed.tracks.slice(1) };
  assert.equal(matchCd([short], second, [], 'set').automatic.key, 'CD2');
  assert.equal(matchCd([untimed], second, tags('C', 'D'), 'set').automatic.key, 'CD2');
  const tie = matchCd([untimed], second, tags('音频 CD - 音轨 01', 'Track 02'), 'set');
  assert.equal(tie.automatic, undefined);
  assert.deepEqual(tie.choices.map(c => c.key), ['CD1', 'CD2']);
  const missing = matchCd([{ ...set, tracks: set.tracks.slice(-2) }], second, [], 'set');
  assert.equal(missing.automatic, undefined);
  assert.deepEqual(missing.choices.map(c => c.key), ['manual:1', 'CD2']);
});

test('unbound CDs require strong evidence, while indistinguishable editions require a choice', () => {
  assert.equal(matchCd([set], second, []).automatic, undefined);
  assert.equal(matchCd([set], second, tags('C', 'D')).automatic.key, 'CD2');
  const credits = [{ number: 1, album: 'Test', artist: 'Band', title: null }];
  assert.equal(matchCd([set], second, credits).automatic.key, 'CD2');
  const duplicate = { ...set, copyId: 'other' };
  const tie = matchCd([set, duplicate], second, tags('C', 'D'));
  assert.equal(tie.automatic, undefined);
  assert.deepEqual(tie.choices.map(c => c.edition.copyId), ['set', 'other']);
  assert.equal(matchCd([set, duplicate], second, [], 'other').automatic.edition.copyId, 'other');
});

test('whole ordered TOC distinguishes untagged discs without comparing totals only', () => {
  const album = { ...set, tracks: [...set.tracks, row('CD2-3', 'E', '3:40')] };
  assert.equal(matchCd([album], toc(121, 122, 220), []).automatic.key, 'CD2');
  assert.equal(matchCd([album], toc(220, 122, 121), []).automatic, undefined);
  assert.equal(matchCd([album], toc(121, 122, 225), []).automatic, undefined);
});
