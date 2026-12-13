// Progressive anti-aliasing for escape-time fractals: jitter sequence, dirty key,
// and shader contracts.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FRACTAL_AA_JITTER, FRACTAL_AA_SAMPLES } from '../src/renderer/fractalAa.js';
import { computeFractalKey } from '../src/utils/hash.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import type { FractalPreset } from '../src/app/preset.js';

describe('FRACTAL_AA_JITTER sequence', () => {
  it('has FRACTAL_AA_SAMPLES entries with sample 0 at exact pixel center (0, 0)', () => {
    expect(FRACTAL_AA_SAMPLES).toBeGreaterThanOrEqual(16);
    expect(FRACTAL_AA_JITTER).toHaveLength(FRACTAL_AA_SAMPLES);
    expect(FRACTAL_AA_JITTER[0]).toEqual([0, 0]);
  });

  it('keeps every offset inside [-0.5, 0.5]^2 and covers all four quadrants', () => {
    let q00 = 0, q01 = 0, q10 = 0, q11 = 0;
    for (const [jx, jy] of FRACTAL_AA_JITTER) {
      expect(jx).toBeGreaterThanOrEqual(-0.5);
      expect(jx).toBeLessThanOrEqual(0.5);
      expect(jy).toBeGreaterThanOrEqual(-0.5);
      expect(jy).toBeLessThanOrEqual(0.5);
      if (jx < 0 && jy < 0) q00++;
      else if (jx < 0 && jy >= 0) q01++;
      else if (jx >= 0 && jy < 0) q10++;
      else q11++;
    }
    expect(q00).toBeGreaterThanOrEqual(2);
    expect(q01).toBeGreaterThanOrEqual(2);
    expect(q10).toBeGreaterThanOrEqual(2);
    expect(q11).toBeGreaterThanOrEqual(2);
  });
});

describe('computeFractalKey', () => {
  const base: FractalPreset = DEFAULT_PRESET;

  it('is deterministic for the same preset', () => {
    expect(computeFractalKey(base)).toBe(computeFractalKey({ ...base }));
  });

  it('changes when fractal, view, or FractalPass color/effect fields change', () => {
    const k0 = computeFractalKey(base);
    expect(computeFractalKey({ ...base, view: { ...base.view, zoom: 2 } })).not.toBe(k0);
    expect(computeFractalKey({ ...base, fractal: { ...base.fractal, iterations: 512 } })).not.toBe(k0);
    expect(computeFractalKey({ ...base, color: { ...base.color, palette: 'fire' } })).not.toBe(k0);
    expect(computeFractalKey({ ...base, color: { ...base.color, edgeWidth: 0.4 } })).not.toBe(k0);
    expect(computeFractalKey({ ...base, color: { ...base.color, halo: 0.5 } })).not.toBe(k0);
    expect(computeFractalKey({ ...base, effects: { ...base.effects, glow: 0.9 } })).not.toBe(k0);
  });

  it('does not change when only downstream Grade/Bloom/Export fields change', () => {
    const k0 = computeFractalKey(base);
    expect(computeFractalKey({ ...base, color: { ...base.color, contrast: 1.4, brightness: 1.2, gamma: 0.9, hueShift: 45, saturation: 1.3 } })).toBe(k0);
    expect(computeFractalKey({ ...base, effects: { ...base.effects, bloomIntensity: 0.8, bloomThreshold: 0.5, vignette: 0.6, grain: 0.05, tonemap: 'reinhard' } })).toBe(k0);
    expect(computeFractalKey({ ...base, export: { ...base.export, width: 3840, height: 2160 } })).toBe(k0);
  });
});

describe('fractal.frag AA shader contract', () => {
  const frag = readFileSync(join(import.meta.dirname, '../src/shaders/fractal.frag'), 'utf8');

  it('declares uJitter, uPrevAccum, and uBlendWeight and applies them cleanly', () => {
    expect(frag).toContain('uniform vec2  uJitter;');
    expect(frag).toContain('uniform sampler2D uPrevAccum;');
    expect(frag).toContain('uniform float uBlendWeight;');
    expect(frag).toContain('gl_FragCoord.xy + uJitter');
    expect(frag).toMatch(/if\s*\(uBlendWeight\s*<\s*1\.0\)/);
  });
});
