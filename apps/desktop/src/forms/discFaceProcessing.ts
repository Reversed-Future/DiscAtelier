export interface DiscEllipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  rotate: number;
}

export interface DiscAdjust {
  exposure: number;
  contrast: number;
  saturation: number;
  clarity: number;
}

export interface DiscDetection {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  detected: boolean;
}

export type DiscSource = HTMLImageElement | HTMLCanvasElement;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const defaultDiscAdjust = (): DiscAdjust => ({
  exposure: 0,
  contrast: 0,
  saturation: 0,
  clarity: 26,
});

function sourceWidth(source: DiscSource) {
  return source instanceof HTMLImageElement ? source.naturalWidth : source.width;
}

function sourceHeight(source: DiscSource) {
  return source instanceof HTMLImageElement ? source.naturalHeight : source.height;
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** Radial edge scan + conic ellipse fit. Coordinates returned in source pixels. */
export function detectDiscEllipse(source: DiscSource): DiscDetection {
  const maxDim = 720;
  const width = sourceWidth(source);
  const height = sourceHeight(source);
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const canvas = makeCanvas(sw, sh);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  const gray = new Float32Array(sw * sh);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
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
  const sample = (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) return 0;
    const fx = x - x0;
    const fy = y - y0;
    const i = y0 * sw + x0;
    return blur[i] * (1 - fx) * (1 - fy) + blur[i + 1] * fx * (1 - fy)
      + blur[i + sw] * (1 - fx) * fy + blur[i + sw + 1] * fx * fy;
  };

  const centerX = sw / 2;
  const centerY = sh / 2;
  const min = Math.min(sw, sh);
  const prior = min * 0.44;
  const rmin = min * 0.275;
  const rmax = min * 0.575;
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < 720; i += 1) {
    const angle = i / 720 * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let best = 0;
    let bestR = 0;
    for (let r = rmin; r <= rmax; r += 1.15) {
      const x = centerX + dx * r;
      const y = centerY + dy * r;
      if (x < 2 || y < 2 || x >= sw - 2 || y >= sh - 2) continue;
      const gradient = Math.abs(sample(x + dx, y + dy) - sample(x - dx, y - dy));
      const score = gradient * (1 - 0.18 * Math.abs(r - prior) / min);
      if (score > best) { best = score; bestR = r; }
    }
    if (best > 4.2) points.push({ x: centerX + dx * bestR, y: centerY + dy * bestR });
  }

  let fit: { cx: number; cy: number; rx: number; ry: number; angle: number } | null = null;
  if (points.length >= 40) {
    fit = fitEllipse(points, sw, sh);
    if (fit) {
      for (let iteration = 0; iteration < 2; iteration += 1) {
        const kept = points.filter(point => ellipseResidual(point, fit!) < 0.075);
        if (kept.length < Math.max(35, points.length * 0.52)) break;
        const refined = fitEllipse(kept, sw, sh);
        if (!refined) break;
        fit = refined;
      }
    }
  }
  if (!fit || !validEllipse(fit, sw, sh)) {
    return { ...fallback(width, height), detected: false };
  }
  const ratio = fit.ry / fit.rx;
  if (ratio > 0.9) {
    const radius = Math.min(fit.rx, fit.ry) * 0.955;
    fit = { ...fit, rx: radius, ry: radius, angle: 0 };
  } else {
    const degrees = fit.angle * 180 / Math.PI;
    const snapped = Math.round(degrees / 90) * 90;
    if (Math.abs(degrees - snapped) < 3.5) fit = { ...fit, angle: snapped * Math.PI / 180 };
  }
  return {
    cx: fit.cx / scale,
    cy: fit.cy / scale,
    rx: fit.rx / scale,
    ry: fit.ry / scale,
    angle: fit.angle,
    detected: true,
  };
}

function fallback(width: number, height: number): DiscDetection {
  const min = Math.min(width, height);
  return { cx: width / 2, cy: height / 2, rx: min * 0.43, ry: min * 0.43, angle: 0, detected: false };
}

