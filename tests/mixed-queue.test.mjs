import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberAlbum } from '../apps/desktop/src/playback/musicQueue.ts';
import { automaticNext, mixedAlbum, playingSource, playable, adjacent, enqueue, refreshQueue } from '../apps/desktop/src/playback/mixedQueue.ts';

const tracks = ['CD1-1','CD1-2','CD1-3','CD2-1','DVD1-1'].map((position,i) =>
  ({ type_: 'track', position, title: ['A','B','C','D','E'][i], duration: '3:00' }));
const links = [0,1].map(i => ({ ...tracks[i], song: { title: tracks[i].title, id: i+1, disc: '1', number: i+1 } }));
const context = { title: 'Album', media: ['cd','cd','dvd'].map(carrierId => ({ carrierId })),
  albums: [], links, bindings: [], tracks: [{ type_: 'heading', position: '', title: 'Side A' },...tracks] };
const files = [
  { copyId: 'x', track: 1, disc: 'CD2', path: 'D.FLAC', label: 'D' },
  { copyId: 'x', track: 1, disc: 'CD1', path: 'A.wav', label: 'A' },
  { copyId: 'x', track: 2, disc: 'CD1', path: 'B.mkv', label: 'B' },
  { copyId: 'y', track: 2, disc: 'CD1', path: 'B.mp3', label: 'B' },
];
const album = mixedAlbum('edition', 'x', context, files);
const rows = album.filter(playable);
test('list playback stops at the actual queue end, including after reordering', () => {
  const [a,b,d] = rows;
  const custom = enqueue(rows,d,a.key,'next');
  assert.equal(automaticNext(custom,a,'once','off'),d);
  assert.equal(automaticNext(custom,d,'once','off'),b);
  assert.equal(automaticNext(custom,b,'once','off'),undefined);
  assert.equal(automaticNext(custom,b,'once','countdown'),undefined);
  assert.equal(automaticNext([a],a,'once','off'),undefined);
  assert.equal(automaticNext(custom,a,'once','track'),undefined);
});
test('mixed queue respects physical disc order, ignores headings and skips inaccessible tracks', () => {
  assert.deepEqual(album.map(r=>r.title), ['A','B','C','D']);
  assert.deepEqual(rows.map(r=>[r.path,r.songId]), [['A.wav',1],[undefined,2],['D.FLAC',undefined]]);
  assert.equal(adjacent(rows,rows[2].key,1),rows[0]);
  assert.equal(adjacent(rows,rows[0].key,-1),rows[2]);
});
test('handoff requires an exact binding on the same row and copy', () => {
  const local = {mediaToken:'local-audio',mountPoint:'x',playlist:'local:A.wav'};
  assert.equal(playingSource(rows[0],local),'local');
  assert.equal(playingSource(rows[0],{...local,mountPoint:'y'}),undefined);
  assert.equal(playingSource(rows[0],{mountPoint:'edition',playlist:'netease-song:1'}),'netease');
  assert.equal(playingSource(rows[1],local),undefined);
});
test('play-next and append move an existing item and preserve the current key', () => {
  const [a,b,d]=rows;
  assert.deepEqual(enqueue(rows,d,a.key,'next'),[a,d,b]);
  assert.deepEqual(enqueue(rows,a,b.key,'end'),[b,d,a]);
  assert.deepEqual(enqueue(rows,b,b.key,'end'),rows);
  const extra = {...b, key:'other',editionId:'second'};
  const reordered = enqueue(rows,extra,b.key,'next');
  assert.equal(adjacent(reordered,b.key,1),extra);
  assert.equal(adjacent(reordered,extra.key,1),d);
  assert.deepEqual(enqueue([],a,undefined,'next'),[a]);
});
test('unassigned local files are never silently paired with a different song', () => {
  const file={copyId:'x',path:'extra.mp3',label:'extra'};
  const list=mixedAlbum('edition','x',context,[file],file.path);
  assert.equal(list.at(-1).songId,undefined);
  assert.equal(list.at(-1).path,file.path);
  assert.deepEqual(mixedAlbum('edition','x',{...context,tracks:[],links:[]},files).map(r=>r.path),['A.wav','D.FLAC']);
});

test('refreshing an album keeps custom order and cross-album entries, and updates paths', () => {
  const [a,b,d] = rows;
  const other = { ...a, key:'other', editionId:'other', copyId:'another' };
  const updated = { ...a, path:'updated.wav' };
  const saved = { entries: [b,other,d,a], custom:true };
  assert.deepEqual(refreshQueue(saved,[updated,b],b).entries,[b,other,updated]);
  assert.deepEqual(refreshQueue(saved,[updated,b],updated).entries,[b,other,updated]);
  assert.deepEqual(refreshQueue(saved,[other],other),saved);
  assert.deepEqual(refreshQueue(saved, [updated],{...updated,key:'outside'}),{entries:[updated],custom:false});
});
test('a cloud-only tracklist uses the disc numbers maintained by the local file editor', () => {
  const entry={album:{albumId:123,links:[],tracks:[{...links[0].song,durationMs:180000}]}};
  const list=mixedAlbum('edition','x',{...context,tracks:[],links:[],albums:[entry]},[{...files[1],disc:'1'}]);
  assert.equal(list[0].path,'A.wav');
  assert.equal(list[0].songId,1);
});

test('the album browser upgrades saved tracks in place and stays independent from the reordered queue', () => {
  const saved = [{ editionId:'second', tracks:[] }, { editionId:'edition', tracks:[] }];
  const live = { editionId:'edition', rows:album };
  const recent = rememberAlbum(saved, live);
  const order = enqueue(rows, rows[2], rows[0].key, 'next');
  assert.deepEqual(recent.map(item => item.editionId), ['edition','second']);
  assert.deepEqual(order.map(row => row.title), ['A','D','B']);
  assert.deepEqual(recent[0].rows.map(row => row.title), ['A','B','C','D']);
  assert.ok(!JSON.stringify(saved).includes('A.wav'));
});

test('sleep boundaries suppress gapless lookahead and override repeat without changing the queue', () => {
  assert.equal(automaticNext(rows,rows[0],'one','track'),undefined);
  assert.equal(automaticNext(rows,rows[0],'one','album'),rows[1]);
  assert.equal(automaticNext(rows,rows[1],'list','album'),rows[2]);
  assert.equal(automaticNext(rows,rows[2],'list','album'),undefined);
  assert.equal(automaticNext(rows,rows[2],'list','countdown'),rows[0]);
  assert.equal(automaticNext(rows,rows[1],'one','off'),rows[1]);
  const inserted = { ...rows[1], key:'other',editionId:'other' };
  assert.equal(automaticNext([rows[0], inserted,rows[1]],rows[0],'list','album'),undefined);
  assert.equal(automaticNext([rows[0], inserted,rows[1]],rows[0],'list','off'),inserted);
});
