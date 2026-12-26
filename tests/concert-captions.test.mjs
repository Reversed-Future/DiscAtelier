import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SongClock } from '../apps/desktop/src/playback/concert/songClock.ts';
import { applyTitle, singingSamples } from '../apps/desktop/src/playback/concert/audioSections.ts';

const labels=['第一行定位测试','第二个校准点','第三段验证内容','本行不带译文','测试第五句','末尾时间确认'];
const lines=labels.map((text,i)=>({text,seconds:i*4,translation:i===3?'':'译文'+i}));
const sample=(i,start)=>({text:labels[i],start,end:start+4});

test('a single line, a repeated detection or unrelated speech cannot take over subtitles',()=>{
  const clock=new SongClock(lines,100,150);
  clock.observe([sample(0,102),sample(0,102),sample(0,106),{text:'unrelated',start:110,end:113}]);
  assert.equal(clock.at(103),undefined);
  clock.observe([sample(1,124)]);
  assert.equal(clock.at(103),undefined);
  assert.equal(clock.covers(100,112),false);
});

test('time calibration keeps the pair together, preserves gaps and respects the next MC even with a delay',()=>{
  const clock=new SongClock(lines,100,123);
  clock.observe([sample(0,102),sample(1,106)]);
  assert.equal(clock.at(101),undefined);
  assert.equal(clock.at(102).translation,'译文0');
  assert.equal(clock.at(106,0.1).translation,'译文0');
  assert.equal(clock.at(106).translation,'译文1');
  assert.equal(clock.at(105.95,-0.1).translation,'译文1');
  assert.equal(clock.at(115).translation,'');
  assert.equal(clock.at(123,5),undefined);
  assert.equal(clock.covers(102,114),true);
  assert.equal(clock.covers(112,124),false);
  assert.equal(clock.observe([sample(0,102),sample(1,106)]),false);
  assert.equal(clock.at(99,-5),undefined);
});

test('calibration follows changes of pace and never extrapolates indefinitely',()=>{
  const clock=new SongClock(lines,0,180);
  clock.observe([sample(0,2),sample(1,6),sample(4,20),sample(5,24)]);
  assert.equal(clock.at(3).text,labels[0]);
  assert.equal(clock.at(21).text,labels[4]);
  assert.equal(clock.at(90),undefined);
  const late=new SongClock([...lines,{...lines[0],seconds:100}],0,180);
  late.observe([sample(0,2),sample(1,6)]);
  assert.equal(late.at(103),undefined);
});

test('a cut between two confirmed spans does not play the skipped lines',()=>{
  const clock=new SongClock(lines,0,45);
  clock.observe([sample(0,0),sample(1,4),sample(4,28),sample(5,32)]);
  assert.equal(clock.at(5).text,labels[1]);
  assert.equal(clock.at(10),undefined);
  assert.equal(clock.at(20),undefined);
  assert.equal(clock.at(29).text,labels[4]);
});

test('an instrumental break, an empty file and ambiguous repeated lines yield to dialogue',()=>{
  const clock=new SongClock([lines[0],lines[1],{...lines[2],seconds:25}],0,60);
  clock.observe([sample(0,0),sample(1,4)]);
  assert.equal(clock.at(15),undefined);
  assert.equal(clock.covers(4,16),false);
  const empty=new SongClock([],0,90);
  assert.equal(empty.observe([sample(0,0),sample(1,4)]),false);
  const twice=new SongClock([...lines,...lines.map(l=>({...l,seconds:l.seconds+30}))],0,90);
  twice.observe([sample(0,15),sample(1,19)]);
  assert.equal(twice.at(16),undefined);
});

test('song hits share transient ASR samples only in memory; storage contains no transcript',()=>{
  const original={start:5,unnamed:true,title:'未识别曲目'};
  const samples=[sample(1,10)];
  const [row]=applyTitle([original],original,{title:'示例',id:5,samples},7);
  assert.equal(singingSamples.get(row).track,7);
  assert.equal(singingSamples.get(row).parts,samples);
  assert.equal(JSON.stringify(row).includes(labels[1]),false);
  assert.deepEqual(JSON.parse(JSON.stringify(row)),{start:5,title:'示例',songId:5});
});
