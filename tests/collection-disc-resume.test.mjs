import test from 'node:test';
import assert from 'node:assert/strict';
import { playbackDiscs, latestDisc, resolveDisc, finishedRecord, contentLabel } from '../apps/desktop/src/playback/collectionDiscs.ts';

const edition = { title: '电影', categoryId: 'video', media: ['本编', '特典 1', '特典 2'].map(label => ({carrierId:'bd',label})) };
const record = (token, time, title) => ({ source:{mediaToken:token, playlist:'bd-menu',label:'蓝光'}, title:'蓝光',
  dvdTitle:title, positionSeconds:time, durationSeconds:900, updatedAt:`2026-11-02T12:00:0${title}Z` });
const binding = (n, token, bookmark=null) => ({discKey:`manual:${n}`,mediaToken:token,bookmark});
const bindings=[binding(1,'feature',record('feature',43,1)),binding(3,'bonus',record('bonus',194,4))];
const drives=(token,slot,copy='my-copy',kind='bluray',playlists=[]) => ({
  drive:{mountPoint:'G:',medium:{token,kind,label:'光盘',playlists}}, binding:copy?{copyId:copy,discKey:slot}:null
});
const discs=playbackDiscs(edition,[],bindings);
const resolve=(d,drives) => resolveDisc('my-copy', d, bindings, drives);

test('same edition retains distinct resume entries for the feature and both bonus discs',()=>{
  assert.equal(discs.length,3); assert.equal(latestDisc(discs).key,'manual:3');
  assert.equal(discs[0].bookmark.positionSeconds,43); assert.equal(discs[1].bookmark,null);
  assert.equal(contentLabel(discs[2].bookmark),'标题 4');
  assert.equal(contentLabel({...discs[2].bookmark,title:'制作访谈'}),'制作访谈');
});
test('only the requested optical medium and copy can start automatically',()=>{
  const main=drives('feature','manual:1'), bonus=drives('bonus','manual:3');
  for(const present of [[],[main],[drives('different','manual:3')],[drives('bonus','manual:3','other-copy')],[drives('bonus','manual:3','my-copy','dvdVideo')]]) {
    assert.equal(resolve(discs[2],present).type,'wait');
  }
  assert.equal(resolveDisc('my-copy',discs[2],[],[bonus]).type,'wait');
  assert.deepEqual(resolve(discs[2],[main,bonus]),{type:'play',mount:'G:',token:'bonus',playlist:'bd-menu',seconds:194,title:4});
});
test('only unassigned matching media are offered for explicit association',()=>{
  const present=[drives('new',null,null),drives('whole',null),drives('bound','manual:1'),drives('foreign',null,'another'),drives('dvd',null,null,'dvdVideo')];
  assert.deepEqual(resolve(discs[1],present).choices.map(x=>x.drive.medium.token),['new','whole']);
  assert.equal(resolve(discs[2],present).choices.length,0);
});
test('finished title restarts its own title; missing direct playlist is not substituted',()=>{
  const ready=drives('bonus','manual:3');
  const replay={...discs[2],bookmark:{...discs[2].bookmark,completed:true}};
  assert.ok(finishedRecord(replay.bookmark)); assert.equal(resolve(replay,[ready]).seconds,0);
  assert.equal(resolve(replay,[ready]).title,4);
  const direct={...discs[2],bookmark:{...discs[2].bookmark,dvdTitle:null,source:{...discs[2].bookmark.source,playlist:'00007.mpls'}}};
  assert.equal(resolve(direct,[ready]).type,'unavailable');
  assert.equal(resolve(direct,[drives('bonus','manual:3','my-copy','bluray',['00007.mpls'])]).seconds,194);
});
test('first play and resume use carrier-specific DVD and bonus CD routes',()=>{
  for(const [carrier,kind,playlist,n] of [['dvd','dvdVideo','dvd-menu',2],['cd','audioCd','cd-track:3',null]]) {
    const ed={...edition,media:[{carrierId:carrier,label:'附盘'}]};
    const d=drives('bonus','manual:1','my-copy',kind,['cd-track:1','cd-track:3']);
    const first=playbackDiscs(ed,[],[])[0];
    assert.equal(resolveDisc('my-copy',first,[binding(1,'bonus')],[d]).playlist,carrier==='dvd'?'dvd-menu':'cd-track:1');
    const row={...record('bonus',14,2),dvdTitle:n,source:{mediaToken:'bonus',playlist,label:'Disc'}};
    const b=[binding(1,'bonus',row)], slot=playbackDiscs(ed,[],b)[0];
    assert.equal(resolveDisc('my-copy',slot,b,[d]).playlist,playlist); assert.equal(resolveDisc('my-copy',slot,b,[d]).seconds,14);
  }
});
