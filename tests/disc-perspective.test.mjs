import assert from 'node:assert/strict';
import test from 'node:test';
import { fitEllipse, solveHomography } from '../apps/desktop/src/forms/discConcentric.ts';

const radians = Math.PI / 180;
const polar = (r, angle) => ({ x: r * Math.cos(angle), y: r * Math.sin(angle) });

// Pinhole camera facing the centre of the disc. Dimensions are in mm.
function camera(tilt, roll, scale, cx, cy) {
  const a = tilt * radians, b = roll * radians;
  return ({ x, y }) => {
    const k = scale / (1 - y * Math.sin(a) / 170);
    const v = y * Math.cos(a);
    return {
      x: cx + k * (x * Math.cos(b) - v * Math.sin(b)),
      y: cy + k * (x * Math.sin(b) + v * Math.cos(b)),
    };
  };
}

function corrected([a, b, c, d, e, f, g, h, i], { x, y }) {
  const k = 580 / (g * x + h * y + i); // 58 mm on a 1200 px canvas
  return { x: (a * x + b * y + c) * k, y: (d * x + e * y + f) * k };
}

for (const [tilt, roll] of [[0, 0], [60, 0], [75, 0], [80, 0], [75, 25], [80, 45], [70, -32]]) {
  test(`disc perspective preserves interior detail at ${tilt}° tilt and ${roll}° roll`, () => {
    for (const position of [[13, 900, 900], [6, 1200, 470], [24, 2290, 2200]]) {
      const project = camera(tilt, roll, ...position);
      const ring = radius => Array.from({ length: 8 }, (_, n) => project(polar(radius, n * Math.PI / 4)));
      const solved = solveHomography(ring(58), ring(12));
      assert.ok(solved);
      // Even a perfectly fitted ellipse can come from an extremely oblique photo.
      assert.equal(solved.steepPerspective, tilt >= 70);
      // The circles alone do not fix orientation. Align one direction, never
      // translate, resize or reflect the output to improve the measured error.
      const point = p => corrected(solved.matrix, project(p));
      const axis = point({ x: 40, y: 0 });
      const angle = Math.atan2(axis.y, axis.x);
      assert.ok(Math.abs(angle - roll * radians) < radians, 'preserve camera orientation');
      const center = point({ x: 0, y: 0 });
      assert.ok(Math.hypot(center.x, center.y) < 0.1, 'centre hole must stay centred');
      for (let i = 0; i < 12; i++) {
        const radius = i === 0 ? 47 : i % 2 ? 26 : 38;
        const phase = i * Math.PI / 6 + 0.21;
        const actual = point(polar(radius, phase));
        const expected = polar(radius * 10, phase + angle);
        const error = Math.hypot(actual.x - expected.x, actual.y - expected.y);
        assert.ok(error < 0.1, `marker ${i} at ${position}: ${error} px`);
      }
    }
  });
}

test('ellipse guide follows a tilted major axis and the fit ignores point ordering', () => {
  const points = Array.from({ length: 8 }, (_, n) => camera(65, 31, 13, 900, 900)(polar(58, n * Math.PI / 4)));
  const guide = fitEllipse(points);
  assert.ok(Math.abs(guide.angle / radians - 31) < 1e-6);
  points[0].x += 50;
  const forward = fitEllipse(points), reverse = fitEllipse([...points].reverse());
  for (const field of ['cx', 'cy', 'rx', 'ry', 'angle']) {
    assert.ok(Math.abs(forward[field] - reverse[field]) < 1e-6, field);
  }
});

test('incomplete or degenerate disc boundaries cannot produce a correction', () => {
  const circle = Array.from({ length: 8 }, (_, n) => polar(58, n * Math.PI / 4));
  assert.equal(solveHomography([], circle), null);
  assert.equal(solveHomography(circle, circle.slice(0, 4)), null);
  assert.equal(solveHomography(circle, circle.map(({ x }) => ({ x, y: 2 }))), null);
});
