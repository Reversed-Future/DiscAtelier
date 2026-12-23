import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyGame } from '../apps/desktop/src/game/catalog.ts';
import { gameDetailTabs, hasReferences } from '../apps/desktop/src/game/detailTabs.ts';

const details={cast:[],intros:[],covers:[],ratings:[],links:[],kunId:'',restricted:[]};
const tabs=(fields={})=>gameDetailTabs({...emptyGame(),...fields},false).map(tab=>tab.id);

test('A plain package and a single work cover do not create empty detail tabs',()=>{
  assert.deepEqual(gameDetailTabs(undefined,true).map(tab=>tab.id),['metadata','archive','purchase']);
  assert.deepEqual(tabs({igdbGame:'123',madbPackage:'M1077654',coverUrl:'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co2mjs.jpg'}),['metadata','purchase']);
  assert.deepEqual(tabs({characters:'  ',staff:'配乐 · ',screenshots:[''],details}),['metadata','purchase']);
});

test('Each detail tab follows the displayable data independently of its source',()=>{
  assert.deepEqual(tabs({characters:'主角'}),['metadata','characters','purchase']);
  assert.deepEqual(tabs({staff:'配乐 · 音乐人'}),['metadata','staff','purchase']);
  assert.deepEqual(tabs({screenshots:['screenshot']}),['metadata','gallery','purchase']);
  assert.deepEqual(tabs({details:{...details,covers:['cover']}}),['metadata','gallery','purchase']);
  for(const value of [{kunId:'51'},{ratings:[{site:'vndb',score:0,votes:null}]},{links:[{site:'web',url:'https://example.org/'}]}]){
    assert.deepEqual(tabs({details:{...details,...value}}),['metadata','sites','purchase']);
  }
  assert.equal(hasReferences({...details,kunId:'51'}),false);
  assert.deepEqual(tabs({details:{...details,links:[{site:'web',url:'invalid'}]}}),['metadata','purchase']);
});

test('Rich game records keep the existing order and manual removal wins over imported cast',()=>{
  const record={characters:'主角',staff:'作画',screenshots:['image'],details:{...details,kunId:'51',cast:[{name:'主角'}]}};
  assert.deepEqual(tabs(record),['metadata','characters','staff','gallery','sites','purchase']);
  assert.deepEqual(tabs({...record,characters:''}),['metadata','staff','gallery','sites','purchase']);
});
