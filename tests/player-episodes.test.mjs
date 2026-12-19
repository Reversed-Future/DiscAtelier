import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterOptions } from '../apps/desktop/src/local/collectionEpisodes.ts';
import { mergeEpisodes } from '../apps/desktop/src/video/mergedEpisodes.ts';
import { nextLocal } from '../apps/desktop/src/playback/videoSequence.ts';
import { buildPlayerEpisodes, currentEpisodeIndex, localEpisodeTitle, normalizePath, videoBindingsForCopy } from '../apps/desktop/src/playback/episodeGallery.ts';

const binding = (path, episode, label = '', copyId = 'copy-1') => ({ copyId, path, label, episode, track: null });
const chapter = (id, number, title, extra = {}) => ({
  id, number: String(number), title, originalTitle: title, group: `第 ${extra.seasonNumber || 1} 季`,
  airDate: '2026-01-01', duration: '24 分钟', ...extra,
});
const metadata = (chapters, images = [], posterUrl = '') => ({
  work: { source: 'tmdbTv', externalId: 7, title: '作品', originalTitle: '作品', posterUrl, images, chapters },
  physical: {},
});

test('video bindings keep only this copy, drop audio, dedupe and sort by episode', () => {
  const values = [
    binding('C:\\Show\\E02.mkv', 2),
    binding('C:\\Show\\E01.mkv', 1),
    binding('c:/show/e01.MKV', 1),
    binding('C:\\Show\\track.mp3', 3),
    binding('C:\\Other\\E04.mkv', 4, '', 'copy-2'),
    binding('C:\\Show\\bonus.mkv', null),
  ];
  const result = videoBindingsForCopy(values, 'copy-1');
  assert.deepEqual(result.map(row => row.path), ['C:\\Show\\E01.mkv', 'C:\\Show\\E02.mkv']);
});

test('saved labels resolve the season whose episode title they contain', () => {
  const rows = [
    chapter(11, 1, '第一季第一集', { seasonNumber: 1, imageUrl: 's1-still' }),
    chapter(21, 1, '第二季第一集', { seasonNumber: 2, imageUrl: 's2-still' }),
    chapter(22, 2, '第二季第二集', { seasonNumber: 2, imageUrl: 's2-still-2' }),
  ];
  const items = buildPlayerEpisodes(metadata(rows), [
    binding('C:\\Show\\S02E01.mkv', 1, '作品 · 第 1 章 · 第二季第一集'),
    binding('C:\\Show\\S02E02.mkv', 2, '作品 · 第 2 章 · 第二季第二集'),
  ], 'C:\\Show\\S02E01.mkv');
  assert.equal(items[0].title, '第二季第一集');
  assert.equal(items[0].stillUrl, 's2-still');
  assert.equal(items[1].title, '第二季第二集');
  assert.equal(items[0].badge, '01');
});

test('missing episode stills fall back to a backdrop, then the poster, then nothing', () => {
  const rows = [chapter(11, 1, '第一集', { seasonNumber: 1, imageUrl: '' })];
  const withBackdrop = metadata(rows, [{ kind: 'backdrop', url: 'backdrop-full', previewUrl: 'backdrop-small', width: 100, height: 60, language: '' }], 'poster');
  assert.equal(buildPlayerEpisodes(withBackdrop, [binding('C:\\Show\\E01.mkv', 1)], 'C:\\Show\\E01.mkv')[0].stillUrl, 'backdrop-small');
  const posterOnly = metadata(rows, [], 'poster');
  assert.equal(buildPlayerEpisodes(posterOnly, [binding('C:\\Show\\E01.mkv', 1)], 'C:\\Show\\E01.mkv')[0].stillUrl, 'poster');
  assert.equal(buildPlayerEpisodes(null, [binding('C:\\Show\\E01.mkv', 1)], 'C:\\Show\\E01.mkv')[0].stillUrl, '');
});

