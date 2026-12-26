import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRelease, previousVersion, releaseVersion } from '../scripts/release/channels.mjs';

test('release flags must agree with exact stable and beta tags', () => {
  for (const [version, prerelease] of [['0.9.4', false], ['0.9.4-beta.2', true]]) {
    const release = { tag_name: 'v' + version, prerelease };
    checkRelease(release, version);
    assert.throws(() => checkRelease({ ...release, prerelease: !prerelease }, version));
    assert.throws(() => checkRelease({ ...release, tag_name: version }, version));
  }
  for (const v of ['v0.9.4', '0.9.4-rc.1', '0.9.4-beta.0', '0.9.4-beta.01', '0.9.4+1', '01.1.0'])
    assert.throws(() => releaseVersion(v));
});
test('compact packages use the nearest prior baseline on the selected channel', () => {
  const tags = ['v0.9.4-beta.10', 'v0.9.4', 'v0.9.3', 'v0.9.4-beta.2', 'v0.9.5-rc.1', 'v0.9.5-beta.1'];
  assert.equal(previousVersion('0.9.4-beta.11', tags), '0.9.4-beta.10');
  assert.equal(previousVersion('0.9.4-beta.2', tags), '0.9.3');
  assert.equal(previousVersion('0.9.4', tags), '0.9.3');
  assert.equal(previousVersion('0.9.5-beta.1', tags), '0.9.4');
  assert.equal(previousVersion('0.9.3', tags), undefined);
});
