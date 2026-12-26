import { test } from 'node:test';
import assert from 'node:assert/strict';
import {AudioSections,applyTitle,mergeSections,needsTitle} from '../apps/desktop/src/playback/concert/audioSections.ts';
import concert from '../packages/netease-sidecar/concert.cjs';
import { extendSpeech, mayDetectMc, recordMc } from '../apps/desktop/src/playback/concert/interlude.ts';
import { MusicSections } from '../apps/desktop/src/playback/concert/musicSections.ts';
import { parseSet, editedSet, retimeLine, stamp, segments, atTime, recordHit, markRow, concertKey, textFor } from '../apps/desktop/src/playback/concert/timeline.ts';

test('recognition accepts a three-second mono PCM envelope and rejects other sizes locally', async () => {
  const bytesPerSecond = 8000 * 2;
  assert.equal(concert.encodedLength, Buffer.alloc(3 * bytesPerSecond).toString('base64').length);
  for (const size of [0, 3 * bytesPerSecond - 2, 8 * bytesPerSecond]) {
    await assert.rejects(concert.match({}, Buffer.alloc(size).toString('base64')), /invalid window/);
  }
});

test('editing a different chapter preserves the original unnamed and recognized cues',()=>{
  const original=[
    {title:'Opening',start:0},
    {title:'第 2 章',start:20,unnamed:true},
    {title:'MC',start:40.125,detected:true,songId:8},
    {title:'MC',start:60,detected:true,songId:9},
  ];
  const edited=editedSet(textFor(original).replace('Opening','Intro\nBreak'),120,original);
  assert.deepEqual(edited.slice(2),original.slice(1));
  const named=recordHit(edited,{id:12,title:'曲目二'},27);
  assert.equal(named[2].title,'曲目二');
  assert.equal(named[2].start,20);
  const manual=editedSet('00:20 手动名称\n00:45 MC\n01:00 MC',120,original);
  assert.deepEqual(manual,[{title:'手动名称',start:20},{title:'MC',start:45},original[3]]);
  assert.equal(recordHit(manual,{id:12,title:'曲目二'},27),manual);
});

test('replacing timecodes keeps only one timestamp and leaves other lines intact',()=>{
  for(const line of ['[03:17.425] 曲目一','[03:17.425]曲目一','01:03:17.1 曲目一','03:17 曲目一','曲目一']) {
    const {text,caret}=retimeLine(line+'\nMC',0,32.25);
    assert.equal(text,'00:00:32.250 曲目一\nMC');
    assert.equal(caret,text.indexOf('\n'));
    assert.equal(parseSet(text,60)[0].title,'曲目一');
  }
  const {text}=retimeLine('01. Opening\n02. [00:20] MC',15,25);
  assert.equal(text,'01. Opening\n02. 00:00:25 MC');
  assert.deepEqual(parseSet(text,60)[1],{title:'MC',start:25});
  for(const invalid of ['[00:10 A','00:10] A','[00:10]']) assert.throws(()=>parseSet(invalid,60));
});

test('concert timecodes round-trip with hours, milliseconds, MC and untimed tracks',()=>{
  const set=parseSet('00:00 Opening\n[03:17.425] 曲目一\nMC\n1:03:07 安可',4000);
  assert.deepEqual(parseSet(textFor(set),4000),set);
  assert.equal(stamp(3599.9996),'01:00:00');
  assert.deepEqual(segments(set,4000).map(x=>x.endSeconds),[197.425,3787,4000]);
  assert.equal(atTime(set,197.424),0);
  assert.equal(atTime(set,197.425),1);
  assert.equal(atTime(set,3787),3);
  assert.throws(()=>markRow(set,2,99));
  assert.equal(markRow(set,2,456)[2].start,456);
});

