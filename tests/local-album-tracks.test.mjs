import test from 'node:test';
import assert from 'node:assert/strict';
import { albumTrackRefs, localBindingByTrack, matchAlbumTrack, parseDiscHint } from '../apps/desktop/src/local/albumTrackRefs.ts';
import { discPages } from '../apps/desktop/src/metadata/discTracks.ts';
import { discText, positionText, trackOption } from '../apps/desktop/src/local/positionLabels.ts';

const track = (position, title, extra = {}) => ({ title, position, duration: '', type_: 'track', sub_tracks: [], ...extra });
const heading = (position, title, extra = {}) => ({ title, position, duration: '', type_: 'heading', heading_kind: 'disc', sub_tracks: [], ...extra });

test('local labels show readable disc numbers while keeping binding keys distinct', () => {
  const rows = albumTrackRefs([track('1','A',{disc_number:1}),track('1','B',{disc_number:2})], 'Album', 2);
  assert.deepEqual(rows.map(trackOption), [{id:'0',label:'Disc 1 · A'},{id:'1',label:'Disc 2 · B'}]);
  assert.deepEqual(rows.map(r=>r.disc),['manual:1','manual:2']);
  assert.equal(positionText({disc:rows[1].disc,track:1}),'Disc 2 · 第 1 轨');
  assert.equal(positionText({episode:2}),'第 2 章');
  assert.equal(discText('section:3'),'Disc 3');
  assert.equal(discText('BD1'),'BD1');
  assert.equal(trackOption({disc:'unassigned',title:'B'},1).label,'B');
});

const cd = Array.from({ length: 13 }, (_, i) => track(`CD-${i + 1}`, i === 0 ? 'DayLight -デイライト-' : i === 3 ? 'Grand Escape' : i === 12 ? 'Ever Sky Blue' : `CD Song ${i + 1}`));
const bd = [track('BD1-1', 'Grand Escape'), track('BD1-2', 'BD Song')];
const refs = () => albumTrackRefs([heading('CD-1', 'Quintet'), ...cd, heading('BD1-1', 'Live'), ...bd], 'Quintet', 0);

test('disc pages exclude disc headings and keep per-disc numbering', () => {
  const rows = refs();
  assert.deepEqual(rows.filter(row => row.disc === 'CD').map(row => row.number), Array.from({ length: 13 }, (_, i) => i + 1));
  assert.deepEqual(rows.filter(row => row.disc === 'BD1').map(row => row.number), [1, 2]);
  assert.equal(rows.find(row => row.title === 'Ever Sky Blue').number, 13);
  assert.equal(rows.find(row => row.disc === 'CD').medium, 'audio');
  assert.equal(rows.find(row => row.disc === 'BD1').medium, 'video');
});

test('auto match finds the first CD song at track 1, not 2', () => {
  const match = matchAlbumTrack('DayLight -デイライト-.wav', refs(), 'Disc 1');
  assert.equal(match?.title, 'DayLight -デイライト-');
  assert.equal(match?.number, 1);
  assert.equal(match?.disc, 'CD');
  assert.equal(matchAlbumTrack('Ever Sky Blue.wav', refs())?.number, 13);
});

test('duplicate CD/BD titles need a disc hint and never cross discs', () => {
  assert.equal(matchAlbumTrack('Grand Escape.flac', refs()), null);
  assert.equal(matchAlbumTrack('Grand Escape.flac', refs(), 'Disc 2')?.disc, 'BD1');
  assert.equal(matchAlbumTrack('Grand Escape.flac', refs(), 'CD1')?.disc, 'CD');
  assert.deepEqual(parseDiscHint('CD2'), { kind: 'CD', number: 2 });
  assert.equal(matchAlbumTrack('Grand Escape.flac', refs(), '', 'audio')?.disc, 'CD');
  assert.equal(matchAlbumTrack('Grand Escape.flac', refs(), '', 'video')?.disc, 'BD1');
  assert.equal(matchAlbumTrack('Grand Escape.flac', refs(), '', 'audio')?.number, 4);
});

test('saved bindings with a duplicated title still map all three CD tracks', () => {
  const weather = [
    track('CD-1', 'Voice of Wind'), track('CD-2', 'Celebration'), track('CD-3', 'Grand Escape'),
    track('DVD-1', 'Grand Escape'), track('DVD-2', 'We\'ll Be Alright'),
  ];
  const map = localBindingByTrack(discPages(weather, 'Weathering With You', 0), [
    { label: 'Weathering With You · 第 1 轨 · Voice of Wind', track: 1 },
    { label: 'Weathering With You · 第 2 轨 · Celebration', track: 2 },
    { label: 'Weathering With You · 第 3 轨 · Grand Escape', track: 3 },
  ]);
  assert.equal(map.size, 3);
  assert.ok([...map.keys()].some(key => key.includes('CD-3')));
  assert.ok(![...map.keys()].some(key => key.includes('DVD-1')));
});
