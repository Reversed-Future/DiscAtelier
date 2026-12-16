import assert from 'node:assert/strict';
import test from 'node:test';
import { nudgePoint, refinePoint } from '../apps/desktop/src/forms/discPointPicking.ts';
import { snapRadius } from '../apps/desktop/src/forms/discPointLoupe.ts';
import { sampleHex } from '../apps/desktop/src/forms/discPointColor.ts';

test('disc colour is sampled at the fractional target, including last row and column', () => {
  const patch = { width: 2, height: 2, data: Uint8ClampedArray.from([
    0, 0, 0, 255, 255, 0, 0, 255,
    0, 255, 0, 255, 255, 255, 255, 255,
  ]) };
  assert.equal(sampleHex(patch, 0, 0), '#000000');
  assert.equal(sampleHex(patch, 0.5, 0.5), '#808040');
  assert.equal(sampleHex(patch, 1, 0.25), '#FF4040');
  assert.equal(sampleHex(patch, 0.5, 1), '#80FF80');
  assert.equal(sampleHex(patch, 1, 1), '#FFFFFF');
});

function photo(sample) {
  const gray = Float32Array.from({ length: 64 * 64 }, (_, i) => sample(i % 64, Math.floor(i / 64)));
  return { width: 64, height: 64, gray };
}

test('disc snap finds the half-pixel edge and keeps the continuous tangent coordinate', () => {
  const vertical = photo(x => x < 32 ? 0 : 255);
  const horizontal = photo((_, y) => y < 32 ? 255 : 0);
  for (const x of [30.1, 31.25, 31.5, 31.75, 32.5]) {
    assert.deepEqual(refinePoint(vertical, { x, y: 32.37 }), { x: 31.5, y: 32.37 });
    assert.deepEqual(refinePoint(horizontal, { x: 32.37, y: x }), { x: 32.37, y: 31.5 });
  }
});

test('disc snap estimates a subpixel peak on soft oblique edges', () => {
  for (const angle of [0, 15, 30, 45, 90]) {
    const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
    for (const offset of [0, 0.1, 0.25, 0.5, 0.7, 0.9]) {
      const distance = (x, y) => (x - 31) * c + (y - 32) * s - offset;
      const frame = photo((x, y) => 255 / (1 + Math.exp(distance(x, y) * 1.6)));
      const point = refinePoint(frame, { x: 31 + 1.75 * c, y: 32 + 1.75 * s });
      assert.ok(Math.abs(distance(point.x, point.y)) < 0.1);
    }
  }
});

test('weak gradients and edges outside the magnifier preserve the exact click', () => {
  const click = { x: 29.22, y: 35.55 };
  assert.deepEqual(refinePoint(photo(() => 20), click), click);
  assert.deepEqual(refinePoint(photo((x, y) => 20 + (x + y) % 2), click), click);
  assert.equal(snapRadius(0.3, 136), 6);
  const radius = snapRadius(12, 136);
  assert.ok(radius < 2);
  assert.deepEqual(refinePoint(photo(x => x < 32 ? 0 : 255), click, radius), click);
});

test('disc nudges are 0.1 source pixel along screen axes and stop at image bounds', () => {
  const size = { width: 20, height: 10 };
  assert.deepEqual(nudgePoint({ x: 10, y: 8 }, 'ArrowRight', 90, size), { x: 10, y: 7.9 });
  assert.deepEqual(nudgePoint({ x: 0, y: 9 }, 'ArrowDown', 0, size), { x: 0, y: 9 });
  assert.deepEqual(nudgePoint({ x: 0, y: 9 }, 'ArrowLeft', 0, size), { x: 0, y: 9 });
  const moved = nudgePoint({ x: 5, y: 6 }, 'ArrowUp', -43, size);
  assert.ok(Math.abs(Math.hypot(moved.x - 5, moved.y - 6) - 0.1) < 1e-12);
  assert.equal(nudgePoint(moved, 'Enter', 0, size), null);
});
