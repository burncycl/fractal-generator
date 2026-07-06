// Phase 8 — G-SSAA: verify PresentPass does explicit NxN box-average (not bilinear-only).
// Tests the pure formula from present.frag in TypeScript so it runs without GL.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

// ---------------------------------------------------------------------------
// Simulate the present.frag box-average formula in pure TypeScript.
// This mirrors the GLSL logic exactly so any shader regression fails here first.
// ---------------------------------------------------------------------------

type SampleFn = (u: number, v: number) => number; // greyscale [0,1]

function shaderBoxAverage(
  sample: SampleFn,
  u: number, v: number,
  ssaa: number,
  texelX: number, texelY: number,
): number {
  if (ssaa <= 1) return sample(u, v);
  const n = ssaa;
  const baseU = u - (n - 1) * 0.5 * texelX;
  const baseV = v - (n - 1) * 0.5 * texelY;
  let acc = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      acc += sample(baseU + i * texelX, baseV + j * texelY);
    }
  }
  return acc / (n * n);
}

// Checkerboard: texel at (col, row) is 1 when (col+row) is even, else 0.
// With this pattern a 4×4 block always covers exactly 8 white + 8 black → average 0.5.
function checkerboard(u: number, v: number, w: number, h: number): number {
  const col = Math.floor(u * w);
  const row = Math.floor(v * h);
  return ((col + row) % 2 === 0) ? 1.0 : 0.0;
}

describe('G-SSAA — present.frag box-average logic (pure JS simulation)', () => {
  // Use a 400×400 texture with ssaa=4 → effective output 100×100.
  const W = 400, H = 400;
  const SSAA = 4;
  const texelX = 1 / W;
  const texelY = 1 / H;
  const sample = (u: number, v: number) => checkerboard(u, v, W, H);

  it('ssaa=1 path returns the point sample (no averaging)', () => {
    const u = 0.505, v = 0.505;
    const ptSample = sample(u, v);
    const result   = shaderBoxAverage(sample, u, v, 1, texelX, texelY);
    expect(result).toBe(ptSample);
  });

  it('ssaa=4 box-average of a checkerboard ≈ 0.5 (not 0 or 1)', () => {
    // Centre of output pixel (0.505, 0.505) — maps into a 4×4 source block.
    // The 4×4 block over a checkerboard is exactly half white + half black → 0.5.
    const result = shaderBoxAverage(sample, 0.505, 0.505, SSAA, texelX, texelY);
    expect(result).toBeCloseTo(0.5, 5);
  });

  it('ssaa=4 box-average differs from the point sample on a checkerboard', () => {
    const u = 0.505, v = 0.505;
    const pointSample = sample(u, v);              // 0 or 1
    const boxSample   = shaderBoxAverage(sample, u, v, SSAA, texelX, texelY);
    // Box average must not equal the binary point sample on a high-freq pattern
    expect(Math.abs(boxSample - pointSample)).toBeGreaterThan(0.3);
  });

  it('ssaa=2 box-average of a checkerboard ≈ 0.5', () => {
    const result = shaderBoxAverage(sample, 0.505, 0.505, 2, texelX, texelY);
    expect(result).toBeCloseTo(0.5, 5);
  });

  it('ssaa=1 on a solid black texture returns 0', () => {
    const black = () => 0;
    expect(shaderBoxAverage(black, 0.5, 0.5, 1, texelX, texelY)).toBe(0);
  });

  it('ssaa=4 on a solid white texture returns 1 (no precision loss)', () => {
    const white = () => 1;
    expect(shaderBoxAverage(white, 0.5, 0.5, SSAA, texelX, texelY)).toBeCloseTo(1.0, 10);
  });
});

// ---------------------------------------------------------------------------
// Source-level: present.frag must contain the explicit NxN loop, not just a
// single texture tap for ssaa > 1 (guards against the bilinear-only regression).
// ---------------------------------------------------------------------------
describe('G-SSAA — present.frag source checks', () => {
  const src = readFileSync(join(ROOT, 'src/shaders/present.frag'), 'utf8');

  it('contains an explicit inner loop over uSsaa (box-average, not bilinear)', () => {
    // The loop must iterate over i and j (two nested loops for NxN average)
    expect(src).toMatch(/for\s*\(int\s+j\s*=\s*0\s*;.*uSsaa/s);
    expect(src).toMatch(/for\s*\(int\s+i\s*=\s*0\s*;.*uSsaa/s);
  });

  it('divides accumulated sum by n*n (correct normalisation)', () => {
    expect(src).toContain('n * n');
  });

  it('passes uSsaa uniform (not hard-coded factor)', () => {
    expect(src).toContain('uniform int  uSsaa');
  });

  it('passes uTexel uniform for sub-texel centring', () => {
    expect(src).toContain('uniform vec2 uTexel');
  });

  it('uSsaa<=1 path uses single texture() tap (golden reference stability)', () => {
    // The ssaa=1 path must remain a single tap so golden refs (rendered at ssaa=1)
    // stay byte-identical (G-GOLDEN-NOOP).
    expect(src).toMatch(/uSsaa\s*<=\s*1/);
    // And uses texture() directly (not the loop)
    const singleTapSection = src.split(/uSsaa\s*<=\s*1/)[1]?.split('} else')[0] ?? '';
    expect(singleTapSection).toContain('texture(uGraded');
  });
});

// ---------------------------------------------------------------------------
// PresentPass.ts source: ssaa factor is computed from RT dimensions (not hard-coded)
// ---------------------------------------------------------------------------
describe('G-SSAA — PresentPass.ts source checks', () => {
  const src = readFileSync(join(ROOT, 'src/renderer/passes/PresentPass.ts'), 'utf8');

  it('computes ssaa from graded.width / outWidth (not a hard-coded constant)', () => {
    expect(src).toContain('graded.width / outWidth');
  });

  it('passes uSsaa as a uniform (not baked into shader source)', () => {
    expect(src).toContain('uSsaa');
  });
});
