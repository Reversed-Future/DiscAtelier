import type { DiscSource } from './discFaceProcessing';
import { detectDiscEllipse as legacyDetect } from './discFaceProcessing.js';

export interface DiscDetection {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  detected: boolean;
}

interface Fit {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
}

interface EdgeField {
  width: number;
  height: number;
  min: number;
  scale: number;
  magnitude: Float32Array;
  gradientX: Float32Array;
  gradientY: Float32Array;
  threshold: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function sourceSize(source: DiscSource) {
  return source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height };
}

function buildEdgeField(source: DiscSource): EdgeField {
  const { width, height } = sourceSize(source);
  const maxDim = 760;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const canvas = makeCanvas(sw, sh);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(source, 0, 0, sw, sh);
  const pixels = context.getImageData(0, 0, sw, sh).data;
  const gray = new Float32Array(sw * sh);
  for (let i = 0, p = 0; i < pixels.length; i += 4, p += 1) {
    gray[p] = pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
  }
  const blur = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= sh) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= sw) continue;
          sum += gray[yy * sw + xx];
          count += 1;
        }
      }
      blur[y * sw + x] = sum / count;
    }
  }
  const magnitude = new Float32Array(sw * sh);
  const gradientX = new Float32Array(sw * sh);
  const gradientY = new Float32Array(sw * sh);
  const samples: number[] = [];
  for (let y = 1; y < sh - 1; y += 1) {
    for (let x = 1; x < sw - 1; x += 1) {
      const index = y * sw + x;
      const gx =
        -blur[index - sw - 1] + blur[index - sw + 1]
        - 2 * blur[index - 1] + 2 * blur[index + 1]
        - blur[index + sw - 1] + blur[index + sw + 1];
      const gy =
        -blur[index - sw - 1] - 2 * blur[index - sw] - blur[index - sw + 1]
        + blur[index + sw - 1] + 2 * blur[index + sw] + blur[index + sw + 1];
      const value = Math.hypot(gx, gy);
      magnitude[index] = value;
      gradientX[index] = gx;
      gradientY[index] = gy;
      if ((x + y) % 4 === 0) samples.push(value);
    }
  }
  samples.sort((a, b) => a - b);
  const percentile = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.86))] || 0;
  return {
    width: sw,
    height: sh,
    min: Math.min(sw, sh),
    scale,
    magnitude,
    gradientX,
    gradientY,
    threshold: Math.max(9, percentile),
  };
}

function sampleMagnitude(field: EdgeField, x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 1 || y0 < 1 || x0 >= field.width - 2 || y0 >= field.height - 2) return 0;
  const fx = x - x0;
  const fy = y - y0;
  const index = y0 * field.width + x0;
  const data = field.magnitude;
  return data[index] * (1 - fx) * (1 - fy)
    + data[index + 1] * fx * (1 - fy)
    + data[index + field.width] * (1 - fx) * fy
    + data[index + field.width + 1] * fx * fy;
}

function fitAtCenter(field: EdgeField, centerX: number, centerY: number) {
  const points: { x: number; y: number }[] = [];
  const min = field.min;
  const rmin = min * 0.245;
  const rmax = min * 0.66;
  const prior = min * 0.43;
  const rays = 128;
  for (let i = 0; i < rays; i += 1) {
    const angle = i / rays * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let best = 0;
    let bestRadius = 0;
    for (let radius = rmin; radius <= rmax; radius += 1.6) {
      const x = centerX + dx * radius;
      const y = centerY + dy * radius;
      const response = sampleMagnitude(field, x, y) * (1 - 0.13 * Math.abs(radius - prior) / min);
      if (response > best) { best = response; bestRadius = radius; }
    }
    if (best >= field.threshold * 0.9 && bestRadius > 0) {
      points.push({ x: centerX + dx * bestRadius, y: centerY + dy * bestRadius });
    }
  }
  if (points.length < 28) return null;
  return fitEllipse(points, field.width, field.height);
}

