export interface DiscAdjust {
  exposure: number;
  contrast: number;
  saturation: number;
  clarity: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const defaultDiscAdjust = (): DiscAdjust => ({
  exposure: 0,
  contrast: 0,
  saturation: 0,
  clarity: 26,
});

export function enhanceDiscFace(raw: ImageData, auto: ReturnType<typeof computeAuto>, adjust: DiscAdjust, scale = 1) {
  const src = raw.data;
  const out = new Uint8ClampedArray(src);
  const gains = auto.wb;
  const range = Math.max(0.08, auto.high - auto.low);
  const exposure = Math.pow(2, adjust.exposure / 60);
  const contrast = 1 + adjust.contrast / 100 * 0.72;
  const saturation = 1 + adjust.saturation / 100;
  // A channel only has 256 possible inputs. Keep the exact transform, including
  // intermediate precision, while avoiding three powers for every output pixel.
  const tables = gains.map(gain => Float64Array.from({ length: 256 }, (_, value) => {
    const normalized = clamp((value / 255 * gain * exposure - auto.low) / range, 0, 1);
    return clamp(0.5 + (Math.pow(normalized, auto.gamma) - 0.5) * contrast, 0, 1);
  }));
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] < 8) continue;
    let r = tables[0][src[i]];
    let g = tables[1][src[i + 1]];
    let b = tables[2][src[i + 2]];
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
  return unsharp(result, adjust.clarity / 100, 2.2 * scale);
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

export function unsharp(imageData: ImageData, amount: number, radius = 2.2) {
  const base = new OffscreenCanvas(imageData.width, imageData.height);
  base.getContext('2d')!.putImageData(imageData, 0, 0);
  const blur = new OffscreenCanvas(imageData.width, imageData.height);
  const blurContext = blur.getContext('2d')!;
  blurContext.filter = `blur(${radius}px)`;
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
