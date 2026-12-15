import {
  computeAuto,
  enhanceDiscFace,
  type DiscAdjust,
} from './discFaceProcessing.ts';
import { trimPrintEdge } from './discPrintEdge.ts';

export interface Point {
  x: number;
  y: number;
}

export interface Ellipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
}

export interface SourceFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  gray: Float32Array;
}

type Matrix3 = [number, number, number, number, number, number, number, number, number];

// A 120 mm disc has a 58 mm print radius. Its printable inner edge is 12 mm:
// a 7.5 mm centre hole plus 4.5 mm of unprinted hub. The 8+8 points are on
// these two print boundaries, not on the 15 mm hole itself.
export const PRINT_OUTER_RATIO = 58 / 60;
export const PRINT_INNER_RATIO = 12 / 60;
export const INNER_OUTER_RATIO = 12 / 58;

function frameFrom(source: HTMLImageElement | HTMLCanvasElement): SourceFrame {
  const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(source, 0, 0);
  const data = context.getImageData(0, 0, width, height).data;
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
  }
  return { width, height, data, gray };
}

/** Nudge a click onto the strongest nearby edge. */
export function refinePoint(frame: SourceFrame, point: Point): Point {
  const radius = 6;
  let best = -1;
  let result = point;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const x = Math.round(point.x + dx);
      const y = Math.round(point.y + dy);
      if (x < 1 || y < 1 || x >= frame.width - 1 || y >= frame.height - 1) continue;
      const i = y * frame.width + x;
      const gx = -frame.gray[i - frame.width - 1] + frame.gray[i - frame.width + 1]
        - 2 * frame.gray[i - 1] + 2 * frame.gray[i + 1]
        - frame.gray[i + frame.width - 1] + frame.gray[i + frame.width + 1];
      const gy = -frame.gray[i - frame.width - 1] - 2 * frame.gray[i - frame.width] - frame.gray[i - frame.width + 1]
        + frame.gray[i + frame.width - 1] + 2 * frame.gray[i + frame.width] + frame.gray[i + frame.width + 1];
      const magnitude = gx * gx + gy * gy;
      if (magnitude > best) {
        best = magnitude;
        result = { x, y };
      }
    }
  }
  return result;
}

export function fitEllipse(points: Point[]): Ellipse | null {
  if (points.length < 5) return null;
  let usable = points.slice();
  let ellipse = ellipseFromPoints(usable);
  if (!ellipse) return null;
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const residuals = usable.map(point => ellipseResidual(point, ellipse!));
    // Preserve the point indices when discarding outliers.
    const sorted = [...residuals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const limit = Math.max(median * 2.2, 0.012);
    const kept = usable.filter((point, index) => residuals[index] <= limit);
    if (kept.length < 5 || kept.length === usable.length) break;
    const next = ellipseFromPoints(kept);
    if (!next) break;
    usable = kept;
    ellipse = next;
  }
  return ellipse;
}

function ellipseResidual(point: Point, ellipse: Ellipse) {
  const cos = Math.cos(-ellipse.angle);
  const sin = Math.sin(-ellipse.angle);
  const dx = point.x - ellipse.cx;
  const dy = point.y - ellipse.cy;
  const x = dx * cos - dy * sin;
  const y = dx * sin + dy * cos;
  return Math.abs(Math.hypot(x / ellipse.rx, y / ellipse.ry) - 1);
}