function ellipsePoint(fit: Fit, angle: number) {
  const cos = Math.cos(fit.angle);
  const sin = Math.sin(fit.angle);
  const x = Math.cos(angle) * fit.rx;
  const y = Math.sin(angle) * fit.ry;
  return {
    x: fit.cx + x * cos - y * sin,
    y: fit.cy + x * sin + y * cos,
    nx: Math.cos(angle) / Math.max(1, fit.rx) * cos - Math.sin(angle) / Math.max(1, fit.ry) * sin,
    ny: Math.cos(angle) / Math.max(1, fit.rx) * sin + Math.sin(angle) / Math.max(1, fit.ry) * cos,
  };
}

function scoreEllipse(field: EdgeField, fit: Fit) {
  if (!validEllipse(fit, field.width, field.height)) return { score: 0, coverage: 0 };
  const angles = 240;
  let covered = 0;
  let total = 0;
  const search = field.min * 0.032;
  for (let i = 0; i < angles; i += 1) {
    const point = ellipsePoint(fit, i / angles * Math.PI * 2);
    const length = Math.hypot(point.nx, point.ny) || 1;
    const nx = point.nx / length;
    const ny = point.ny / length;
    let best = 0;
    for (let offset = -search; offset <= search; offset += 1.1) {
      const response = sampleMagnitude(field, point.x + nx * offset, point.y + ny * offset);
      if (response > best) best = response;
    }
    total += best;
    if (best >= field.threshold * 0.82) covered += 1;
  }
  const coverage = covered / angles;
  if (coverage < 0.45) return { score: 0, coverage };
  const mean = total / angles;
  const centerPenalty = clamp(1 - Math.hypot(fit.cx - field.width / 2, fit.cy - field.height / 2) / field.min * 3, 0.35, 1);
  const radius = (fit.rx + fit.ry) / 2;
  // A disc is usually the strong circular rim around 0.40–0.46 of the short
  // side. The Gaussian radius prior is deliberately strong: a jewel case
  // outline is a larger rounded rectangle, not the disc.
  const radiusPenalty = clamp(Math.exp(-(((radius / field.min - 0.40) / 0.06) ** 2)), 0.04, 1);
  const aspectPenalty = clamp(1 - Math.abs(fit.ry / fit.rx - 0.97) * 3, 0.35, 1);
  return { score: mean * coverage ** 2 * centerPenalty * radiusPenalty * aspectPenalty, coverage };
}

function collectEdgePoints(field: EdgeField, fit: Fit) {
  const points: { x: number; y: number }[] = [];
  const angles = 360;
  const search = field.min * 0.035;
  for (let i = 0; i < angles; i += 1) {
    const point = ellipsePoint(fit, i / angles * Math.PI * 2);
    const length = Math.hypot(point.nx, point.ny) || 1;
    const nx = point.nx / length;
    const ny = point.ny / length;
    let best = 0;
    let bestPoint: { x: number; y: number } | null = null;
    for (let offset = -search; offset <= search; offset += 0.9) {
      const x = point.x + nx * offset;
      const y = point.y + ny * offset;
      const response = sampleMagnitude(field, x, y);
      if (response > best) { best = response; bestPoint = { x, y }; }
    }
    if (bestPoint && best >= field.threshold * 0.82) points.push(bestPoint);
  }
  return points;
}

function refineEllipse(field: EdgeField, initial: Fit) {
  let fit = initial;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const points = collectEdgePoints(field, fit);
    if (points.length < 50) break;
    const next = fitEllipse(points, field.width, field.height);
    if (!next || !validEllipse(next, field.width, field.height)) break;
    const current = scoreEllipse(field, fit);
    const candidate = scoreEllipse(field, next);
    if (candidate.score < current.score * 0.98) break;
    fit = next;
  }
  return fit;
}

