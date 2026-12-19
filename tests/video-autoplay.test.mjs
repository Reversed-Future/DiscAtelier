import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextLocal, nextBluray, nextDvd, mayAdvance, remaining, waitingForVideoClock } from '../apps/desktop/src/playback/videoSequence.ts';

const movie = { sessionId: 'a', phase: 'playing', durationSeconds: 1200, positionSeconds:1199.6,
  rate:1, dvdMenu:false, dvdTitle:2, paused:false, seeking:false, error:null };
test('autoplay holds the previous timeline until the new decoder clock advances', () => {
  const next = { ...movie, sessionId: 'b', positionSeconds: 0 };
  for (const phase of ['loading', 'buffering', 'playing']) {
    assert(waitingForVideoClock({ ...next, phase, durationSeconds: null }));
    assert(waitingForVideoClock({ ...next, phase }));
  }
  assert(!waitingForVideoClock({ ...next, positionSeconds: 0.01 }));
  assert(!waitingForVideoClock({ ...next, dvdMenu: true }));
  for (const phase of ['paused', 'stopped', 'failed', 'interrupted', 'ended']) {
    assert(!waitingForVideoClock({ ...next, phase }));
  }
});
test('local autoplay follows the selected copy without wrapping', () => {
  const s = {source:{mediaToken:'local-video',mountPoint:'one'}};
  const files = ['a.mp4','b.mp4'].map(path=>({copyId:'one',path,title:path}));
  assert.equal(nextLocal(s,files,0).path,'b.mp4');
  assert.equal(nextLocal(s,files,-1),null);
  assert.equal(nextLocal(s,files,1),null);
  assert.equal(nextLocal(s,[files[0],{...files[1],copyId:'two'}],0),null);
  assert.equal(nextLocal(s,[files[0],files[0]],0),null);
});
test('BD follows playlist order, skips short clips and already played streams', () => {
  const rows = [['00001.mpls',1200,'1'],['00002.mpls',6,'2'],['00003.mpls',1200,'1'],
    ['00004.mpls',1180,'3']].map(([playlist,durationSeconds,clipId])=>({playlist,durationSeconds,segments:[{clipId}]}));
  assert.equal(nextBluray(rows,'00001.mpls').playlist,'00004.mpls');
  assert.equal(nextBluray(rows,'00004.mpls'),null);
  assert.equal(nextBluray(rows,'bd-menu'),null);
  const all = {...rows[0],playlist:'00000.mpls',segments:[...rows[0].segments,...rows[3].segments]};
  assert.equal(nextBluray([all,...rows],'00001.mpls').playlist,'00004.mpls');
  assert.equal(nextBluray([rows[0],all],'00001.mpls'),null);
});
test('DVD titles are one-based and end at last title', () => {
  assert.equal(nextDvd(1,3).title,2);
  assert.equal(nextDvd(3,3),null);
  assert.equal(nextDvd(0,3),null);
});
test('only EOF or a return to the menu near the end may advance', () => {
  const menu = {...movie,dvdMenu:true,dvdTitle:null,positionSeconds:0};
  assert(mayAdvance(movie,menu));
  assert(mayAdvance(movie,{...movie,phase:'ended'}));
  for(const change of [{phase:'stopped'},{phase:'failed'},{phase:'stopping'},{phase:'paused'},
    {dvdTitle:3},{phase:'ended',sessionId:'b'},{error:'ejected',phase:'ended'}]) {
    assert(!mayAdvance(movie,{...movie,...change}));
  }
  for(const change of [{positionSeconds:100},{seeking:true},{paused:true},{dvdTitle:null}]) {
    assert(!mayAdvance({...movie,...change},menu));
  }
  assert.equal(remaining({...movie,durationSeconds:null}),Infinity);
});
