import test from 'node:test';
import assert from 'node:assert/strict';
import { companies, coverUrl, importIgdb, packageNames } from '../apps/desktop/src/game/igdb.ts';
import { importPackage } from '../apps/desktop/src/game/offline.ts';
import { emptyGame } from '../apps/desktop/src/game/catalog.ts';

const game = { id:123, name:'Cyberpunk 2077', summary:'作品简介', cover:{ image_id:'co2mjs' },
  first_release_date:1607558400, platforms:[{name:'PlayStation 4'},{name:'PlayStation 5'}],
  involved_companies:[{developer:true,company:{name:'CD Projekt RED'}},{developer:true,company:{name:'CD Projekt RED'}},
    {publisher:true,company:{name:'CD Projekt'}}],
  alternative_names:[{name:'サイバーパンク2077'},{name:'Cyberpunk 2077'}] };
const edition={title:'',creator:'',editionLabel:'',barcode:'',catalogNumber:'',media:[]};
const content={notes:'',game:emptyGame()};
const ps4={id:'M1077654',title:'Cyber punk 2077',version:'',platform:'PS4',released:'2020',
  language:'日语',publisher:'SPIKE CHUNSOFT',rating:'',barcodes:[],products:['PLJS-36125'],
  carrier:'bd',label:'Blu-ray Disc',quantity:2};

test('IGDB thumbnails and artwork use the same validated image ID',()=>{
  assert.equal(coverUrl(game,true),'https://images.igdb.com/igdb/image/upload/t_cover_small_2x/co2mjs.jpg');
  assert.equal(coverUrl(game),'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co2mjs.jpg');
  for(const cover of [null,{image_id:'../bad'},{image_id:'x?y'}]) assert.equal(coverUrl({...game,cover}),'');
});
test('A work alone does not assign a package date or choose between platforms',()=>{
  const result=importIgdb(game,edition,content,false);
  assert.equal(result.content.game.platform,'');
  assert.equal(result.content.game.released,'');
  assert.equal(result.content.game.publisher,'CD Projekt');
  assert.equal(result.content.notes,game.summary);
  assert.equal(companies(game,'developer'),'CD Projekt RED');
  assert.deepEqual(packageNames(game),['Cyberpunk 2077','サイバーパンク2077']);
  assert.equal(importIgdb({...game,platforms:[game.platforms[0]]},edition,content,false).content.game.platform,'PlayStation 4');
});
test('MADB supplies the exact physical edition and preserves the IGDB work identity',()=>{
  const result=importIgdb(game,edition,content,false,{row:ps4,term:''});
  assert.equal(result.edition.title,game.name);
  assert.equal(result.edition.creator,'CD Projekt RED');
  assert.equal(result.edition.editionLabel,'');
  assert.equal(result.edition.catalogNumber,'PLJS-36125');
  assert.equal(result.edition.media.length,2);
  assert.equal(result.content.game.publisher,ps4.publisher);
  assert.equal(result.content.game.platform,'PS4');
  assert.equal(result.content.game.igdbGame,'123');
  assert.equal(result.content.game.madbPackage,'M1077654');
  const ps5={...ps4,id:'M1078933',title:'Cyberpunk 2077 : ultimate edition',platform:'PS5',released:'2024',products:['ELJS-20058']};
  const next=importIgdb(game,result.edition,result.content,false,{row:ps5,term:''});
  assert.equal(next.content.game.released,'2024');
  assert.equal(next.edition.catalogNumber,'ELJS-20058');
  assert.equal(next.edition.editionLabel,ps5.title);
  const work=importIgdb(game,edition,content,false);
  assert.equal(importPackage(ps4,'',work.edition,work.content).edition.title,game.name);
});
test('Existing manual data is preserved and a newly selected game does not inherit old codes or cover',()=>{
  const manual=importIgdb(game,{...edition,title:'手动标题',creator:'开发商'},{...content,notes:'手记'},true,{row:ps4,term:''});
  assert.equal(manual.edition.title,'手动标题');
  assert.equal(manual.edition.creator,'开发商');
  assert.equal(manual.content.notes,'手记');
  const result=importIgdb(game,edition,content,false,{row:ps4,term:''});
  const next=importIgdb({...game,id:456,name:'B',cover:null,summary:null,involved_companies:[]},result.edition,result.content,false);
  for(const field of ['madbPackage','released','coverUrl','publisher','platform'])assert.equal(next.content.game[field],'');
  assert.equal(next.edition.catalogNumber,'');
  assert.equal(next.edition.creator,'');
  assert.equal(next.content.notes,'');
});
