export const MAX_EDGE_TRIM_MM = 1.5;

// Keep the physical mask and all pixels farther than three trim widths
// from the rim. In the transition band, ease the sample radius inwards.
export function trimPrintEdge(pixels: ImageData['data'], size: number, outerRadius: number, mm: number) {
  if (!(mm > 0)) return pixels;
  const trim = Math.min(mm, MAX_EDGE_TRIM_MM) * size / 120;
  const band = 3 * trim;
  const start = outerRadius - band;
  const center = size / 2;
  const output = pixels.slice();
  for (let y = 0; y < size; y++) {
    const dy = y - center;
    for (let x = 0; x < size; x++) {
      const dx = x - center;
      const r2 = dx * dx + dy * dy;
      if (r2 <= start * start || r2 > outerRadius * outerRadius) continue;
      const r = Math.sqrt(r2);
      const t = (r - start) / band;
      const shift = trim * t * t * (3 - 2 * t) / r;
      const sx = x - dx * shift;
      const sy = y - dy * shift;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const fx = sx - x0, fy = sy - y0;
      const a = (y0 * size + x0) * 4;
      const b = a + 4, c = a + size * 4, d = c + 4;
      // Transparent pixels just outside the mask must not introduce a black halo.
      const wa = (1 - fx) * (1 - fy) * pixels[a + 3];
      const wb = fx * (1 - fy) * pixels[b + 3];
      const wc = (1 - fx) * fy * pixels[c + 3];
      const wd = fx * fy * pixels[d + 3];
      const total = wa + wb + wc + wd;
      if (!total) continue;
      const out = (y * size + x) * 4;
      for (let i = 0; i < 3; i++) {
        output[out + i] = (wa * pixels[a + i] + wb * pixels[b + i] + wc * pixels[c + i] + wd * pixels[d + i]) / total;
      }
    }
  }
  return output;
}
