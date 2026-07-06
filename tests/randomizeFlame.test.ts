import { describe, it, expect } from 'vitest';
import { randomizeFlameGenome, randomizeFlamePreset } from '../src/flame/randomizeFlame.js';
import { PresetSchema } from '../src/schema/preset.js';

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------
describe('randomizeFlameGenome — determinism', () => {
  it('same seed ⇒ deep-equal genome', () => {
    const a = randomizeFlameGenome(42);
    const b = randomizeFlameGenome(42);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('different seed ⇒ different genome', () => {
    const a = randomizeFlameGenome(1);
    const b = randomizeFlameGenome(2);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('deterministic across many seeds', () => {
    for (let seed = 100; seed < 110; seed++) {
      const g1 = randomizeFlameGenome(seed);
      const g2 = randomizeFlameGenome(seed);
      expect(JSON.stringify(g1)).toBe(JSON.stringify(g2));
    }
  });
});

// ---------------------------------------------------------------------------
// Schema validity — every output must pass Zod validation
// ---------------------------------------------------------------------------
describe('randomizeFlameGenome — schema validity', () => {
  const SEEDS = [0, 1, 42, 99, 1000, 0xdeadbeef, 0x12345678];

  for (const seed of SEEDS) {
    it(`seed ${seed} produces a schema-valid preset`, () => {
      const preset = randomizeFlamePreset(seed);
      const result = PresetSchema.safeParse(preset);
      expect(result.success, result.success ? '' : JSON.stringify((result as { error: unknown }).error)).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// Non-degenerate invariants
// ---------------------------------------------------------------------------
describe('randomizeFlameGenome — non-degenerate invariants', () => {
  function checkGenome(seed: number): void {
    const g = randomizeFlameGenome(seed);

    // At least one xform with positive weight
    const positiveWeight = g.xforms.some(xf => xf.weight > 0);
    expect(positiveWeight).toBe(true);

    // Each xform has at least one variation with nonzero amount
    for (const xf of g.xforms) {
      const hasVariation = xf.variations.some(v => v.amount !== 0);
      expect(hasVariation).toBe(true);
    }

    // At least one xform has a nonlinear variation (not just 'linear')
    const hasNonlinear = g.xforms.some(xf =>
      xf.variations.some(v => v.name !== 'linear'),
    );
    expect(hasNonlinear).toBe(true);

    // Flame-genome defaults are correct (flame-v2: flam3 render defaults + DE)
    expect(g.brightness).toBeCloseTo(3.4);
    expect(g.gamma).toBeCloseTo(2.2);
    expect(g.gammaThreshold).toBeCloseTo(0.01);
    expect(g.vibrancy).toBeCloseTo(1.0);
    expect(g.deRadius).toBeCloseTo(9);
    expect(g.deCurve).toBeCloseTo(0.6);
    expect(g.deMinRadius).toBeCloseTo(1.2);
    expect(g.sampleBudget).toBe(50_000_000);

    // xform count in [2, 6]
    expect(g.xforms.length).toBeGreaterThanOrEqual(2);
    expect(g.xforms.length).toBeLessThanOrEqual(6);

    // Weights sum to ~1
    const wTotal = g.xforms.reduce((s, xf) => s + xf.weight, 0);
    expect(wTotal).toBeCloseTo(1.0, 5);

    // color and colorSpeed in valid range
    for (const xf of g.xforms) {
      expect(xf.color).toBeGreaterThanOrEqual(0);
      expect(xf.color).toBeLessThanOrEqual(1);
      expect(xf.colorSpeed).toBeGreaterThanOrEqual(0);
      expect(xf.colorSpeed).toBeLessThanOrEqual(1);
    }

    // juliascope params, when present, are within spec bounds
    for (const xf of g.xforms) {
      for (const entry of xf.variations) {
        if (entry.name === 'juliascope' && entry.params) {
          const power = entry.params['power'];
          const dist  = entry.params['dist'];
          if (power !== undefined) {
            expect(Number.isInteger(power)).toBe(true);
            expect(power).toBeGreaterThanOrEqual(1);
            expect(power).toBeLessThanOrEqual(8);
          }
          if (dist !== undefined) {
            expect(dist).toBeGreaterThanOrEqual(-2);
            expect(dist).toBeLessThanOrEqual(2);
          }
        }
      }
    }
  }

  const SEEDS = [0, 1, 7, 13, 42, 77, 100, 999];
  for (const seed of SEEDS) {
    it(`seed ${seed} passes all invariants`, () => checkGenome(seed));
  }
});

// ---------------------------------------------------------------------------
// randomizeFlamePreset — renderer / fields
// ---------------------------------------------------------------------------
describe('randomizeFlamePreset', () => {
  it('sets renderer to "flame"', () => {
    const p = randomizeFlamePreset(42);
    expect(p.renderer).toBe('flame');
  });

  it('includes a flame genome', () => {
    const p = randomizeFlamePreset(42);
    expect(p.flame).toBeDefined();
  });

  it('animation is disabled', () => {
    const p = randomizeFlamePreset(42);
    expect(p.animation.enabled).toBe(false);
  });

  it('name includes seed', () => {
    const p = randomizeFlamePreset(12345);
    expect(p.name).toContain('12345');
  });

  it('seed field matches the argument', () => {
    const p = randomizeFlamePreset(777);
    expect(p.seed).toBe(777);
  });
});