/** RANSAC on edge points: a disc is a near-circle even under mild perspective. */
function ransacCircleCandidates(field: EdgeField) {
  const points: { x: number; y: number }[] = [];
  for (let y = 3; y < field.height - 3; y += 2) {
    for (let x = 3; x < field.width - 3; x += 2) {
      if (field.magnitude[y * field.width + x] >= field.threshold * 1.25) points.push({ x, y });
    }
  }
  if (points.length < 80) return [];
  let seed = 0x9e3779b9;
  const random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const min = field.min;
  const tolerance = min * 0.035;
  const best: { cx: number; cy: number; radius: number; score: number }[] = [];
  const iterations = 2600;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const a = points[Math.floor(random() * points.length)];
    const b = points[Math.floor(random() * points.length)];
    const c = points[Math.floor(random() * points.length)];
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-6) continue;
    const a2 = a.x * a.x + a.y * a.y;
    const b2 = b.x * b.x + b.y * b.y;
    const c2 = c.x * c.x + c.y * c.y;
    const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
    const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    const radius = Math.hypot(a.x - cx, a.y - cy);
    if (radius < min * 0.26 || radius > min * 0.62) continue;
    if (Math.hypot(cx - field.width / 2, cy - field.height / 2) > min * 0.42) continue;
    const bins = new Uint8Array(48);
    let inliers = 0;
    for (const point of points) {
      const distance = Math.hypot(point.x - cx, point.y - cy);
      if (Math.abs(distance - radius) > tolerance) continue;
      inliers += 1;
      const bin = Math.floor((Math.atan2(point.y - cy, point.x - cx) + Math.PI) / (Math.PI * 2) * 48) % 48;
      bins[bin] = 1;
    }
    const coverage = bins.reduce((sum, value) => sum + value, 0) / 48;
    if (coverage < 0.55 || inliers < 55) continue;
    const score = inliers * coverage ** 3;
    if (best.length < 6 || score > best[best.length - 1].score) {
      best.push({ cx, cy, radius, score });
      best.sort((left, right) => right.score - left.score);
      if (best.length > 6) best.pop();
    }
  }
  return best;
}

/** Gradient-direction voting: straight case edges spread their votes, the disc rim concentrates them. */
function houghCenters(field: EdgeField) {  const width = field.width;
  const height = field.height;
  const accumulator = new Float32Array(width * height);
  const min = field.min;
  const rmin = min * 0.25;
  const rmax = min * 0.62;
  const radiusStep = 3;
  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 2; x += 2) {
      const index = y * width + x;
      const magnitude = field.magnitude[index];
      if (magnitude < field.threshold * 1.1) continue;
      const length = Math.hypot(field.gradientX[index], field.gradientY[index]) || 1;
      const nx = field.gradientX[index] / length;
      const ny = field.gradientY[index] / length;
      const weight = Math.min(3, magnitude / field.threshold);
      for (let radius = rmin; radius <= rmax; radius += radiusStep) {
        const ax = Math.round(x - nx * radius);
        const ay = Math.round(y - ny * radius);
        const bx = Math.round(x + nx * radius);
        const by = Math.round(y + ny * radius);
        if (ax >= 1 && ay >= 1 && ax < width - 1 && ay < height - 1) accumulator[ay * width + ax] += weight;
        if (bx >= 1 && by >= 1 && bx < width - 1 && by < height - 1) accumulator[by * width + bx] += weight;
      }
    }
  }
  const smoothed = new Float32Array(width * height);
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) sum += accumulator[(y + dy) * width + x + dx];
      }
      smoothed[y * width + x] = sum;
    }
  }
  const peaks: { x: number; y: number; weight: number }[] = [];
  const separation = min * 0.16;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const value = smoothed[y * width + x];
      if (!value) continue;
      if (peaks.some(peak => Math.hypot(peak.x - x, peak.y - y) < separation)) continue;
      peaks.push({ x, y, weight: value });
    }
  }
  peaks.sort((a, b) => b.weight - a.weight);
  return peaks.slice(0, 12);
}

