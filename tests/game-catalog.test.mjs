import test from 'node:test';
import assert from 'node:assert/strict';
import { importGame, physicalEditions, vndbWork } from '../apps/desktop/src/game/catalog.ts';

const work = {
  id: '86', display_name: 'クラナド', localized: {'zh-Hans':{value:'克兰纳德'}},
  refs: [{source:'vndb',external_id:'r13'},{source:'vndb',external_id:'v4'}],
  companies: [{attribution_role:'developer',display_name:'Key'}],
  intros: [{lang:'en',value:'English'}, {lang:'zh-Hans',value:'简介'}],
  characters: [{display_name:'A',spoiler:'none'},{display_name:'B',spoiler:'hidden'}],
  screenshots: [{url:'https://image.kungal.iloveren.link/test.webp',sexual:'safe'}, {url:'https://invalid.example/image',sexual:'safe'}],
  releases: [{id:'1',title:'Download',release_kind:'digital'},{id:'2',title:'Unknown',release_kind:'default'}],
};
const dvd = {id:'r13',title:'Full Voice',gtin:'4933032005025',media:[{medium:'dvd',qty:1}],platforms:['win'],
  released:'2008-02-29',languages:[{lang:'ja'}],minage:0,producers:[],vns:[{id:'v4',rtype:'complete'}],patch:false};
test('game catalogue uses unique exact VN references and requires a full physical release', () => {
  assert.equal(vndbWork(work),'v4');
  assert.equal(vndbWork({...work, refs:[...work.refs,{source:'vndb',external_id:'v5'}]}),'');
  const editions = physicalEditions(work,[dvd,dvd,{...dvd,id:'r2',media:[{medium:'in'}]},
    {...dvd,id:'r3',patch:true},{...dvd,id:'r4',vns:[{id:'v4',rtype:'trial'}]},
    {...dvd,id:'r5',vns:[{id:'v5',rtype:'complete'}]},{...dvd,id:'r6',media:[{medium:'dc'}]}]);
  assert.equal(editions.length,1);
  assert.equal(editions[0].barcode,'4933032005025');
  assert.equal(editions[0].rating,'全年龄');
  assert.deepEqual(editions[0].media,[{carrierId:'dvd',label:''}]);
});
test('linked releases merge only by ID and other physical records remain selectable', () => {
  const releases = [{id:'42',release_kind:'physical',refs:work.refs.slice(0,1)},{id:'43',release_kind:'physical',title:'Limited'}];
  const editions = physicalEditions({...work,releases},[{...dvd,media:[{medium:'mrt',qty:1},{medium:'cd',qty:2}]}]);
  assert.equal(editions.length,2);
  assert.deepEqual(editions.find(e=>e.nextmoeRelease==='42').media.map(m=>m.carrierId),['cartridge','cd','cd']);
});
test('work-only import keeps manual edition data and excludes spoilers and untrusted artwork', () => {
  const draft = importGame(work,null,{editionLabel:'限定',barcode:'001',tags:['收藏']},{});
  assert.equal(draft.edition.editionLabel,'限定');
  assert.equal(draft.edition.barcode,'001');
  assert.equal(draft.edition.creator,'Key');
  assert.equal(draft.content.notes,'简介');
  assert.equal(draft.content.game.characters,'A');
  assert.equal(draft.content.game.screenshots.length,1);
  assert.equal(draft.content.game.released,'');
});

test('package artwork belongs to the selected release and takes priority over the work image', () => {
  const front = {type:'pkgfront',sexual:0,violence:0,url:'https://t.vndb.org/cv/63/95863.jpg'};
  const row = {...dvd,images:[{...front,type:'pkgback',url:'https://t.vndb.org/back.jpg'},front]};
  const [release] = physicalEditions(work,[row]);
  const game = importGame({...work,cover:{url:'https://image.kungal.iloveren.link/test.webp'}},release,{},{}).content.game;
  assert.equal(game.coverUrl,front.url);
  assert.equal(game.vndbRelease,'r13');
  assert.equal(game.nextmoeWork,'86');
});

test('work snapshot keeps separate galleries, language variants, cast and per-site scores', () => {
  const image = n => ({url:'https://image.kungal.iloveren.link/'+n+'.webp',sexual:n%2 ? 'suggestive':'safe'});
  const staff = {display_name:'CV'};
  const detailsWork = {...work,
    credits:[{role_name:'声优',credits:[staff,staff]},{role_name:'音乐',credits:[staff]}],
    characters:[{display_name:'原名',localized:{'zh-Hans':{value:'译名'}},voices:[staff,staff],
      roster_role:'main',spoiler:'none',image:image(2),figure:image(4)}],
    claim:{site:'kungal',site_work_id:'97',state:'live'},
    links:[{source:'web',url:'file:///x'},{source:'web',url:'https://example.org/'},{source:'web',url:'https://user@example.org/'}],
    ratings:[{source:'nextmoe',score:7.84,vote_count:39}],
    screenshots:Array.from({length:15},(_,i)=>image(i)),covers:Array.from({length:17},(_,i)=>image(i+20))};
  const game = importGame(detailsWork,null,{},{}).content.game;
  assert.equal(game.staff,'声优 · CV\n音乐 · CV');
  assert.equal(game.details.cast[0].figure,image(4).url);
  assert.equal(game.details.cast[0].translated,'译名');
  assert.deepEqual(game.details.cast[0].voices,['CV']);
  assert.equal(game.details.kunId,'97');
  assert.equal(game.screenshots.length,15);
  assert.equal(game.details.covers.length,17);
  assert.equal(game.details.restricted.length,15);
  assert.equal(game.details.intros.length,2);
  assert.equal(game.details.links.length,1);
  assert.deepEqual(game.details.ratings,[{site:'nextmoe',score:7.84,votes:39}]);
});
test('legacy credits are grouped by role without changing manual text',async () => {
  const {staffGroups} = await import('../apps/desktop/src/game/supplement.ts');
  assert.deepEqual(staffGroups('声优 · A、B、A\n声优 · C\n自定义内容'),[
    {role:'声优',names:['A','B','C']},{role:'',names:['自定义内容']}]);
  assert.equal(importGame(work,null,{},{}).content.game.details.kunId,'');
});

test('the work original language takes precedence over the edition and preserves alternate intros', async () => {
  const {introductionPages} = await import('../apps/desktop/src/game/supplement.ts');
  const {notes,game} = importGame({...work,olang:'en'},{language:'日语'},{},{}).content;
  assert.equal(notes,'English');
  assert.equal(game.details.originalLanguage,'en');
  assert.deepEqual(introductionPages(game.details,notes).map(i=>i.lang),['en','zh-Hans']);
  assert.deepEqual(introductionPages(game.details,'简介').map(i=>i.lang),['en','zh-Hans']);
  assert.deepEqual(introductionPages(game.details,'作者笔记').map(i=>i.lang),['en','自定义','zh-Hans']);
});
test('missing original falls back to saved text, including snapshots without original language', async () => {
  const {introductionPages} = await import('../apps/desktop/src/game/supplement.ts');
  const {game,notes} = importGame({...work,olang:'ja'},null,{},{}).content;
  assert.equal(notes,'简介');
  assert.equal(introductionPages(game.details,notes)[0].lang,'zh-Hans');
  delete game.details.originalLanguage;
  assert.equal(introductionPages(game.details,'自填')[0].text,'自填');
  assert.equal(introductionPages(undefined,'').length,0);
});