test('only explicit numbers populate the fallback for a collection without chapter metadata', () => {
  const value = binding('C:\\Show\\No.Metadata.E05.mkv', 5, '作品 · 第 5 章 · 第五集');
  assert.equal(localEpisodeTitle(value), '第五集');
  const items = buildPlayerEpisodes(null, [value], 'C:\\Show\\No.Metadata.E05.mkv');
  assert.equal(items[0].title, '第五集');
  assert.equal(items[0].badge, '05');
  const sparse = buildPlayerEpisodes(null,[value,binding('extra.mkv',7)],value.path);
  assert.equal(nextLocal({source:{mountPoint:'copy-1',mediaToken:'local-video'}},sparse,0),null);
  assert.deepEqual(buildPlayerEpisodes(null,[binding('bonus.mkv', null)],'bonus.mkv'),[]);
  assert.equal(currentEpisodeIndex(items, 'c:/show/no.metadata.e05.MKV'), 0);
  assert.equal(normalizePath('C:\\Show\\E01.mkv'), 'c:/show/e01.mkv');
});

test('47 scanned files yield the saved 12 episodes, empty slots never advance into extras', () => {
  const meta = metadata(Array.from({length:12}, (_,i) => chapter(i+1, i+1, '分集'+(i+1))));
  const files = Array.from({length:47}, (_,i) => binding('file'+i+'.mkv', null, '作品'));
  files[1].episode = 1;
  files[3].episode = 3;
  files[4].episode = 1;
  files[5].episode = 35;
  const get = () => buildPlayerEpisodes(meta,videoBindingsForCopy(files,'copy-1'),files[4].path);
  const items = get();
  assert.equal(items.length,12);
  assert.equal(items[0].path,files[4].path);
  assert.equal(items[1].path,null);
  assert.equal(items[1].title,'分集2');
  assert.equal(currentEpisodeIndex(items,files[4].path),0);
  const movie = {source:{mountPoint:'copy-1',mediaToken:'local-video'}};
  assert.equal(nextLocal(movie,items,0),null);
  files[2].episode = 2;
  assert.equal(nextLocal(movie,get(),0).path,files[2].path);
  assert.equal(nextLocal(movie,get(),2),null);
});

test('the picker and player share merged numbering and distinguish repeated episode titles across seasons', () => {
  const meta = metadata([chapter(11, 1, '开场', {seasonNumber:1}), chapter(21,1,'开场',{seasonNumber:2}),
    chapter(23,3,'第三集',{seasonNumber:2})]);
  const tracks = chapterOptions(mergeEpisodes([meta.work]));
  assert.deepEqual(tracks.map(track=>track.number),[1,1,3]);
  const files = tracks.map((t,i)=>binding(i+'.mp4',t.number,`作品 · 第 ${t.number} 章 · ${t.title}`));
  const items = buildPlayerEpisodes(meta,files,'1.mp4');
  assert.deepEqual(items.map(item=>item.path),['1.mp4','2.mp4']);
  assert.equal(items[0].groupLabel,'第 2 季');
});

test('linked sources share one picker row and one player card, even for an old positional save', () => {
  const bgm = {source:'bangumi',externalId:10,chapters:[
    chapter(201,7,'车站',{episodeKind:0}),chapter(202,8,'海边',{episodeKind:0}),
  ]};
  const tmdb = metadata([chapter(301,7,'车站',{seasonNumber:1,imageUrl:'still-7'}),
    chapter(302,8,'海边',{seasonNumber:1,imageUrl:'still-8'})]).work;
  const data = {work:bgm, additionalWorks:[tmdb]};
  assert.deepEqual(chapterOptions(mergeEpisodes([bgm,tmdb])).map(track=>track.number),[7,8]);
  const files = [binding('old.mkv',1,'作品 · 第 1 章 · 车站'),binding('new.mp4',8)];
  const items = buildPlayerEpisodes(data,files,'old.mkv');
  assert.deepEqual(items.map(item=>[item.number,item.path,item.stillUrl]),[[7,'old.mkv','still-7'],[8,'new.mp4','still-8']]);
});
