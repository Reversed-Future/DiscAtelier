import test from 'node:test';
import assert from 'node:assert/strict';
import { roster, matchNames, writeRows, defaultRows, moveRow, withCast } from '../apps/desktop/src/game/characterOrder.ts';

const details = {cast:[{name:'A'},{name:'B',figure:'art'},{name:'A',voices:['voice']}]};
const game = {characters:'A\n\nB\nA\n手动\n',details};

test('legacy cast follows text including rows without artwork, preserving blank lines when moved',()=>{
  const rows = roster(game);
  assert.deepEqual(rows.map(r=>r.id),[0,1,2,1024]);
  const moved = writeRows(game,moveRow(rows,2,0));
  assert.equal(moved.characters,'A\n\nA\nB\n手动\n');
  const restored = roster(JSON.parse(JSON.stringify(moved)));
  assert.deepEqual(restored.map(r=>r.id),[2,0,1,1024]);
  assert.deepEqual(defaultRows(restored,details).map(r=>r.id),[0,1,2,1024]);
});

test('custom image and role follow exact occurrence, including through deletion and reset',()=>{
  const rows = roster(game);
  Object.assign(rows[2],{image:'local',role:'secondary'});
  const changed = matchNames('手动\n新增\nA\nA',details,moveRow(rows,2,0));
  const reset = defaultRows(changed,details);
  assert.deepEqual(reset.map(r=>r.name),['A','A','手动','新增']);
  assert.equal(reset[0].image,undefined);
  assert.equal(reset[1].image,'local');
  assert.equal(reset[1].role,'secondary');
  assert.equal(details.cast[2].role,undefined);
});

test('manual sort survives reopening and upgrading a legacy game with artwork',()=>{
  const base = {characters:'甲\n乙'};
  const rows = roster(base);
  rows[0].image='local';
  const saved = writeRows(base,moveRow(rows,0,1));
  assert.deepEqual(defaultRows(roster(saved)).map(r=>r.name),['甲','乙']);
  const updated = withCast(saved,{cast:[{name:'甲'}]});
  assert.deepEqual(roster(updated).map(r=>[r.name,r.id,r.image]),[['乙',rows[1].id,undefined],['甲',0,'local']]);
});

import { editRoster } from '../apps/desktop/src/game/characterText.ts';
import { importGame } from '../apps/desktop/src/game/catalog.ts';

test('deleting either namesake keeps the selected survivor, including its manual overrides',()=>{
  const dup={characters:'甲\n甲',characterCards:[{id:0,role:'main'},{id:1,role:'secondary'}]};
  assert.equal(editRoster(dup,'甲',0,[]).rows[0].role,'secondary');
  assert.equal(editRoster(dup,'甲',1,[]).rows[0].role,'main');
  const old = {...dup,characters:'甲\n甲\n乙',characterCards:[...dup.characterCards,{id:2}]};
  assert.deepEqual(editRoster(old,'甲\n乙',0,[]).rows.map(r=>r.id),[1,2]);
  assert.deepEqual(editRoster(old,'甲\n乙',2,[]).rows.map(r=>r.id),[0,2]);
});

test('line edits keep identity through rename and positional reorder',()=>{
  const old={characters:'一\n二\n三',characterCards:[{id:1},{id:2,image:'local',translated:'Two',role:'main'},{id:3}]};
  const edited=editRoster(old,'一\n改\n三',3,[]);
  assert.deepEqual(edited.rows[1],{name:'改',...old.characterCards[1]});
  assert.deepEqual(editRoster(old,'一\n改\n三',5,[]).rows,edited.rows);
  assert.deepEqual(editRoster(old,'三\n二\n一',5,[]).rows.map(r=>r.id),[3,2,1]);
});

test('same work refresh keeps renamed, deleted and custom characters and refreshes imported fields',()=>{
  const entry=name=>({display_name:name,spoiler:'none',voices:[{display_name:'配音'}]});
  const work={display_name:'作品',id:'1',characters:[entry('B'),entry('A'),entry('C')]};
  const old={characters:'改名\n手工',nextmoeWork:'1',details:{cast:[{name:'A'},{name:'B'}]},
    characterCards:[{id:0,image:'local',role:'main',translated:'译',voices:['自定']},{id:1024}]};
  const next=importGame(work,null,{}, {game:old}).content.game;
  assert.equal(next.characters,'改名\n手工\nC');
  assert.deepEqual(next.characterCards[0],old.characterCards[0]);
  assert.deepEqual(next.details.cast[0].voices,['配音']);
  assert.equal(importGame({...work,id:'2'},null,{}, {game:old}).content.game.characters,'B\nA\nC');
});

test('same edition refresh keeps hand-entered release and staff fields while adding new data',()=>{
  const work={display_name:'source',id:'1',characters:[],intros:[{lang:'ja',value:'remote'},{lang:'en',value:'extra'}]};
  const content={notes:'manual',game:{nextmoeWork:'1',vndbRelease:'r7',platform:'PC',staff:'staff',characters:'',
    details:{cast:[],intros:[{lang:'ja',text:'manual'}]}}};
  const next=importGame(work,null,{title:'title'},content);
  assert.equal(next.edition.title,'title');
  assert.equal(next.content.game.vndbRelease,'r7');
  assert.equal(next.content.game.staff,'staff');
  assert.equal(next.content.game.platform,'PC');
  assert.deepEqual(next.content.game.details.intros.map(i=>i.text),['manual','extra']);
});
