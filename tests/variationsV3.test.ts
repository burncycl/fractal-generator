// flame-v3 variation library: the 22 added variations, the compiled fast path,
// and the per-variation RNG draw contract documented in src/flame/variations.ts.

import { describe, it, expect } from 'vitest';
import {
  applyVariations, compileVariations, applyCompiled, VAR_OUT, VARIATION_NAMES, RNG_VARIATIONS,
} from '../src/flame/variations.js';
import { mulberry32 } from '../src/randomizer/seededRandom.js';
import type { VariationEntry, VariationName } from '../src/app/preset.js';

const V3: VariationName[] = [
  'julian', 'curl', 'gaussian_blur', 'blur', 'square', 'cylinder', 'spiral', 'diamond',
  'heart', 'ex', 'bent', 'fisheye', 'cosine', 'tangent', 'power', 'cross', 'pdj',
  'waves2', 'elliptic', 'radial_blur', 'hemisphere', 'foci',
];

// Avoids the exact singular lines of tangent (cos y = 0) — everything else is
// regularised with EPSILON.
const GRID: [number, number][] = [];
for (const x of [-1.5, -0.7, 0.0, 0.3, 1.0, 2.0]) {
  for (const y of [-1.2, -0.5, 0.0, 0.4, 1.1]) GRID.push([x, y]);
}

// rng wrapper that counts draws
function counting(seed: number): { rng: () => number; draws: () => number } {
  const base = mulberry32(seed);
  let n = 0;
  return { rng: () => { n++; return base(); }, draws: () => n };
}

describe('flame-v3 variations — registration', () => {
  it('all 22 additions are registered', () => {
    for (const name of V3) expect(VARIATION_NAMES).toContain(name);
    expect(new Set(V3).size).toBe(22);
  });
});

describe('flame-v3 variations — finite outputs', () => {
  for (const name of V3) {
    it(`${name} is finite across the input grid`, () => {
      for (const [x, y] of GRID) {
        const [ox, oy] = applyVariations([{ name, amount: 1 }], x, y, mulberry32(7));
        expect(Number.isFinite(ox), `${name}(${x},${y}).x`).toBe(true);
        expect(Number.isFinite(oy), `${name}(${x},${y}).y`).toBe(true);
      }
    });
  }
});

describe('RNG draw contract', () => {
  const EXPECTED: Partial<Record<VariationName, number>> = {
    juliascope: 1, julian: 1, blur: 2, square: 2, radial_blur: 4, gaussian_blur: 5,
  };

  for (const name of VARIATION_NAMES) {
    const want = EXPECTED[name] ?? 0;
    it(`${name} draws exactly ${want} value(s) per application`, () => {
      const c = counting(3);
      applyVariations([{ name, amount: 1 }], 0.4, -0.3, c.rng);
      expect(c.draws()).toBe(want);
    });
  }

  it('RNG_VARIATIONS lists exactly the variations that draw', () => {
    expect([...RNG_VARIATIONS].sort()).toEqual(Object.keys(EXPECTED).sort());
  });
});

describe('flame-v3 variations — spot formula checks', () => {
  const one = (entry: VariationEntry, x: number, y: number): [number, number] =>
    applyVariations([entry], x, y, mulberry32(1));

  it('cylinder(0, 1) = (0, 1)', () => {
    const [x, y] = one({ name: 'cylinder', amount: 1 }, 0, 1);
    expect(x).toBeCloseTo(0, 9);
    expect(y).toBeCloseTo(1, 9);
  });

  it('bent doubles negative x and halves negative y', () => {
    expect(one({ name: 'bent', amount: 1 }, -1, -1)).toEqual([-2, -0.5]);
    expect(one({ name: 'bent', amount: 1 }, 1, 1)).toEqual([1, 1]);
  });

  it('curl with c1 = c2 = 0 is the identity', () => {
    const [x, y] = one({ name: 'curl', amount: 1, params: { c1: 0, c2: 0 } }, 0.3, -0.8);
    expect(x).toBeCloseTo(0.3, 6);
    expect(y).toBeCloseTo(-0.8, 6);
  });

  it('waves2 displaces by scale·sin(freq·other axis)', () => {
    const p = { freqx: 2, scalex: 0.5, freqy: 3, scaley: 0.25 };
    const [x, y] = one({ name: 'waves2', amount: 1, params: p }, 0.4, 0.7);
    expect(x).toBeCloseTo(0.4 + 0.5 * Math.sin(0.7 * 2), 9);
    expect(y).toBeCloseTo(0.7 + 0.25 * Math.sin(0.4 * 3), 9);
  });

  it('hemisphere maps into the unit disc', () => {
    for (const [gx, gy] of GRID) {
      const [x, y] = one({ name: 'hemisphere', amount: 1 }, gx, gy);
      expect(Math.hypot(x, y)).toBeLessThan(1);
    }
  });

  it('blur and square ignore the input point', () => {
    for (const name of ['blur', 'square', 'gaussian_blur'] as const) {
      const a = applyVariations([{ name, amount: 1 }], 0.1, 0.2, mulberry32(9));
      const b = applyVariations([{ name, amount: 1 }], -3, 5, mulberry32(9));
      expect(a).toEqual(b);
    }
  });

  it('julian with power −2 inverts the radius (|out| = |in|^(−1/2) at dist 1)', () => {
    const [x, y] = one({ name: 'julian', amount: 1, params: { power: -2, dist: 1 } }, 4, 0);
    expect(Math.hypot(x, y)).toBeCloseTo(Math.pow(16, -0.25), 6);
  });

  it('julian power 0 is treated as 1 (no division by zero)', () => {
    const [x, y] = one({ name: 'julian', amount: 1, params: { power: 0, dist: 1 } }, 0.5, 0.5);
    expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
  });

  it('radial_blur with strength 0 is the identity minus nothing: p ↦ 0·p + p·(−1) + p', () => {
    // G = 0 → out = (R cos θ − x, R sin θ − y) = (0, 0): pure blur term, no offset.
    const [x, y] = one({ name: 'radial_blur', amount: 1, params: { angle: 0, strength: 0 } }, 0.6, -0.2);
    expect(x).toBeCloseTo(0, 9);
    expect(y).toBeCloseTo(0, 9);
  });
});

describe('compiled fast path', () => {
  it('applyCompiled writes VAR_OUT identically to applyVariations', () => {
    const entries: VariationEntry[] = [
      { name: 'swirl', amount: 0.4 },
      { name: 'julian', amount: 0.35, params: { power: 3, dist: 0.9 } },
      { name: 'waves2', amount: 0.25, params: { freqx: 2.5, scalex: 0.2, freqy: 4, scaley: 0.3 } },
    ];
    const cv = compileVariations(entries);
    for (const [x, y] of GRID) {
      const want = applyVariations(entries, x, y, mulberry32(11));
      applyCompiled(cv, x, y, mulberry32(11));
      expect([VAR_OUT.x, VAR_OUT.y]).toEqual(want);
    }
  });

  it('absent params fall back to the documented defaults', () => {
    const a = applyVariations([{ name: 'juliascope', amount: 1 }], 0.5, 0.2, mulberry32(4));
    const b = applyVariations([{ name: 'juliascope', amount: 1, params: { power: 3, dist: 1 } }], 0.5, 0.2, mulberry32(4));
    expect(a).toEqual(b);
  });

  it('empty entry list yields (0, 0)', () => {
    applyCompiled(compileVariations([]), 1, 2, mulberry32(1));
    expect([VAR_OUT.x, VAR_OUT.y]).toEqual([0, 0]);
  });
});
