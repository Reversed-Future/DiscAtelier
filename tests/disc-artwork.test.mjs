import test from 'node:test';
import assert from 'node:assert/strict';
import { discArtwork } from '../apps/desktop/src/playback/discArtwork.ts';

const copy = {
  edition: { media: ['cd', 'bd', 'cd'].map(carrierId => ({ carrierId })) },
  discAssets: [{ discIndex: 1, assetId: 'first' }, { discIndex: 3, assetId: 'last' }],
};

test('physical and queue disc keys use the same one-based physical slots', () => {
  for (const key of ['3', 'CD2', 'manual:3', 'section:3']) assert.equal(discArtwork(copy, key), 'last');
  assert.equal(discArtwork(copy, '1'), 'first');
});

test('unknown, non-CD and missing faces never borrow the first CD', () => {
  for (const key of ['2', 'BD1', 'unassigned', null, '4']) assert.equal(discArtwork(copy, key), null);
  assert.equal(discArtwork({ ...copy, discAssets: copy.discAssets.slice(0, 1) }, '3'), null);
  const mixed = { ...copy, edition: { media: copy.edition.media.slice(0, 2) } };
  assert.equal(discArtwork(mixed, null), 'first');
  assert.equal(discArtwork(mixed, ''), null);
});
