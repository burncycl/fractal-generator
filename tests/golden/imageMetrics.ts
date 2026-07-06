// Perceptual quality metrics for fractal render evaluation.
// Used by quality.spec.ts to compare generated renders against reference images.
//
// Metrics:
//   colorfulness     — Hasler & Süsstrunk (2003) colorfulness metric.
//   luminanceContrast — Standard deviation of ITU-R BT.709 luminance.
//   edgeDensity      — Mean absolute luminance difference between adjacent pixels.
//   meanLuminance    — Mean luminance; guards against black-screen / blown-out output.

import { PNG } from 'pngjs';
import * as fs from 'node:fs';

export interface ImageMetrics {
  colorfulness: number;
  luminanceContrast: number;
  edgeDensity: number;
  meanLuminance: number;
}

export function computeMetrics(pngBytes: Uint8Array | Buffer): ImageMetrics {
  const img = PNG.sync.read(Buffer.from(pngBytes));
  const { width, height, data } = img;
  const N = width * height;

  const rg  = new Float64Array(N);
  const yb  = new Float64Array(N);
  const lum = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const r = data[i * 4 + 0] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    rg[i]  = r - g;
    yb[i]  = 0.5 * (r + g) - b;
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const mean = (arr: Float64Array): number => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  };
  const variance = (arr: Float64Array, m: number): number => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += (arr[i] - m) ** 2;
    return s / arr.length;
  };

  const mRG = mean(rg), mYB = mean(yb);
  const stdRG = Math.sqrt(variance(rg, mRG));
  const stdYB = Math.sqrt(variance(yb, mYB));
  // σ component captures color spread; μ component captures color bias from gray.
  const colorfulness =
    Math.sqrt(stdRG ** 2 + stdYB ** 2) + 0.3 * Math.sqrt(mRG ** 2 + mYB ** 2);

  const mLum = mean(lum);
  const luminanceContrast = Math.sqrt(variance(lum, mLum));

  let edgeSum = 0, edgeCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cur = lum[y * width + x];
      if (x + 1 < width)  { edgeSum += Math.abs(cur - lum[y * width + x + 1]); edgeCount++; }
      if (y + 1 < height) { edgeSum += Math.abs(cur - lum[(y + 1) * width + x]); edgeCount++; }
    }
  }

  return {
    colorfulness,
    luminanceContrast,
    edgeDensity:  edgeCount > 0 ? edgeSum / edgeCount : 0,
    meanLuminance: mLum,
  };
}

export function computeMetricsFromFile(filePath: string): ImageMetrics {
  return computeMetrics(fs.readFileSync(filePath));
}
