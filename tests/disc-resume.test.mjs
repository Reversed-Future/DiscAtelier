import test from 'node:test';
import assert from 'node:assert/strict';
import { discResume, historyResumeSeconds } from '../apps/desktop/src/playback/discResume.ts';

const drive = { mountPoint: 'G:', medium: { token: 'disc', kind: 'bluray', playlists: ['00002.mpls'] } };
const record = { source: { mediaToken: 'disc', playlist: 'bd-menu' }, dvdTitle: 14, positionSeconds: 42, durationSeconds: 120 };

test('playback history resumes at the saved media time, including interrupted recordings', () => {
  for (const playlist of ['local:concert.mp4', 'local:song.flac', 'netease-song:12', 'cd-track:1', '00002.mpls']) {
    const row = { ...record, source: { playlist }, dvdTitle: null, positionSeconds: 6056, durationSeconds: 7020, watchedSeconds: 1485, phase: 'interrupted' };
    assert.equal(historyResumeSeconds(row), 6056);
    assert.equal(historyResumeSeconds({ ...row, durationSeconds: null }), 6056);
    for (const patch of [{ completed: true }, { positionSeconds: 7019.5 }, { positionSeconds: 0 }, { positionSeconds: NaN }]) {
      assert.equal(historyResumeSeconds({ ...row, ...patch }), 0);
    }
  }
});

test('Blu-ray menu history resumes the matching disc without a menu entry in its playlist list', () => {
  assert.deepEqual(discResume(record, [drive]), { mountPoint: 'G:', seconds: 42 });
  assert.equal(discResume(record, [{ ...drive, medium: { ...drive.medium, token: 'other' } }]), null);
  assert.equal(discResume(record, [{ ...drive, medium: { ...drive.medium, kind: 'dvdVideo' } }]), null);
  assert.equal(discResume({ ...record, dvdTitle: null }, [drive]).seconds, 0);
  assert.equal(discResume({ ...record, positionSeconds: 120 }, [drive]).seconds, 0);
});

test('DVD menus, disc playlists and audio CD tracks resume using their own routes', () => {
  for (const [playlist, kind] of [['dvd-menu', 'dvdVideo'], ['00002.mpls', 'bluray'], ['cd-track:2', 'audioCd']]) {
    const media = { ...drive, medium: { ...drive.medium, kind, playlists: playlist === 'dvd-menu' ? [] : [playlist] } };
    const row = { ...record, source: { ...record.source, playlist }, dvdTitle: playlist === 'dvd-menu' ? 2 : null };
    assert.equal(discResume(row, [media]).seconds, 42);
    assert.equal(discResume(row, []), null);
  }
});
