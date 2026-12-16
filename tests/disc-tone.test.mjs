import assert from 'node:assert/strict';
import test from 'node:test';
import { enhanceDiscFace } from '../apps/desktop/src/forms/discFaceProcessing.ts';

test('disc channel lookup preserves the full-precision tone curve before saturation', () => {
  const original = globalThis.ImageData;
  globalThis.ImageData = class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  };
  try {
    const auto = { wb: [0.74, 1.23, 1.06], low: 0.08, high: 0.89, gamma: 1.21 };
    const data = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) data.set([i, 255 - i, (i * 71) % 256, 255], 4 * i);
    const input = new ImageData(data, 256, 1);
    const clamp = n => Math.max(0, Math.min(1, n));
    for (const [exposure, contrast, saturation] of [[0, 0, 0], [-50, 50, 50], [37, -33, -48]]) {
      const expected = data.slice();
      for (let j = 0; j < data.length; j += 4) {
        const rgb = auto.wb.map((gain, c) => {
          const v = data[j + c] / 255 * gain * 2 ** (exposure / 60);
          const value = clamp((v - auto.low) / (auto.high - auto.low)) ** auto.gamma;
          return clamp(0.5 + (value - 0.5) * (1 + contrast / 100 * 0.72));
        });
        const lum = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        rgb.forEach((v, c) => { expected[j + c] = clamp(lum + (v - lum) * (1 + saturation / 100)) * 255; });
      }
      const result = enhanceDiscFace(input, auto, { exposure, contrast, saturation, clarity: 0 });
      assert.deepEqual(result.data, expected);
      assert.notEqual(result.data, input.data);
    }
  } finally {
    if (original) globalThis.ImageData = original;
    else delete globalThis.ImageData;
  }
});
