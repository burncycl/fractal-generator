import { describe, it, expect } from 'vitest';
import {
  randomizeFlameGenome, randomizeFlameGenomeWithView, randomizeFlamePreset, FLAME_STYLES,
} from '../src/flame/randomizeFlame.js';
import { PresetSchema } from '../src/schema/preset.js';
import { isGradientName } from '../src/flame/gradientPalettes.js';
import { iterate } from '../src/flame/chaosGame.js';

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

  it('deterministic across many seeds (genome, view and style)', () => {
    for (let seed = 100; seed < 110; seed++) {
      const g1 = randomizeFlameGenomeWithView(seed);
      const g2 = randomizeFlameGenomeWithView(seed);
      expect(JSON.stringify(g1.genome)).toBe(JSON.stringify(g2.genome));
      expect(g1.view).toEqual(g2.view);
      expect(g1.style).toBe(g2.style);
    }
  });

  it('no Math.random / Date.now in the generator (G4)', () => {
    const realRandom = Math.random;
    const realNow    = Date.now;
    Math.random = () => { throw new Error('Math.random called'); };
    Date.now    = () => { throw new Error('Date.now called'); };
    try {
      expect(() => randomizeFlamePreset(4242)).not.toThrow();
    } finally {
      Math.random = realRandom;
      Date.now    = realNow;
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

  for (const style of FLAME_STYLES) {
    it(`forced style "${style}" produces a schema-valid preset`, () => {
      const result = PresetSchema.safeParse(randomizeFlamePreset(31, { style }));
      expect(result.success, result.success ? '' : JSON.stringify((result as { error: unknown }).error)).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// Non-degenerate invariants
// ---------------------------------------------------------------------------
describe('randomizeFlameGenome — non-degenerate invariants', () => {
  function checkGenome(seed: number): void {
    const { genome: g, view, style } = randomizeFlameGenomeWithView(seed);

    // A real style was found — the fallback genome means every style failed.
    expect(FLAME_STYLES as readonly string[]).toContain(style);

    // Every xform has positive weight and at least one variation with nonzero amount
    for (const xf of g.xforms) {
      expect(xf.weight).toBeGreaterThan(0);
      expect(xf.variations.some(v => v.amount !== 0)).toBe(true);
    }

    // Weights sum to ~1
    const wTotal = g.xforms.reduce((s, xf) => s + xf.weight, 0);
    expect(wTotal).toBeCloseTo(1.0, 5);

    // At least 2 xforms; never an absurd number (keeps presets and xaos rows small)
    expect(g.xforms.length).toBeGreaterThanOrEqual(2);
    expect(g.xforms.length).toBeLessThanOrEqual(96);

    // xaos rows, when present, are square and non-deadlocking
    for (const xf of g.xforms) {
      if (!xf.chaos) continue;
      expect(xf.chaos.length).toBe(g.xforms.length);
      expect(xf.chaos.some((c, j) => c > 0 && g.xforms[j].weight > 0)).toBe(true);
    }

    // Render parameters: flam3 estimator defaults, per-style gamma, auto-exposed brightness
    expect(g.gamma).toBeGreaterThanOrEqual(2.2);
    expect(g.gamma).toBeLessThanOrEqual(4);
    expect(g.brightness).toBeGreaterThanOrEqual(0.1);
    expect(g.brightness).toBeLessThanOrEqual(50);
    expect(g.gammaThreshold).toBeCloseTo(0.01);
    expect(g.vibrancy).toBeCloseTo(1.0);
    expect(g.highlightPower).toBeCloseTo(1.0);
    expect(g.deRadius).toBeCloseTo(9);
    expect(g.deCurve).toBeCloseTo(0.4);
    expect(g.deMinRadius).toBe(0);
    expect(g.sampleBudget).toBe(50_000_000);

    // Generated flames use the designed gradient palettes
    expect(isGradientName(g.palette)).toBe(true);

    // color and colorSpeed in valid range
    for (const xf of g.xforms) {
      expect(xf.color).toBeGreaterThanOrEqual(0);
      expect(xf.color).toBeLessThanOrEqual(1);
      expect(xf.colorSpeed).toBeGreaterThanOrEqual(0);
      expect(xf.colorSpeed).toBeLessThanOrEqual(1);
    }

    // The composed view is finite and actually looks at the attractor: a
    // healthy share of chaos-game samples lands inside the 16:9 frame.
    expect(Number.isFinite(view.zoom) && view.zoom > 0).toBe(true);
    expect(view.center.every(Number.isFinite)).toBe(true);
    const n = 20_000;
    const s = iterate(g, seed, n);
    const cosR = Math.cos(view.rotation);
    const sinR = Math.sin(view.rotation);
    let inside = 0;
    for (let i = 0; i < n; i++) {
      const dx = s[i * 3] - view.center[0];
      const dy = s[i * 3 + 1] - view.center[1];
      const u = ( cosR * dx + sinR * dy) * view.zoom / (16 / 9);
      const v = (-sinR * dx + cosR * dy) * view.zoom;
      if (Math.abs(u) < 1 && Math.abs(v) < 1) inside++;
    }
    expect(inside / n).toBeGreaterThan(0.2);
  }

  const SEEDS = [0, 1, 7, 13, 42, 77, 100, 999];
  for (const seed of SEEDS) {
    it(`seed ${seed} passes all invariants`, () => checkGenome(seed));
  }
});

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
describe('randomizeFlameGenomeWithView — styles', () => {
  it('a forced style is honoured when it yields a usable composition', () => {
    for (const style of FLAME_STYLES) {
      const g = randomizeFlameGenomeWithView(5, { style });
      // The generator may fall through to another style, but never to the fallback genome.
      expect(g.style).not.toBe('fallback');
      expect(g.composition).toBeDefined();
      expect(g.composition!.score).toBeGreaterThan(0);
    }
  });

  it('a spread of seeds reaches several different styles', () => {
    const seen = new Set<string>();
    for (let seed = 200; seed < 240; seed++) seen.add(randomizeFlameGenomeWithView(seed).style);
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(seen.has('fallback')).toBe(false);
  });

  it('flow styles carry the layered-flow structure (near-identity linear flows)', () => {
    const { genome, style } = randomizeFlameGenomeWithView(5, { style: 'silk' });
    if (style !== 'silk') return;   // fell through — covered by the test above
    // The heaviest xform of a silk flame is a flow: linear and close to the identity.
    const flow = [...genome.xforms].sort((a, b) => b.weight - a.weight)[0];
    expect(flow.variations).toEqual([{ name: 'linear', amount: 1 }]);
    const det = flow.coefs[0] * flow.coefs[4] - flow.coefs[1] * flow.coefs[3];
    expect(det).toBeGreaterThan(0.9);
    expect(det).toBeLessThan(1);
  });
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

  it('uses the flame tonemap only (no second filmic curve) and carries the composed view', () => {
    const p = randomizeFlamePreset(42);
    const g = randomizeFlameGenomeWithView(42);
    expect(p.effects.tonemap).toBe('none');
    expect(p.view).toEqual({ zoom: g.view.zoom, center: g.view.center, rotation: g.view.rotation });
  });

  it('does not leak generator diagnostics into the preset', () => {
    const p = randomizeFlamePreset(42) as unknown as Record<string, unknown>;
    expect(p['style']).toBeUndefined();
    expect(p['composition']).toBeUndefined();
  });
});