function fitEllipse(points: { x: number; y: number }[], sw: number, sh: number) {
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

function ellipseResidual(
  point: { x: number; y: number },
  fit: { cx: number; cy: number; rx: number; ry: number; angle: number },
) {
  const cos = Math.cos(-fit.angle);
  const sin = Math.sin(-fit.angle);
  const dx = point.x - fit.cx;
  const dy = point.y - fit.cy;
  const x = dx * cos - dy * sin;
  const y = dx * sin + dy * cos;
  return Math.abs(Math.hypot(x / fit.rx, y / fit.ry) - 1);
}

function validEllipse(
  fit: { cx: number; cy: number; rx: number; ry: number; angle: number },
  sw: number,
  sh: number,
) {
  const min = Math.min(sw, sh);
  const ratio = fit.ry / fit.rx;
  if (fit.rx < min * 0.24 || fit.rx > min * 0.62) return false;
  if (fit.ry < min * 0.2 || ratio < 0.52 || ratio > 1.02) return false;
  if (Math.abs(fit.cx - sw / 2) > sw * 0.27) return false;
  if (Math.abs(fit.cy - sh / 2) > sh * 0.27) return false;
  return true;
}

interface Corrected {
  canvas: HTMLCanvasElement;
  raw: ImageData;
  auto: ReturnType<typeof computeAuto>;
}

/** Ellipse-to-circle correction and transparent circular mask. */
export function correctDiscFace(source: DiscSource, ellipse: DiscEllipse, size: number): Corrected {
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const pad = 0.985;
  const angle = ellipse.angle + (ellipse.rotate || 0) * Math.PI / 180;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.scale(size / (2 * Math.max(8, ellipse.rx) * pad), size / (2 * Math.max(8, ellipse.ry) * pad));
  ctx.rotate(angle);
  ctx.translate(-ellipse.cx, -ellipse.cy);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0);
  ctx.restore();

  ctx.globalCompositeOperation = 'destination-in';
  const gradient = ctx.createRadialGradient(size / 2, size / 2, size * 0.475, size / 2, size / 2, size * 0.5);
  gradient.addColorStop(0, 'rgba(0,0,0,1)');
  gradient.addColorStop(0.996, 'rgba(0,0,0,1)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  // A CD is 120 mm across. Cut out a 22 mm centre area: the 15 mm hole plus
  // the unprinted hub margin, not only the bare spindle hole.
  const holeRadius = size * (22 / 120) / 2;
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, holeRadius, 0, Math.PI * 2);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  const raw = ctx.getImageData(0, 0, size, size);
  return { canvas, raw, auto: computeAuto(raw) };
}

/** Apply auto white balance/levels and the user's colour adjustments. */
export function enhanceDiscFace(raw: ImageData, auto: ReturnType<typeof computeAuto>, adjust: DiscAdjust) {
  const src = raw.data;
  const out = new Uint8ClampedArray(src);
  const gains = auto.wb;
  const range = Math.max(0.08, auto.high - auto.low);
  const exposure = Math.pow(2, adjust.exposure / 60);
  const contrast = 1 + adjust.contrast / 100 * 0.72;
  const saturation = 1 + adjust.saturation / 100;
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] < 8) continue;
    let r = clamp((src[i] / 255 * gains[0] * exposure - auto.low) / range, 0, 1);
    let g = clamp((src[i + 1] / 255 * gains[1] * exposure - auto.low) / range, 0, 1);
    let b = clamp((src[i + 2] / 255 * gains[2] * exposure - auto.low) / range, 0, 1);
    r = Math.pow(r, auto.gamma);
    g = Math.pow(g, auto.gamma);
    b = Math.pow(b, auto.gamma);
    r = clamp(0.5 + (r - 0.5) * contrast, 0, 1);
    g = clamp(0.5 + (g - 0.5) * contrast, 0, 1);
    b = clamp(0.5 + (b - 0.5) * contrast, 0, 1);
    const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
    r = clamp(lum + (r - lum) * saturation, 0, 1);
    g = clamp(lum + (g - lum) * saturation, 0, 1);
    b = clamp(lum + (b - lum) * saturation, 0, 1);
    out[i] = r * 255;
    out[i + 1] = g * 255;
    out[i + 2] = b * 255;
  }
  const result = new ImageData(out, raw.width, raw.height);
  if (adjust.clarity <= 0) return result;
  return unsharp(result, adjust.clarity / 100);
}

