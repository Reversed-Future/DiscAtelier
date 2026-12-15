import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudLyricPaths, lyricLabel } from '../apps/desktop/src/local/lyricSources.ts';
import { localQueue, lyricPosition } from '../apps/desktop/src/local/localQueue.ts';
import { albumTrackRefs } from '../apps/desktop/src/local/albumTrackRefs.ts';
import { tracks, albums, media, cd } from './fixtures/disc-song-match.mjs';

test('local lyric column identifies the active file and distinguishes missing, embedded and cloud fallback', () => {
  for (const origin of ['manual', 'sidecar']) {
    assert.equal(lyricLabel({ origin, path: 'D:\\Words\\live.mix.lrc' }, true), 'live.mix.lrc');
    assert.equal(lyricLabel({ origin, path: '/album/歌曲.lrc' }, false), '歌曲.lrc');
  }
  assert.equal(lyricLabel({ origin: 'embedded', path: null }, true), '内嵌歌词');
  assert.equal(lyricLabel({ origin: 'missing', path: null }, true), '网易云');
  assert.equal(lyricLabel({ origin: 'missing', path: null }, false), '未找到');
  assert.equal(lyricLabel({ origin: 'error', path: null }, true), '读取失败');
});

test('the lyrics column follows the player when tracks are absent or a music disc shares numbers with video', () => {
  const context = { title: 'fixture', revision: 1, tracks, albums, media, links: [], bindings: [] };
  const refs = albumTrackRefs(tracks, context.title, media);
  const song = { copyId: 'album', label: cd[2].title, path: '03.flac', track: 3, disc: refs[2].disc };
  const queue = localQueue([song], refs, media);
  const index = queue.findIndex(row => row.binding === song);
  assert.equal(lyricPosition(queue, index), 3);
  assert.deepEqual([...cloudLyricPaths(context, [song])], [song.path]);
  assert.equal(cloudLyricPaths({ ...context, albums: [] }, [song]).size, 0);
  assert.equal(cloudLyricPaths(context, [{ ...song, disc: 'removed-disc', label: 'unmapped' }]).size, 0);
});