function ellipseFromPoints(points: Point[]): Ellipse | null {
  let mx = 0;
  let my = 0;
  for (const point of points) { mx += point.x; my += point.y; }
  mx /= points.length;
  my /= points.length;
  let scale = 0;
  for (const point of points) scale = Math.max(scale, Math.hypot(point.x - mx, point.y - my));
  scale = Math.max(1, scale);
  const ata = Array.from({ length: 5 }, () => new Float64Array(5));
  const atb = new Float64Array(5);
  for (const point of points) {
    const x = (point.x - mx) / scale;
    const y = (point.y - my) / scale;
    const row = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < 5; i += 1) {
      atb[i] += row[i];
      for (let j = 0; j < 5; j += 1) ata[i][j] += row[i] * row[j];
    }
  }
  const coef = solve(ata, atb);
  if (!coef) return null;
  const [A, B, C, D, E] = coef;
  const hb = B / 2;
  const det = A * C - hb * hb;
  if (Math.abs(det) < 1e-10) return null;
  const ccx = -0.5 * (C * D - hb * E) / det;
  const ccy = -0.5 * (-hb * D + A * E) / det;
  const k = 1 + (A * ccx * ccx + 2 * hb * ccx * ccy + C * ccy * ccy);
  const trace = A + C;
  const diff = (A - C) / 2;
  const root = Math.sqrt(Math.max(0, diff * diff + hb * hb));
  const l1 = trace / 2 + root;
  const l2 = trace / 2 - root;
  if (!(k > 0) || !(l1 > 1e-9) || !(l2 > 1e-9)) return null;
  const major = Math.sqrt(k / l2);
  const minor = Math.sqrt(k / l1);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || minor <= 0) return null;
  return {
    cx: mx + ccx * scale,
    cy: my + ccy * scale,
    rx: major * scale,
    ry: minor * scale,
    angle: 0.5 * Math.atan2(-B, C - A),
  };
}

function solve(matrix: Float64Array[], vector: Float64Array) {
  const n = vector.length;
  const a = matrix.map((row, index) => {
    const out = new Float64Array(n + 1);
    for (let j = 0; j < n; j += 1) out[j] = row[j];
    out[n] = vector[index];
    return out;
  });
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    if (pivot !== col) { const temp = a[col]; a[col] = a[pivot]; a[pivot] = temp; }
    const divisor = a[col][col];
    for (let j = col; j <= n; j += 1) a[col][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (!factor) continue;
      for (let j = col; j <= n; j += 1) a[row][j] -= factor * a[col][j];
    }
  }
  return a.map(row => row[n]);
}

function multiply(left: Matrix3, right: Matrix3): Matrix3 {
  const result = new Array(9).fill(0) as Matrix3;
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      result[row * 3 + col] = left[row * 3] * right[col]
        + left[row * 3 + 1] * right[3 + col]
        + left[row * 3 + 2] * right[6 + col];
    }
  }
  return result;
}

function apply(matrix: Matrix3, point: Point): Point | null {
  const denominator = matrix[6] * point.x + matrix[7] * point.y + matrix[8];
  if (Math.abs(denominator) < 1e-8) return null;
  return {
    x: (matrix[0] * point.x + matrix[1] * point.y + matrix[2]) / denominator,
    y: (matrix[3] * point.x + matrix[4] * point.y + matrix[5]) / denominator,
  };
}

function invert(matrix: Matrix3): Matrix3 | null {
  const [a, b, c, d, e, f, g, h, i] = matrix;
  const A = e * i - f * h;
  const B = c * h - b * i;
  const C = b * f - c * e;
  const D = f * g - d * i;
  const E = a * i - c * g;
  const F = c * d - a * f;
  const G = d * h - e * g;
  const H = b * g - a * h;
  const I = a * e - b * d;
  const det = a * A + b * D + c * G;
  if (Math.abs(det) < 1e-10) return null;
  return [A / det, B / det, C / det, D / det, E / det, F / det, G / det, H / det, I / det];
}

function homographyFromVector(values: number[]): Matrix3 {
  return [values[0], values[1], values[2], values[3], values[4], values[5], values[6], values[7], 1];
}

function homographyResiduals(values: number[], outer: Point[], inner: Point[]) {
  const matrix = homographyFromVector(values);
  const residuals: number[] = [];
  for (const point of outer) {
    const mapped = apply(matrix, point);
    residuals.push(mapped ? Math.hypot(mapped.x, mapped.y) - 1 : 8);
  }
  for (const point of inner) {
    const mapped = apply(matrix, point);
    residuals.push(mapped ? Math.hypot(mapped.x, mapped.y) - INNER_OUTER_RATIO : 8);
  }
  return residuals;
}

function residualCost(residuals: number[]) {
  let cost = 0;
  for (const value of residuals) cost += value * value;
  return cost;
}

