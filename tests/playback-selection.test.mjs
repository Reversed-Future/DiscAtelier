import assert from 'node:assert/strict';
import test from 'node:test';
import { choosePlayback } from '../apps/desktop/src/playback/playbackSelection.ts';

const disc = { mountPoint: 'F:', mediaToken: 'disc-1', playlist: 'bd-menu' };
const local = { mountPoint: 'copy', mediaToken: 'local-video', playlist: 'local:film.mkv' };
const online = { mountPoint: 'edition', mediaToken: 'album', playlist: 'netease-song:12' };
const cd = { mountPoint: 'F:', mediaToken: 'cd-1', playlist: 'cd-track:1' };
const audio = { mountPoint: 'copy', mediaToken: 'local-audio', playlist: 'local:track.flac' };
const dvd = { mountPoint: 'F:', mediaToken: 'dvd-1', playlist: 'dvd-menu' };
const session = source => ({ source, title: '当前内容', sessionId: 'session-1', dvdTitle: 3 });
const unexpected = () => assert.fail('Unexpected confirmation');

test('selecting an older history row for the same file preserves that row’s starting point', async () => {
  const playing = session(local);
  assert.equal(await choosePlayback(playing, { ...local, historySessionId: playing.sessionId }, true, unexpected), 'resume');
  const older = { ...local, historySessionId: 'older' };
  assert.equal(await choosePlayback(playing, older, true, () => true), 'start');
  assert.equal(await choosePlayback(playing, older, true, () => false), 'cancel');
});

test('resumes the current source and asks before switching between all supported source types', async () => {
  const sources = [disc, dvd, cd, local, audio, online];
  for (const from of sources) {
    for (const to of sources) {
      if (from === to) {
        assert.equal(await choosePlayback(session(from), to, true, unexpected), 'resume');
        continue;
      }
      for (const accepted of [true, false]) {
        let asked = 0;
        const confirm = title => { asked++; assert.equal(title, '当前内容'); return accepted; };
        assert.equal(await choosePlayback(session(from), to, true, confirm), accepted ? 'start' : 'cancel');
        assert.equal(asked, 1);
      }
    }
  }
});

test('disc identity includes medium, playlist and specified menu title', async () => {
  for (const target of [{...disc, mediaToken:'disc-2'}, {...disc, playlist:'00002.mpls'}, {...disc, titleNumber:4}]) {
    assert.equal(await choosePlayback(session(disc), target, true, () => false), 'cancel');
  }
  assert.equal(await choosePlayback(session(disc), {...disc, titleNumber:3}, true, unexpected), 'resume');
});

test('idle starts immediately and queue transport belongs to its original session', async () => {
  assert.equal(await choosePlayback(null, audio, false, unexpected), 'start');
  assert.equal(await choosePlayback(session(cd), audio, false, unexpected), 'start');
  assert.equal(await choosePlayback(session(cd), {...cd, playlist:'cd-track:2'}, true, unexpected, 'session-1'), 'start');
  assert.equal(await choosePlayback(session(cd), audio, true, unexpected, 'old-session'), 'cancel');
});
