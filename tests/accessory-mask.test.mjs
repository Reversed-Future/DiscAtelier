import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapping,withinLimit} from '../apps/desktop/src/collection/archive/maskGeometry.ts';
import {fullFrame} from '../apps/desktop/src/collection/archive/corners.ts';

test('repairs follow the same original photo through perspective, a new selection and back',()=>{
  const crop=mapping([{x:.2,y:.24},{x:.66,y:.18},{x:.81,y:.93},{x:.09,y:.72}]);
  const other=mapping([{x:.06,y:.14},{x:.8,y:.1},{x:.93,y:.96},{x:.03,y:.85}]);
  const raw=mapping(fullFrame());
  for(const p of [...fullFrame(),{x:.36,y:.9},{x:.83,y:.45}]){
    const source=crop.original(p);
    assert.deepEqual(raw.view(source),source);
    const back=crop.view(other.original(other.view(source)));
    assert.ok(Math.hypot(p.x-back.x,p.y-back.y)<1e-8);
  }
  assert.ok(crop.scale<other.scale && other.scale<raw.scale);
});

test('the mask history bound matches the archive write limit',()=>{
  const stroke={points:[{x:.4,y:.7}]};
  assert.ok(withinLimit(Array(2048).fill(stroke)));
  assert.ok(!withinLimit(Array(2049).fill(stroke)));
  const long={points:Array(100000).fill(stroke.points[0])};
  assert.ok(withinLimit([long]));
  assert.ok(!withinLimit([long,stroke]));
});