function solveLinear(matrix: number[][], vector: number[]) {
  const n = vector.length;
  const a = matrix.map((row, index) => [...row, vector[index]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    if (pivot !== col) { const temp = a[col]; a[col] = a[pivot]; a[pivot] = temp; }
    const divisor = a[col][col];
    for (let j = col; j <= n; j += 1) a[col][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (!factor) continue;
      for (let j = col; j <= n; j += 1) a[row][j] -= factor * a[col][j];
    }
  }
  return a.map(row => row[n]);
}

// Both rings must share one coordinate system: perspective shifts their apparent
// centres differently. Keep that displacement, but remove the pixel-scale offset
// and magnitude before computing finite differences.
export function solveHomography(outer: Point[], inner: Point[]) {
  const ellipse = fitEllipse(outer);
  if (!ellipse || !fitEllipse(inner)) return null;
  const { cx, cy, rx, ry, angle } = ellipse;
  const scale = 1 / rx;
  const normalize: Matrix3 = [scale, 0, -cx * scale, 0, scale, -cy * scale, 0, 0, 1];
  const local = ({ x, y }: Point) => ({ x: (x - cx) * scale, y: (y - cy) * scale });
  // The normalized outer ellipse is centred at zero with semi-major axis 1.
  // Stretch its minor axis without rotating the artwork when the axes change.
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const stretch = rx / ry - 1;
  const initial: Matrix3 = [
    1 + stretch * sin * sin, -stretch * cos * sin, 0,
    -stretch * cos * sin, 1 + stretch * cos * cos, 0,
    0, 0, 1,
  ];
  const solved = optimizeHomography(outer.map(local), inner.map(local), initial);
  // A good geometric fit cannot recover detail compressed along the short axis.
  // Use the photographed shape, independent of image scale and camera roll.
  return { matrix: multiply(solved.matrix, normalize), residual: solved.residual, steepPerspective: ry / rx < 0.4 };
}

/**
 * Full 8-DOF homography, with the common centre fixed at the origin and the
 * outer radius fixed at 1. Only the inner/outer radius ratio remains, which is
 * exactly the real disc's printable annulus. This is much more stable for very
 * oblique photos than optimising only two projective terms after an affine.
 */
function optimizeHomography(outer: Point[], inner: Point[], initial: Matrix3) {
  let values = initial.slice(0, 8);
  let residuals = homographyResiduals(values, outer, inner);
  let cost = residualCost(residuals);
  let lambda = 1e-3;
  for (let iteration = 0; iteration < 80 && cost > 1e-10; iteration += 1) {
    const jacobian: number[][] = residuals.map(() => new Array(8).fill(0));
    for (let column = 0; column < 8; column += 1) {
      const step = Math.max(1e-5, Math.abs(values[column]) * 1e-4);
      const probe = values.slice();
      probe[column] += step;
      const moved = homographyResiduals(probe, outer, inner);
      for (let row = 0; row < residuals.length; row += 1) {
        jacobian[row][column] = (moved[row] - residuals[row]) / step;
      }
    }
    const normal = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const gradient = new Array(8).fill(0);
    for (let row = 0; row < residuals.length; row += 1) {
      for (let i = 0; i < 8; i += 1) {
        gradient[i] += jacobian[row][i] * residuals[row];
        for (let j = 0; j < 8; j += 1) normal[i][j] += jacobian[row][i] * jacobian[row][j];
      }
    }
    for (let i = 0; i < 8; i += 1) normal[i][i] += lambda * Math.max(1, normal[i][i]);
    const delta = solveLinear(normal, gradient.map(value => -value));
    if (!delta) break;
    let improved = false;
    let scale = 1;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const stepValues = values.map((value, index) => value + delta[index] * scale);
      const stepResiduals = homographyResiduals(stepValues, outer, inner);
      const stepCost = residualCost(stepResiduals);
      if (stepCost < cost) {
        values = stepValues;
        residuals = stepResiduals;
        cost = stepCost;
        lambda = Math.max(1e-9, lambda * 0.4);
        improved = true;
        break;
      }
      scale *= 0.5;
    }
    if (!improved) {
      lambda *= 6;
      if (lambda > 1e8) break;
    }
  }
  return { matrix: homographyFromVector(values), residual: cost / (outer.length + inner.length) };
}