test('no evenly spaced guesses, invalid or duplicate times',()=>{
  for(const t of ['','00:12 A\n00:12 B','00:60 A','00:12 A\n00:10 B','00:20 A','00:01:77 A','00:00']) {
    assert.throws(()=>parseSet(t,20));
  }
  assert.deepEqual(segments(parseSet('曲目一\n曲目二',20),20),[]);
  assert.equal(parseSet('01. 开场\n02. 曲目二',20)[1].title,'曲目二');
  assert.equal(parseSet('01. 开场\n1998. 夏',20)[1].title,'1998. 夏');
  assert.deepEqual(segments(parseSet('00:04 A',20),20).map(m=>m.startSeconds),[0,4]);
});

test('matches can name empty chapters, but preserve edits and ignore ambiguous repeats',()=>{
  const hit={id:42,title:'曲目一'};
  const user=parseSet('00:00 第 1 章',60);
  assert.equal(recordHit(user,hit,8),user);
  assert.equal(recordHit([{...user[0],unnamed:true}],hit,8)[0].start,0);
  const repeated=parseSet('曲目一\nMC\n曲目一',60);
  assert.equal(recordHit(repeated,hit,8),repeated);
  const aligned=recordHit(parseSet('曲目一\nMC',60),hit,8);
  assert.equal(aligned[0].start,8);
  assert.equal(aligned[1].start,null);
  const guessed=recordHit([],hit,5);
  assert.equal(recordHit(guessed,hit,29),guessed);
  assert.equal(recordHit(guessed,{id:52,title:'曲目二'},40).length,2);
});

test('timelines stay separate per file, copy, disc and DVD title',()=>{
  const key=(mediaToken,mountPoint,playlist,dvdTitle)=>concertKey({source:{mediaToken,mountPoint,playlist},dvdTitle});
  assert.notEqual(key('local-video','a','local:a'),key('local-video','b','local:a'));
  assert.notEqual(key('local-video','a','local:a'),key('local-video','a','local:b'));
  assert.notEqual(key('disc','D','dvd-menu',1),key('disc','D','dvd-menu',2));
  assert.notEqual(key('disc','D','dvd-menu',1),key('disc2','D','dvd-menu',1));
  assert.equal(key('disc','D','dvd-menu',1),key('disc','E','dvd-menu',1));
});

const trackA={id:1,title:'曲目 A'}, trackB={id:2,title:'曲目 B'};
const speechAt=(...ends)=>ends.reduce(extendSpeech,undefined);

test('three consecutive speech windows split the preceding song and allow a short MC',()=>{
  const a=recordHit([],trackA,0);
  assert.equal(mayDetectMc([], -1),false);
  assert.equal(recordMc(a,speechAt(33,36)),a);
  assert.equal(recordMc(a,speechAt(33,36,45)),a);
  assert.equal(recordMc(a,speechAt(33,35,38)),a);
  assert.equal(recordMc(a,speechAt(33,39,45)),a);
  assert.equal(recordMc(a,speechAt(33,39,42))[1].start,30);
  const mc=recordMc(a,speechAt(33,36.75,39.75));
  assert.equal(recordMc(mc,speechAt(42,45,48)),mc);
  const songs=recordHit(mc,trackB,42);
  assert.deepEqual(segments(songs,80).map(m=>[m.label,m.startSeconds,m.endSeconds]),
    [['曲目 A',0,30],['MC',30,42],['曲目 B',42,80]]);
});

test('local breaks leave titles unassigned and preserve all set lists',()=>{
  const music=new MusicSections();
  let t=0;
  function feed(count,level,steady=true) {
    for(let i=0;i<count;i++) music.observe(t+=3,{level,steady});
  }
  feed(2,76);
  assert.deepEqual(music.split([],t),[]);
  feed(4,76);
  const first=music.split([],t);
  assert.equal(first[0].untitled,true);
  assert.equal(first[0].start,0);
  assert.deepEqual(recordHit(first,trackA,18),recordHit([],trackA,0));
  feed(24,78);
  feed(1,30);
  feed(6,79);
  assert.equal(music.split(first,t),first);
  feed(2,23);
  const transition=t;
  feed(1,75,false);
  feed(6,79);
  assert.deepEqual(music.split(first,t).map(r=>r.start),[0,transition]);
  for (const rows of [parseSet('曲目 A\n曲目 B',500),parseSet('00:00 曲目 A',500)]) {
    assert.equal(music.split(rows,t),rows);
  }
  music.reset();
  feed(3,76);
  t+=12;
  feed(3,76);
  assert.deepEqual(music.split([],t),[]);
});