export function discFaceDataUrl(
  source: DiscSource,
  ellipse: DiscEllipse,
  adjust: DiscAdjust,
  size = 1200,
) {
  const corrected = correctDiscFace(source, ellipse, size);
  const enhanced = enhanceDiscFace(corrected.raw, corrected.auto, adjust);
  corrected.canvas.getContext('2d')!.putImageData(enhanced, 0, 0);
  let dataUrl = corrected.canvas.toDataURL('image/png');
  if (dataUrl.length > 6.5 * 1024 * 1024) dataUrl = corrected.canvas.toDataURL('image/jpeg', 0.92);
  return dataUrl;
}

export function previewDiscFace(
  corrected: { raw: ImageData; auto: ReturnType<typeof computeAuto> },
  adjust: DiscAdjust,
) {
  const enhanced = enhanceDiscFace(corrected.raw, corrected.auto, adjust);
  const canvas = makeCanvas(corrected.raw.width, corrected.raw.height);
  canvas.getContext('2d')!.putImageData(enhanced, 0, 0);
  return canvas;
}

export function computeAuto(imageData: ImageData) {
  const data = imageData.data;
  const hist = new Uint32Array(256);
  const sums = [0, 0, 0];
  const white = [0, 0, 0];
  let count = 0;
  let whiteCount = 0;
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3] < 220) continue;
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
    hist[Math.round(lum * 255)] += 1;
    sums[0] += r ** 6; sums[1] += g ** 6; sums[2] += b ** 6;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max > 0.8 && (max - min) / Math.max(0.001, max) < 0.2) {
      white[0] += r; white[1] += g; white[2] += b; whiteCount += 1;
    }
    count += 1;
  }
  if (!count) return { wb: [1, 1, 1] as [number, number, number], low: 0, high: 1, gamma: 1 };
  const p6 = sums.map(value => Math.pow(value / count, 1 / 6));
  const avg6 = (p6[0] + p6[1] + p6[2]) / 3;
  let wb: [number, number, number];
  if (whiteCount > count * 0.004) {
    const wr = white[0] / whiteCount;
    const wg = white[1] / whiteCount;
    const wbChannel = white[2] / whiteCount;
    const avg = (wr + wg + wbChannel) / 3;
    wb = [avg / Math.max(0.05, wr), avg / Math.max(0.05, wg), avg / Math.max(0.05, wbChannel)];
  } else {
    wb = [avg6 / Math.max(0.05, p6[0]), avg6 / Math.max(0.05, p6[1]), avg6 / Math.max(0.05, p6[2])];
  }
  wb = wb.map(value => clamp(1 + (value - 1) * 0.58, 0.72, 1.36)) as [number, number, number];
  let accumulated = 0;
  let low = 0;
  let high = 1;
  const lowAt = count * 0.006;
  const highAt = count * 0.994;
  for (let i = 0; i < 256; i += 1) { accumulated += hist[i]; if (accumulated >= lowAt) { low = i / 255; break; } }
  accumulated = 0;
  for (let i = 0; i < 256; i += 1) { accumulated += hist[i]; if (accumulated >= highAt) { high = i / 255; break; } }
  if (high - low < 0.1) { low = 0; high = 1; }
  low = clamp(low, 0, 0.16);
  high = clamp(high, 0.72, 1);
  let mean = 0;
  for (let i = 0; i < 256; i += 1) mean += i / 255 * hist[i];
  mean /= count;
  const gamma = clamp(Math.log(0.48) / Math.log(clamp(mean, 0.06, 0.94)), 0.78, 1.32);
  return { wb, low, high, gamma };
}

function unsharp(imageData: ImageData, amount: number) {
  const base = makeCanvas(imageData.width, imageData.height);
  base.getContext('2d')!.putImageData(imageData, 0, 0);
  const blur = makeCanvas(imageData.width, imageData.height);
  const blurContext = blur.getContext('2d')!;
  blurContext.filter = 'blur(2.2px)';
  blurContext.drawImage(base, 0, 0);
  blurContext.filter = 'none';
  const blurData = blurContext.getImageData(0, 0, blur.width, blur.height).data;
  const out = new Uint8ClampedArray(imageData.data);
  const strength = amount * 0.85;
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] < 8) continue;
    out[i] += (out[i] - blurData[i]) * strength;
    out[i + 1] += (out[i + 1] - blurData[i + 1]) * strength;
    out[i + 2] += (out[i + 2] - blurData[i + 2]) * strength;
  }
  return new ImageData(out, imageData.width, imageData.height);
}
