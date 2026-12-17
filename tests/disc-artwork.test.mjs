import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpticalCarrier } from '../apps/desktop/src/metadata/discStructure.ts';
import { discArtwork } from '../apps/desktop/src/playback/discArtwork.ts';
import { archiveDiscs } from '../apps/desktop/src/collection/archive/discs.ts';

test('physical tab shows only saved faces, keeping original disc numbers and names', () => {
  const media = [
    { carrierId: 'cd', label: 'CD' }, { carrierId: 'vinyl', label: 'LP' },
    { carrierId: 'bd', label: ' 本篇 ' }, { carrierId: 'dvd', label: '特典' },
  ];
  const discAssets = [{ discIndex: 4, assetId: 'bonus' }, { discIndex: 1, assetId: 'music' }];
  assert.deepEqual(archiveDiscs({ edition: { media }, discAssets }), [
    { number: 1, title: 'Disc 1 · CD', name: '', assetId: 'music' },
    { number: 4, title: 'Disc 4 · DVD', name: '特典', assetId: 'bonus' },
  ]);
  assert.deepEqual(archiveDiscs({ edition: { media: [media[1]] }, discAssets }), []);
  assert.deepEqual(archiveDiscs({ edition: { media }, discAssets: [{ discIndex: 3, assetId: 'film' }] }), [
    { number: 3, title: 'Disc 3 · BD', name: '本篇', assetId: 'film' },
  ]);
});

test('physical tab omits the disc section when no artwork has been uploaded', () => {
  const edition = { media: [{ carrierId: 'cd', label: 'CD' }, { carrierId: 'dvd', label: 'DVD' }] };
  assert.deepEqual(archiveDiscs({ edition, discAssets: [] }), []);
  assert.deepEqual(archiveDiscs({ edition, discAssets: [{ discIndex: 1, assetId: '' }] }), []);
});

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

test('BD and DVD store their own faces without overriding audio CD artwork', () => {
  const media = ['bd', 'cd', 'dvd'].map(carrierId => ({ carrierId }));
  assert.ok(media.every(row => isOpticalCarrier(row.carrierId)));
  for (const id of ['vinyl', 'cassette', 'other', '']) assert.equal(isOpticalCarrier(id), false);
  const mixed = {
    edition: { media },
    discAssets: media.map((row, index) => ({ discIndex: index + 1, assetId: row.carrierId })),
  };
  assert.equal(discArtwork(mixed, null), 'cd');
  assert.equal(discArtwork(mixed, 'CD1'), 'cd');
  assert.equal(discArtwork(mixed, 'BD1'), null);
  assert.equal(discArtwork(mixed, 'DVD1'), null);
});
