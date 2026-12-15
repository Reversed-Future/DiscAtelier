import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_EDGE_TRIM_MM, trimPrintEdge } from '../apps/desktop/src/forms/discPrintEdge.ts';

for (const size of [760, 1200]) {
  test(`disc rim trim removes stray colours without changing the mask or interior at ${size}px`, () => {
    const pixels = new Uint8ClampedArray(size * size * 4);
    const outer = size * 58 / 120;
    const mm = size / 120;
    for (let i = 0; i < size * size; i++) {
      const r = Math.hypot(i % size - size / 2, Math.floor(i / size) - size / 2);
      if (r > outer || r < 12 * mm) continue;
      const index = i * 4;
      pixels[index] = r < outer - 2 * mm ? i % 241 : 81;
      pixels[index + 1] = r > outer - 0.3 * mm ? 255 : 90;
      pixels[index + 2] = 115;
      pixels[index + 3] = 255;
    }
    const original = pixels.slice();
    assert.equal(trimPrintEdge(pixels, size, outer, 0), pixels);
    const trimmed = trimPrintEdge(pixels, size, outer, 0.6);
    assert.deepEqual(pixels, original);
    for (let i = 0; i < pixels.length; i += 4) {
      assert.equal(trimmed[i + 3], pixels[i + 3]);
      assert.equal(trimmed[i], pixels[i]);
      assert.equal(trimmed[i + 1], pixels[i + 3] ? 90 : 0);
      assert.equal(trimmed[i + 2], pixels[i + 2]);
    }
    assert.deepEqual(trimPrintEdge(pixels, size, outer, 10), trimPrintEdge(pixels, size, outer, MAX_EDGE_TRIM_MM));
  });
}
