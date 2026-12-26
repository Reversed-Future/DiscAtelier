import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectMode } from '../apps/desktop/src/metadata/releaseQuery.ts';

test('automatic music queries keep short artist names out of catalog number searches',()=>{
  for(const mb of [false,true]) {
    for(const query of ['U2','AKB48','Maroon5','MyGO!!!!! 4th LIVE']) {
      assert.equal(detectMode(query,mb),'keyword');
    }
    for(const query of ['BRMM-10726','BRMM10726','CD-1']) {
      assert.equal(detectMode(query,mb),'catalog');
    }
    assert.equal(detectMode(' 1234567890123 ',mb),'barcode');
  }
  assert.equal(detectMode('12345',false),'release');
  assert.equal(detectMode('12345',true),'keyword');
  const id='12345678-1234-1234-1234-123456789012';
  assert.equal(detectMode(id,true),'release');
  assert.equal(detectMode('https://musicbrainz.org/release/'+id,true),'release');
});
