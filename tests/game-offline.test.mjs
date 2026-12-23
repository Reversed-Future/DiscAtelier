import test from 'node:test';
import assert from 'node:assert/strict';
import { importPackage, searchTerm } from '../apps/desktop/src/game/offline.ts';
import { emptyGame } from '../apps/desktop/src/game/catalog.ts';

const item = {id:'M720626',title:'Destiny',version:'',platform:'PS4',released:'2014-09-11',
  language:'日语',publisher:'ソニー・コンピュータエンタテインメント',rating:'CERO C (15才以上対象)',
  barcodes:['4948872342018'],products:['PCJS44001'],carrier:'bd',label:'Blu-Ray Disc',quantity:1};
const draft = {title:'',creator:'',editionLabel:'',barcode:'',catalogNumber:'',media:[{carrierId:'dvd',label:''}],tags:['RPG']};
const content = {game:emptyGame(),notes:'手记',tracks:[]};

test('MADB preserves printed product codes, metadata and separate publisher',()=>{
  assert.equal(searchTerm('ＳＬＰＳ- 25030'),'slps25030');
  const result=importPackage(item,searchTerm('Destiny'),draft,content);
  assert.equal(result.edition.title,item.title);
  assert.equal(result.edition.creator,'');
  assert.deepEqual(result.edition.tags,['RPG']);
  assert.deepEqual(result.edition.media,[{carrierId:'bd',label:'Blu-Ray Disc'}]);
  assert.equal(result.content.notes,'手记');
  assert.equal(result.content.game.madbPackage,item.id);
  assert.equal(result.content.game.publisher,item.publisher);
  assert.equal(result.edition.barcode,'4948872342018');
  assert.equal(result.edition.catalogNumber,'PCJS44001');
});

test('Reimport keeps user edits and supplements linked works without losing characters',()=>{
  for(const prior of [{nextmoeWork:'13',vndbWork:'v5'},{madbPackage:item.id}]) {
    const current={...content.game,...prior,characters:'自定义名字',rating:'自定义'};
    const result=importPackage(item,'',{...draft,title:'自己的标题'},{...content,game:current});
    assert.equal(result.edition.title,'自己的标题');
    assert.equal(result.edition.media,draft.media);
    assert.equal(result.content.game.rating,'自定义');
    assert.equal(result.content.game.characters,current.characters);
    assert.equal(result.content.game.nextmoeWork,current.nextmoeWork);
    assert.equal(result.content.game.platform,'PS4');
  }
});

test('Multiple product codes require an explicit match. Media count follows the package.',()=>{
  const bundle={...item,products:['KTGS-40401','PLJM-16080'],quantity:2};
  const ambiguous=importPackage(bundle,'',draft,content);
  assert.equal(ambiguous.edition.catalogNumber,'');
  assert.match(ambiguous.warning,/品番/);
  assert.equal(ambiguous.edition.media.length,2);
  assert.equal(importPackage(bundle,searchTerm('PLJM-16080'),draft,content).edition.catalogNumber,'PLJM-16080');
});
test('Editing an existing manual copy does not replace its printed faces or filled fields',()=>{
  const existing={...draft,title:'自定义',barcode:'000123',media:[{carrierId:'bd',label:'本篇'},{carrierId:'cd',label:'特典'}]};
  const result=importPackage(item,'',existing,content,true);
  assert.equal(result.edition.title,existing.title);
  assert.equal(result.edition.barcode,existing.barcode);
  assert.equal(result.edition.media,existing.media);
  assert.equal(result.edition.catalogNumber,item.products[0]);
});
