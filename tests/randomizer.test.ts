import { describe, it, expect } from 'vitest';
import { mulberry32 } from '../src/randomizer/seededRandom.js';
import { randomizePreset, JULIA_SEED_POINTS } from '../src/randomizer/ranges.js';
import { PresetSchema } from '../src/schema/preset.js';

// ---------------------------------------------------------------------------
// (a) mulberry32 — determinism & fixed sequence
// ---------------------------------------------------------------------------
describe('mulberry32', () => {
  it('produces identical sequences for the same seed', () => {
    const run = (seed: number) => {
      const rng = mulberry32(seed);
      return Array.from({ length: 5 }, () => rng());
    };
    expect(run(42)).toEqual(run(42));
    expect(run(0)).toEqual(run(0));
    expect(run(0xdeadbeef)).toEqual(run(0xdeadbeef));
  });

  it('all outputs are in [0, 1)', () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 200; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('different seeds produce different first values', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
    expect(mulberry32(0)()).not.toBe(mulberry32(999)());
  });

  it('seed 0 produces the exact known reference sequence (guards the algorithm contract)', () => {
    // Hard-coded expected outputs for seed 0. These pin the mulberry32 algorithm
    // itself: any RNG that is deterministic-but-different (drift) fails here, even
    // though it would pass the determinism test above. Do NOT regenerate these
    // from the implementation — that would make the test tautological again.
    const expected = [
      0.26642920868471265,
      0.0003297457005828619,
      0.2232720274478197,
      0.1462021479383111,
      0.46732782293111086,
    ];
    const rng = mulberry32(0);
    for (const want of expected) {
      expect(rng()).toBe(want);
    }
  });
});

// ---------------------------------------------------------------------------
// (b) randomizePreset — same seed → deep-equal preset
// ---------------------------------------------------------------------------
describe('randomizePreset — determinism', () => {
  it('same seed produces deep-equal FractalPreset', () => {
    expect(randomizePreset(42)).toEqual(randomizePreset(42));
    expect(randomizePreset(0)).toEqual(randomizePreset(0));
    expect(randomizePreset(999999)).toEqual(randomizePreset(999999));
  });

  it('different seeds generally produce different presets', () => {
    // Very unlikely to collide; if it does, the algorithm is broken.
    const a = randomizePreset(1);
    const b = randomizePreset(2);
    expect(a).not.toEqual(b);
  });
});

// ---------------------------------------------------------------------------
// (c) generated presets pass Zod validation
// ---------------------------------------------------------------------------
describe('randomizePreset — Zod validity', () => {
  it('first 20 seeds all parse through PresetSchema without error', () => {
    for (let seed = 0; seed < 20; seed++) {
      const p = randomizePreset(seed);
      expect(() => PresetSchema.parse(p)).not.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------
// (d) MVP non-degeneracy gate — 100 seeds
// ---------------------------------------------------------------------------
describe('randomizePreset — non-degeneracy gate (100 seeds)', () => {
  const results = Array.from({ length: 100 }, (_, i) => randomizePreset(i));

  it('type is always mandelbrot or julia (never burningShip)', () => {
    for (const p of results) {
      expect(['mandelbrot', 'julia']).toContain(p.fractal.type);
    }
  });

  it('julia results: constant within 0.02 (L∞) of a curated seed point', () => {
    const juliaResults = results.filter(p => p.fractal.type === 'julia');
    // Must have some julia results across 100 seeds (expected ~50%).
    expect(juliaResults.length).toBeGreaterThan(10);

    for (const p of juliaResults) {
      const [cx, cy] = p.fractal.juliaConstant;
      const nearSome = JULIA_SEED_POINTS.some(
        ([sx, sy]) => Math.abs(cx - sx) <= 0.02 && Math.abs(cy - sy) <= 0.02,
      );
      expect(nearSome).toBe(true);
    }
  });

  it('iterations in [120, 400]', () => {
    for (const p of results) {
      expect(p.fractal.iterations).toBeGreaterThanOrEqual(120);
      expect(p.fractal.iterations).toBeLessThanOrEqual(400);
    }
  });

  it('zoom within type-specific ranges', () => {
    for (const p of results) {
      if (p.fractal.type === 'mandelbrot') {
        expect(p.view.zoom).toBeGreaterThanOrEqual(1.0);
        expect(p.view.zoom).toBeLessThanOrEqual(50.0);
      } else {
        expect(p.view.zoom).toBeGreaterThanOrEqual(0.6);
        expect(p.view.zoom).toBeLessThanOrEqual(4.0);
      }
    }
  });

  it('center within type-specific ranges', () => {
    for (const p of results) {
      const [cx, cy] = p.view.center;
      if (p.fractal.type === 'mandelbrot') {
        expect(cx).toBeGreaterThanOrEqual(-0.9);
        expect(cx).toBeLessThanOrEqual(0.35);
        expect(cy).toBeGreaterThanOrEqual(-0.25);
        expect(cy).toBeLessThanOrEqual(0.25);
      } else {
        expect(cx).toBeGreaterThanOrEqual(-0.3);
        expect(cx).toBeLessThanOrEqual(0.3);
        expect(cy).toBeGreaterThanOrEqual(-0.3);
        expect(cy).toBeLessThanOrEqual(0.3);
      }
    }
  });

  it('shared fields within specified ranges', () => {
    for (const p of results) {
      expect(p.color.contrast).toBeGreaterThanOrEqual(0.9);
      expect(p.color.contrast).toBeLessThanOrEqual(1.4);
      expect(p.color.brightness).toBeGreaterThanOrEqual(0.85);
      expect(p.color.brightness).toBeLessThanOrEqual(1.15);
      expect(p.color.gamma).toBe(1.0);
      expect(p.effects.warp).toBeGreaterThanOrEqual(0);
      expect(p.effects.warp).toBeLessThanOrEqual(0.25);
      expect(p.effects.glow).toBeGreaterThanOrEqual(0.3);
      expect(p.effects.glow).toBeLessThanOrEqual(0.9);
      expect(p.effects.bloomThreshold).toBeGreaterThanOrEqual(0.6);
      expect(p.effects.bloomThreshold).toBeLessThanOrEqual(0.95);
      expect(p.effects.bloomIntensity).toBeGreaterThanOrEqual(0.3);
      expect(p.effects.bloomIntensity).toBeLessThanOrEqual(0.9);
      expect(p.effects.vignette).toBeGreaterThanOrEqual(0.1);
      expect(p.effects.vignette).toBeLessThanOrEqual(0.5);
      expect(p.effects.grain).toBeGreaterThanOrEqual(0);
      expect(p.effects.grain).toBeLessThanOrEqual(0.06);
      expect(p.effects.tonemap).toBe('aces');
      expect(p.animation.enabled).toBe(false);
      expect(['smoothIter', 'distanceEstimate']).toContain(p.color.mode);
      expect(p.color.gradientScale).toBeGreaterThanOrEqual(0.8);
      expect(p.color.gradientScale).toBeLessThanOrEqual(2.0);
      expect(p.color.gradientOffset).toBeGreaterThanOrEqual(0);
      expect(p.color.gradientOffset).toBeLessThan(1);
      expect(p.view.rotation).toBeGreaterThanOrEqual(0);
      expect(p.view.rotation).toBeLessThan(2 * Math.PI);
    }
  });
});
