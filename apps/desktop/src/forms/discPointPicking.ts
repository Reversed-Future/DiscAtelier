import type { Point, SourceFrame } from './discConcentric.ts';

type Edges = Omit<SourceFrame, 'data'>;

// Pixel centres use integer coordinates, matching the samples used by renderWarp.
function sobel({ gray, width }: Edges, x: number, y: number) {
  const i = y * width + x;
  const a = gray[i + width + 1] - gray[i - width - 1];
  const b = gray[i - width + 1] - gray[i + width - 1];
  const gx = a + b + 2 * (gray[i + 1] - gray[i - 1]);
  const gy = a - b + 2 * (gray[i + width] - gray[i - width]);
  return { gx, gy, strength: Math.hypot(gx, gy) };
}

// Interpolate between the two neighbouring gradients on each side of the
// peak, following the normal to the edge (not necessarily a pixel axis).
function flank(frame: Edges, x: number, y: number, dx: number, dy: number) {
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const a = sobel(frame, x + (horizontal ? dx : 0), y + (horizontal ? 0 : dy));
  const b = sobel(frame, x + Math.sign(dx), y + Math.sign(dy));
  return a.strength + (b.strength - a.strength) * Math.abs(horizontal ? dy : dx);
}

export function refinePoint(frame: Edges, point: Point, radius = 6): Point {
  const reach = Math.ceil(radius);
  let best = 0;
  let result = point;
  const left = Math.max(2, Math.floor(point.x) - reach);
  const top = Math.max(2, Math.floor(point.y) - reach);
  const right = Math.min(frame.width - 3, Math.ceil(point.x) + reach);
  const bottom = Math.min(frame.height - 3, Math.ceil(point.y) + reach);
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const { gx, gy, strength } = sobel(frame, x, y);
      if (strength < 24) continue; // Do not attract clicks to flat areas or faint noise.
      const nx = gx / strength, ny = gy / strength;
      const tangent = (point.y - y) * nx - (point.x - x) * ny;
      if (Math.abs(tangent) > 1) continue;
      const axis = Math.max(Math.abs(gx), Math.abs(gy));
      const before = flank(frame, x, y, -gx / axis, -gy / axis);
      const after = flank(frame, x, y, gx / axis, gy / axis);
      const curvature = 2 * strength - before - after;
      if (strength < before || strength < after || curvature <= 0) continue;
      // Quadratic maximum along the normal. Preserve the pointer's fractional
      // position along the edge instead of rounding both coordinates.
      const peak = 0.5 * (after - before) / curvature * (strength / axis);
      const distance = (x - point.x) * nx + (y - point.y) * ny + peak;
      if (Math.abs(distance) > radius) continue;
      const score = strength / (1 + 0.15 * distance * distance + 0.25 * tangent * tangent);
      if (score > best) {
        best = score;
        result = { x: point.x + distance * nx, y: point.y + distance * ny };
      }
    }
  }
  return result;
}

export function nudgePoint(point: Point, key: string, rotation: number, size: Pick<SourceFrame, 'width' | 'height'>) {
  const dx = key === 'ArrowRight' ? 0.1 : key === 'ArrowLeft' ? -0.1 : 0;
  const dy = key === 'ArrowDown' ? 0.1 : key === 'ArrowUp' ? -0.1 : 0;
  if (!dx && !dy) return null;
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return {
    x: Math.max(0, Math.min(size.width - 1, point.x + dx * cos + dy * sin)),
    y: Math.max(0, Math.min(size.height - 1, point.y - dx * sin + dy * cos)),
  };
}
