import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectCorners,projection,fullFrame,validQuad,estimatedAspect} from '../apps/desktop/src/collection/archive/corners.ts';
import {presentPhoto} from '../apps/desktop/src/collection/archive/records.ts';

function scene(inside){
  const data=new Uint8ClampedArray(200*200*4);
  for(let y=0;y<200;y++)for(let x=0;x<200;x++){
    const v=inside(x,y)?38:220;
    data.set([v,v,v,255],4*(y*200+x));
  }
  return {width:200,height:200,data};
}

test('angled card detection ignores isolated specks, rejects blank and non-rectangular subjects',()=>{
  const q=detectCorners(scene((x,y)=>x===5&&y===10 || y>=30&&y<=170&&x>=20+y*.2&&x<=160-y*.1));
  assert.ok(q && validQuad(q));
  const expected=[[26,30],[157,30],[143,170],[54,170]];
  q.forEach(({x,y},i)=>assert.ok(Math.hypot(x*200-expected[i][0],y*200-expected[i][1])<2));
  assert.equal(detectCorners(scene(()=>false)),null);
  assert.equal(detectCorners(scene((x,y)=>(x-100)**2+(y-100)**2<70**2)),null);
  assert.equal(detectCorners(scene((x,y)=>Math.min(Math.abs(x-100),Math.abs(y-100))<16 &&
    Math.max(Math.abs(x-100),Math.abs(y-100))<80)),null);
});

test('perspective mapping reaches all marked corners and rejects crossing or collapsed edges',()=>{
  const quad=[{x:.1,y:.12},{x:.7,y:.21},{x:.9,y:.88},{x:.2,y:.69}];
  const [a,b,c,d,e,f,g,h]=projection(quad);
  fullFrame().forEach(({x,y},i)=>{
    const w=g*x+h*y+1;
    assert.ok(Math.abs((a*x+b*y+c)/w-quad[i].x)<1e-8);
    assert.ok(Math.abs((d*x+e*y+f)/w-quad[i].y)<1e-8);
  });
  assert.equal(validQuad([quad[1],quad[0],quad[2],quad[3]]),false);
  assert.equal(validQuad(quad.map(()=>quad[0])),false);
});

test('choosing and reverting a display keeps originals, in order after the selected one',()=>{
  const photos=[{assetId:'front'},{assetId:'back'},{assetId:'detail'}];
  const display={assetId:null,dataUrl:'preview'};
  const next=presentPhoto(photos,2,display);
  assert.deepEqual(next.photos,[photos[2],photos[0],photos[1]]);
  assert.equal(next.display,display);
  assert.equal(presentPhoto(next.photos,0).display,undefined);
  assert.equal(photos[0].assetId,'front');
});

test('rectangle aspect survives combined yaw and pitch and keeps front-facing photos unchanged',()=>{
  assert.equal(estimatedAspect(fullFrame(),900,600),1.5);
  const w=1280,h=900,f=1440;
  for(const [yaw,pitch] of [[.3,.52],[-.4,.35],[.25,-.65]]){
    const points=fullFrame().map(({x,y})=>{
      const a=(x-.5)*63,b=(y-.5)*88;
      const u=a*Math.cos(yaw)+b*Math.sin(yaw)*Math.sin(pitch);
      const v=b*Math.cos(pitch);
      const depth=230-a*Math.sin(yaw)+b*Math.cos(yaw)*Math.sin(pitch);
      return {x:.5+f*u/depth/w,y:.5+f*v/depth/h};
    });
    assert.ok(Math.abs(estimatedAspect(points,w,h)-63/88)<1e-8);
  }
});

test('near-parallel card sides keep a finite estimate and account for the shorter far edge',()=>{
  const p=[[450,461],[725,468],[734,812],[415,806]].map(([x,y])=>({x:(x-307)/558,y:(y-375)/558}));
  const ratio=estimatedAspect(p,558,558);
  assert.ok(ratio>.7 && ratio<.85);
});