test('MC keeps manual timestamps and uses only the immediate untimed MC slot',()=>{
  const run=speechAt(33,36,39);
  const manual=parseSet('00:00 曲目 A\n00:50 曲目 B',90);
  assert.equal(recordMc(manual,run),manual);
  const set=recordHit(parseSet('曲目 A\nMC\n曲目 B\nMC',90),trackA,0);
  const aligned=recordMc(set,run);
  assert.deepEqual(aligned.map(r=>r.start),[0,30,null,null]);
  assert.deepEqual(recordHit(aligned,trackB,43).map(r=>r.start),[0,30,43,null]);
  const native=[{...manual[0],songId:1},{start:28,title:'第 2 章',unnamed:true},manual[1]];
  assert.equal(recordMc(native,speechAt(30,33,36)),native);
  const marked=recordMc(native,run);
  assert.deepEqual(marked.map(r=>r.start),[0,28,50]);
  assert.deepEqual(marked.map(r=>r.title),['曲目 A','MC','曲目 B']);
});

test('concert scan spans batches, holds the music onset and excludes speech',()=>{
  const a=new AudioSections();
  const loud={level:65,steady:true,talking:false},speech={level:44,steady:false,talking:true};
  a.append(0,Array(4).fill(loud));
  a.append(12,Array(9).fill(loud));
  a.append(39,Array(3).fill(speech));
  a.append(48,Array(6).fill(loud));
  assert.deepEqual(a.rows.map(r=>r.start),[0,39,48]);
  assert.deepEqual(a.rows.filter(needsTitle).map(r=>r.start),[0,48]);
});

test('singing only updates the original unnamed section and preserves manual edits and chapter times',()=>{
  const target={title:'未识别曲目',start:50,detected:true,untitled:true};
  const fixed={title:'用户填写',start:50};
  const hit={title:'测试',id:77};
  const written=[fixed];
  assert.equal(applyTitle(written,target,hit),written);
  assert.equal(applyTitle(written,fixed,hit),written);
  assert.equal(mergeSections(written,[{...target,start:120}]),written);
  const merged=mergeSections([target],[{...target,start:52},{...target,start:125}]);
  assert.deepEqual(merged.map(r=>r.start),[50,125]);
  const saved=applyTitle(merged,target,hit);
  assert.equal(saved[0].start,50);
  assert.equal(saved[0].songId,77);
  assert.equal(saved[0].title,'测试');
  assert.equal(saved[1],merged[1]);
  assert.equal(applyTitle(saved,saved[0],{title:'替换',id:88}),saved);
  const chapter={title:'第 1 章',start:5.17,unnamed:true};
  assert.equal(applyTitle([chapter],chapter,hit)[0].start,5.17);
});

test('concert phrase lookup keeps only the first title and id, with no singer or transcript',async()=>{
  const requests=[];
  const api={search:async args=>{
    requests.push(args);
    return {body:{code:200,result:{songs:[{name:'测试曲',id:42,lyrics:{txt:'discard'},artists:[{name:'测试者'}]},{name:'其他',id:43}]}}};
  }};
  const query='日本語の認識確認';
  assert.deepEqual(await concert.phrase(api,query),[{id:42,title:'测试曲'}]);
  for(const q of ['短句',null,'123456','字幕'.repeat(9),'一二三四五六\n']) await assert.rejects(concert.phrase(api,q));
  assert.deepEqual(requests,[{keywords:query,type:1006,offset:0,limit:10}]);
});