function renderWarp(source: SourceFrame, matrix: Matrix3, size: number) {
  const inverse = invert(matrix);
  if (!inverse) return null;
  const output = document.createElement('canvas');
  output.width = size;
  output.height = size;
  const context = output.getContext('2d')!;
  const image = context.createImageData(size, size);
  const data = image.data;
  // The exported square is the full 120 mm disc, edge to edge. The player
  // masks the print annulus at 20%–96.67% of this radius.
  const discRadius = size / 2;
  const outerRadius = discRadius * PRINT_OUTER_RATIO;
  const innerRadius = discRadius * PRINT_INNER_RATIO;
  const center = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - center, y - center);
      const index = (y * size + x) * 4;
      if (distance > outerRadius || distance < innerRadius) continue;
      const mapped = apply(inverse, { x, y });
      if (!mapped) continue;
      const sx = mapped.x;
      const sy = mapped.y;
      if (sx < 0 || sy < 0 || sx >= source.width - 1 || sy >= source.height - 1) continue;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const sourceIndex = (y0 * source.width + x0) * 4;
      const a = source.data[sourceIndex + 3] / 255;
      const b = source.data[sourceIndex + 4 + 3] / 255;
      const c = source.data[sourceIndex + source.width * 4 + 3] / 255;
      const d = source.data[sourceIndex + source.width * 4 + 4 + 3] / 255;
      const alpha = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
      if (alpha < 0.02) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        data[index + channel] =
          source.data[sourceIndex + channel] * (1 - fx) * (1 - fy)
          + source.data[sourceIndex + 4 + channel] * fx * (1 - fy)
          + source.data[sourceIndex + source.width * 4 + channel] * (1 - fx) * fy
          + source.data[sourceIndex + source.width * 4 + 4 + channel] * fx * fy;
      }
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return output;
}

function rotateCanvas(source: HTMLCanvasElement, degrees: number) {
  if (Math.abs(degrees) < 0.01) return source;
  const output = document.createElement('canvas');
  output.width = source.width;
  output.height = source.height;
  const context = output.getContext('2d')!;
  context.translate(output.width / 2, output.height / 2);
  context.rotate(degrees * Math.PI / 180);
  context.drawImage(source, -output.width / 2, -output.height / 2);
  return output;
}

export function prepareDiscPrint(
  source: HTMLImageElement,
  outerPoints: Point[],
  innerPoints: Point[],
  adjust: DiscAdjust,
  size = 900,
) {
  const frame = frameFrom(source);
  const solved = solveHomography(outerPoints, innerPoints);
  if (!solved) return null;
  const targetRadius = size / 2 * PRINT_OUTER_RATIO;
  const target: Matrix3 = [
    targetRadius, 0, size / 2,
    0, targetRadius, size / 2,
    0, 0, 1,
  ];
  const matrix = multiply(target, solved.matrix);
  const warped = renderWarp(frame, matrix, size);
  if (!warped) return null;
  const context = warped.getContext('2d', { willReadFrequently: true })!;
  const raw = context.getImageData(0, 0, size, size);
  const enhanced = enhanceDiscFace(raw, computeAuto(raw), adjust);
  return { enhanced, residual: solved.residual, steepPerspective: solved.steepPerspective, frame };
}

export function finishDiscPrint(enhanced: ImageData, rotation: number, edgeTrimMm: number) {
  const size = enhanced.width;
  const pixels = trimPrintEdge(enhanced.data, size, size / 2 * PRINT_OUTER_RATIO, edgeTrimMm);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const image = pixels === enhanced.data ? enhanced : new ImageData(pixels, size, size);
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return rotateCanvas(canvas, rotation);
}

export function correctWithConcentricCircles(
  source: HTMLImageElement,
  outerPoints: Point[],
  innerPoints: Point[],
  adjust: DiscAdjust,
  size = 900,
  rotation = 0,
  edgeTrimMm = 0,
) {
  const result = prepareDiscPrint(source, outerPoints, innerPoints, adjust, size);
  if (!result) return null;
  const { enhanced, ...details } = result;
  return { ...details, canvas: finishDiscPrint(enhanced, rotation, edgeTrimMm) };
}

export function concentricDataUrl(
  source: HTMLImageElement,
  outerPoints: Point[],
  innerPoints: Point[],
  adjust: DiscAdjust,
  size = 1200,
  rotation = 0,
  edgeTrimMm = 0,
) {
  const result = correctWithConcentricCircles(source, outerPoints, innerPoints, adjust, size, rotation, edgeTrimMm);
  if (!result) return null;
  return result.canvas.toDataURL('image/png');
}

export function sourceFrame(source: HTMLImageElement) {
  return frameFrom(source);
}
