import assert from 'node:assert/strict';
import test from 'node:test';
import { artistIndex, artistRows } from '../apps/desktop/src/collection/artistSearch.ts';

test('artist search normalizes spelling for lookup while retaining the exact filter value', () => {
  const index = artistIndex(['Hello MyGO', 'MyGO project', 'MyGO!!!!!', 'ＡＣ／ＤＣ', 'ミツキヨ', '!!!']);
  const names = text => artistRows(index, [], text).map(row => row.name);
  assert.deepEqual(names('Ｍｙｇｏ'), ['MyGO!!!!!', 'MyGO project', 'Hello MyGO']);
  assert.deepEqual(names('acdc'), ['ＡＣ／ＤＣ']);
  assert.deepEqual(names('ﾐﾂｷﾖ'), ['ミツキヨ']);
  assert.deepEqual(names('!!!'), ['!!!']);
  assert.deepEqual(names('原声'), []);
});

test('only available recent artists are promoted and each artist is listed once', () => {
  const rows = artistRows(artistIndex(['A', 'B', 'C']), ['C', 'removed', 'B'], '');
  assert.deepEqual(rows.map(row => row.name), ['', 'C', 'B', 'A']);
  assert.deepEqual(rows.map(row => row.group), ['', '最近选择', '最近选择', '歌手列表']);
});
