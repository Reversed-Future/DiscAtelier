import assert from 'node:assert/strict';
import test from 'node:test';
import { historyTitle } from '../apps/desktop/src/playback/historyTitle.ts';

test('history uses collection and chapter labels for local files, with a recorded title fallback', () => {
  const source = { mediaToken: 'local-video', playlist: 'local:episode.mkv', label: '缘之空 · 第 1 章 · 悠远的记忆' };
  const row = { source, title: 'Test Episode 1', collectionTitle: '缘之空' };
  assert.equal(historyTitle(row), source.label);
  assert.equal(historyTitle({ ...row, collectionTitle: null }), source.label);
  assert.equal(historyTitle({ ...row, source: { ...source, label: '' } }), '缘之空 · Test Episode 1');
});

test('history names optical discs and online tracks using their associated collection', () => {
  const row = { source: { mediaToken: 'disc', playlist: 'bd-menu', label: 'YOUR_NAME' }, title: 'YOUR_NAME' };
  assert.equal(historyTitle({ ...row, collectionTitle: '你的名字。', discLabel: '特典 BD 1' }), '你的名字。 · 特典 BD 1');
  assert.equal(historyTitle(row), 'YOUR_NAME');
  for (const playlist of ['cd-track:1', 'netease-song:12']) {
    assert.equal(historyTitle({ ...row, source: { ...row.source, playlist }, title: '曲名', collectionTitle: '专辑' }), '专辑 · 曲名');
  }
});