/** Locate the disc by a multi-centre radial edge scan, then snap an ellipse to the rim. */
export function detectDiscEllipse(source: DiscSource): DiscDetection {
  const { width, height } = sourceSize(source);
  const field = buildEdgeField(source);
  const min = field.min;
  const centerX = field.width / 2;
  const centerY = field.height / 2;
  const offsets = [-0.3, -0.15, 0, 0.15, 0.3].map(value => value * min);
  const candidates: { fit: Fit; score: number; coverage: number }[] = [];
  const legacy = legacyDetect(source);
  if (legacy.detected) {
    const fit = {
      cx: legacy.cx * field.scale,
      cy: legacy.cy * field.scale,
      rx: legacy.rx * field.scale,
      ry: legacy.ry * field.scale,
      angle: legacy.angle,
    };
    const legacyScore = scoreEllipse(field, fit);
    candidates.push({ fit, ...legacyScore, score: legacyScore.score * 1.25 });
  }
  for (const peak of houghCenters(field)) {
    const fit = fitAtCenter(field, peak.x, peak.y);
    if (!fit) continue;
    candidates.push({ fit, ...scoreEllipse(field, fit) });
  }
  for (const circle of ransacCircleCandidates(field)) {
    const fit = { cx: circle.cx, cy: circle.cy, rx: circle.radius, ry: circle.radius, angle: 0 };
    candidates.push({ fit, ...scoreEllipse(field, fit) });
  }
  for (const ox of offsets) {
    for (const oy of offsets) {
      const fit = fitAtCenter(field, centerX + ox, centerY + oy);
      if (!fit) continue;
      const score = scoreEllipse(field, fit);
      if (score.score > 0) candidates.push({ fit, ...score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  // Among strong candidates prefer the smallest rim: a jewel case outline
  // and its tray ridge are larger than the disc, while the centre label is
  // below the valid radius range.
  const ranked = candidates.slice(0, 12);
  const topScore = ranked[0]?.score || 0;
  const strong = ranked.filter(candidate => candidate.score >= topScore * 0.35 && candidate.coverage >= 0.55);
  strong.sort((left, right) => {
    const leftRadius = (left.fit.rx + left.fit.ry) / 2;
    const rightRadius = (right.fit.rx + right.fit.ry) / 2;
    return leftRadius - rightRadius;
  });
  let best: { fit: Fit; score: number; coverage: number } | null = strong[0] || ranked[0] || null;
  if (!best) {
    const fallback = fallbackEllipse(field.width, field.height);
    return {
      cx: fallback.cx / field.scale,
      cy: fallback.cy / field.scale,
      rx: fallback.rx / field.scale,
      ry: fallback.ry / field.scale,
      angle: 0,
      detected: false,
    };
  }
  let fit = best.fit;
  const ratio = fit.ry / fit.rx;
  if (ratio > 0.94) {
    const radius = (fit.rx + fit.ry) / 2;
    fit = { ...fit, rx: radius, ry: radius, angle: 0 };
  } else {
    const degrees = fit.angle * 180 / Math.PI;
    const snapped = Math.round(degrees / 90) * 90;
    if (Math.abs(degrees - snapped) < 3.5) fit = { ...fit, angle: snapped * Math.PI / 180 };
  }
  return {
    cx: fit.cx / field.scale,
    cy: fit.cy / field.scale,
    rx: fit.rx / field.scale,
    ry: fit.ry / field.scale,
    angle: fit.angle,
    detected: best.coverage >= 0.5 && best.score > 0.5,
  };
}

function fallbackEllipse(width: number, height: number): Fit {
  const min = Math.min(width, height);
  return { cx: width / 2, cy: height / 2, rx: min * 0.43, ry: min * 0.43, angle: 0 };
}

function fitEllipse(points: { x: number; y: number }[], sw: number, sh: number): Fit | null {
  const min = Math.min(sw, sh);
  let mx = 0;
  let my = 0;
  for (const point of points) { mx += point.x; my += point.y; }
  mx /= points.length;
  my /= points.length;
  const scale = 1 / min;
  const ata = Array.from({ length: 5 }, () => new Float64Array(5));
  const atb = new Float64Array(5);
  for (const point of points) {
    const x = (point.x - mx) * scale;
    const y = (point.y - my) * scale;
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
  if (Math.abs(det) < 1e-9) return null;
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
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;
  return {
    cx: mx + ccx * min,
    cy: my + ccy * min,
    rx: major * min,
    ry: minor * min,
    angle: 0.5 * Math.atan2(B, C - A),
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

function validEllipse(fit: Fit, sw: number, sh: number) {
  const min = Math.min(sw, sh);
  const ratio = fit.ry / fit.rx;
  const radius = (fit.rx + fit.ry) / 2;
  if (radius < min * 0.24 || radius > min * 0.68) return false;
  if (ratio < 0.48 || ratio > 1.04) return false;
  if (Math.abs(fit.cx - sw / 2) > sw * 0.38) return false;
  if (Math.abs(fit.cy - sh / 2) > sh * 0.38) return false;
  return true;
}
