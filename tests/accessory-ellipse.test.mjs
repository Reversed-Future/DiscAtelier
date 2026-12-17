import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dragOval,hitOval,moveOval,ovalStroke} from '../apps/desktop/src/collection/archive/ellipse.ts';
import {mapping} from '../apps/desktop/src/collection/archive/maskGeometry.ts';

const photo={width:800,height:460};
const initial={start:{x:200,y:150},grip:'draw',previous:null};
test('aspect lock uses physical image pixels, including reverse drags and centered circles',()=>{
  assert.deepEqual(dragOval(initial,{x:280,y:190},photo,false,false),{x:240,y:170,rx:40,ry:20});
  assert.deepEqual(dragOval(initial,{x:280,y:190},photo,true,false),{x:240,y:190,rx:40,ry:40});
  assert.deepEqual(dragOval(initial,{x:160,y:80},photo,true,true),{x:200,y:150,rx:70,ry:70});
  assert.deepEqual(dragOval(initial,{x:100,y:190},photo,false,true),{x:200,y:150,rx:100,ry:40});
  assert.deepEqual(dragOval(initial,{x:770,y:300},photo,true,true),{x:200,y:150,rx:150,ry:150});
  assert.equal(dragOval(initial,initial.start,photo,false,false),null);
});
test('ellipse hit regions distinguish handles, translation and new selections at different zoom levels',()=>{
  const oval={x:250,y:100,rx:80,ry:60};
  const start={x:170,y:100};
  const grip=hitOval(oval,start,.4);
  assert.deepEqual(grip,{x:-1,y:0});
  assert.equal(hitOval(oval,{x:250,y:100},.4),'move');
  assert.equal(hitOval(oval,{x:10,y:30},2),'draw');
  const drag={start,grip,previous:oval};
  assert.deepEqual(dragOval(drag,{x:150,y:100},photo,true,false),{...oval,rx:100,ry:100});
  assert.deepEqual(dragOval(drag,{x:185,y:100},photo,false,false),{...oval,rx:65});
  assert.deepEqual(moveOval(oval,-300,500,photo),{...oval,x:80,y:400});
});
test('ellipse edges stay aligned after saving projected photo coordinates',()=>{
  const map=mapping([{x:.2,y:.1},{x:.74,y:.23},{x:.9,y:.9},{x:.11,y:.68}]);
  const oval={x:400,y:230,rx:328,ry:120};
  for(const action of ['erase','outside','restore']){
    const step=ovalStroke(oval,action,photo,map.original,60,20);
    assert.equal(step.outside,action==='outside');
    assert.equal(step.restore,action==='restore');
    assert.equal(step.opacity,60);
    assert.equal(step.feather,20);
    for(const p of step.points){
      const {x,y}=map.view(p);
      assert.ok(Math.abs(Math.hypot((x*800-400)/328,(y*460-230)/120)-1)<1e-9);
    }
  }
});
