import { describe, it, expect } from 'vitest';
import { applyVariations, VARIATION_NAMES } from '../src/flame/variations.js';
import type { VariationName } from '../src/app/preset.js';

const CLOSE = 1e-6; // tolerance for floating-point spot checks

function near(a: number, b: number, tol = CLOSE): boolean {
  return Math.abs(a - b) < tol;
}

// Fixed-seed mulberry32 for deterministic juliascope tests
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Sample grid of (x, y) inputs for finite-value tests
const GRID: [number, number][] = [];
for (const x of [-1.5, -0.7, 0.0, 0.3, 1.0, 2.0]) {
  for (const y of [-1.2, -0.5, 0.0, 0.4, 1.1]) {
    GRID.push([x, y]);
  }
}

// ---------------------------------------------------------------------------
// All 13 mandatory variations are present
// ---------------------------------------------------------------------------
describe('VARIATION_NAMES', () => {
  const MANDATORY: VariationName[] = [
    'linear', 'sinusoidal', 'spherical', 'swirl', 'horseshoe',
    'polar', 'disc', 'hyperbolic', 'eyefish', 'bubble',
    'handkerchief', 'exponential', 'juliascope',
  ];

  it('contains all 13 mandatory variations', () => {
    for (const name of MANDATORY) {
      expect(VARIATION_NAMES).toContain(name);
    }
  });

  // 13 flame-v2 variations + 22 flame-v3 additions (see tests/variationsV3.test.ts).
  it('has exactly 35 entries', () => {
    expect(VARIATION_NAMES.length).toBe(35);
  });
});

// ---------------------------------------------------------------------------
// Helper: apply a single named variation (amount=1) to a point
// ---------------------------------------------------------------------------
function apply1(
  name: VariationName,
  x: number,
  y: number,
  rng = mulberry32(1),
): [number, number] {
  return applyVariations([{ name, amount: 1.0 }], x, y, rng);
}

// ---------------------------------------------------------------------------
// Each variation returns finite values across the input grid
// ---------------------------------------------------------------------------
describe('finite outputs across input grid', () => {
  const NAMES_NO_RNG: VariationName[] = [
    'linear', 'sinusoidal', 'spherical', 'swirl', 'horseshoe',
    'polar', 'disc', 'hyperbolic', 'eyefish', 'bubble',
    'handkerchief', 'exponential',
  ];

  for (const name of NAMES_NO_RNG) {
    it(`${name} — all grid outputs are finite`, () => {
      for (const [x, y] of GRID) {
        const [ox, oy] = apply1(name, x, y);
        expect(isFinite(ox)).toBe(true);
        expect(isFinite(oy)).toBe(true);
      }
    });
  }

  it('juliascope — all grid outputs are finite (fresh rng each point)', () => {
    for (const [x, y] of GRID) {
      const [ox, oy] = apply1('juliascope', x, y, mulberry32(42));
      expect(isFinite(ox)).toBe(true);
      expect(isFinite(oy)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Spot checks at known points
// ---------------------------------------------------------------------------
describe('spot formula checks', () => {
  it('linear(1,0) = (1,0)', () => {
    const [ox, oy] = apply1('linear', 1, 0);
    expect(near(ox, 1)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  it('sinusoidal(0,0) = (0,0)', () => {
    const [ox, oy] = apply1('sinusoidal', 0, 0);
    expect(near(ox, 0)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // spherical at (1,0): r2=1 → (x/r2, y/r2) = (1,0)
  it('spherical(1,0) ≈ (1,0)', () => {
    const [ox, oy] = apply1('spherical', 1, 0);
    expect(near(ox, 1)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // swirl at (0,0): r2=0 → s=sin(0)=0, c=cos(0)=1 → (0,0)
  it('swirl(0,0) = (0,0)', () => {
    const [ox, oy] = apply1('swirl', 0, 0);
    expect(near(ox, 0)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // horseshoe at (1,0): r=1, k≈1 → ((1-0)(1+0)*1, 2*1*0*1) = (1,0)
  it('horseshoe(1,0) ≈ (1,0)', () => {
    const [ox, oy] = apply1('horseshoe', 1, 0);
    expect(near(ox, 1)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // polar at (0,1): theta=π/2, r=1 → (0.5, 0)
  it('polar(0,1) ≈ (0.5, 0)', () => {
    const [ox, oy] = apply1('polar', 0, 1);
    expect(near(ox, 0.5)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // eyefish at (0,0): r=0 → k=2/1=2 → (0,0)
  it('eyefish(0,0) = (0,0)', () => {
    const [ox, oy] = apply1('eyefish', 0, 0);
    expect(near(ox, 0)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // bubble at (0,0): r2=0 → k=4/4=1 → (0,0)
  it('bubble(0,0) = (0,0)', () => {
    const [ox, oy] = apply1('bubble', 0, 0);
    expect(near(ox, 0)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  // exponential at (0,0): e=exp(-1), cos(0)=1, sin(0)=0 → (exp(-1), 0)
  it('exponential(0,0) ≈ (exp(-1), 0)', () => {
    const [ox, oy] = apply1('exponential', 0, 0);
    expect(near(ox, Math.exp(-1))).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// juliascope — determinism and RNG coupling
// ---------------------------------------------------------------------------
describe('juliascope', () => {
  it('same rng seed → same output', () => {
    const [ox1, oy1] = apply1('juliascope', 0.5, 0.3, mulberry32(7));
    const [ox2, oy2] = apply1('juliascope', 0.5, 0.3, mulberry32(7));
    expect(ox1).toBe(ox2);
    expect(oy1).toBe(oy2);
  });

  it('rng selects among the N preimages → output varies across seeds', () => {
    // juliascope output depends on rnd = floor(rng()*N) ∈ [0, N). Two seeds landing
    // in the same bucket legitimately collide, so sample many seeds and assert the
    // rng genuinely influences the result (more than one distinct output).
    const seen = new Set<string>();
    for (let s = 1; s <= 50; s++) {
      const [ox, oy] = apply1('juliascope', 0.5, 0.3, mulberry32(s));
      seen.add(`${ox.toFixed(6)},${oy.toFixed(6)}`);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('output is finite for (0,0)', () => {
    // r2=0 → pow(0, dist/2N) = 0 → output (0,0)
    const [ox, oy] = apply1('juliascope', 0, 0, mulberry32(1));
    expect(isFinite(ox)).toBe(true);
    expect(isFinite(oy)).toBe(true);
  });

  it('accepts params: power and dist', () => {
    const rng = mulberry32(3);
    const [ox, oy] = applyVariations(
      [{ name: 'juliascope', amount: 1.0, params: { power: 4, dist: 1 } }],
      0.7, 0.4, rng,
    );
    expect(isFinite(ox)).toBe(true);
    expect(isFinite(oy)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// applyVariations — weighted sum
// ---------------------------------------------------------------------------
describe('applyVariations', () => {
  it('amount=0 contributes nothing', () => {
    const rng = mulberry32(1);
    const [ox, oy] = applyVariations([{ name: 'linear', amount: 0 }], 1, 2, rng);
    expect(near(ox, 0)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  it('amount=2 doubles linear output', () => {
    const rng = mulberry32(1);
    const [ox, oy] = applyVariations([{ name: 'linear', amount: 2 }], 1.5, 0.5, rng);
    expect(near(ox, 3.0)).toBe(true);
    expect(near(oy, 1.0)).toBe(true);
  });

  it('two entries sum correctly', () => {
    // linear(1,0)*1 + linear(1,0)*1 = (2,0)
    const rng = mulberry32(1);
    const [ox, oy] = applyVariations(
      [{ name: 'linear', amount: 1 }, { name: 'linear', amount: 1 }],
      1, 0, rng,
    );
    expect(near(ox, 2)).toBe(true);
    expect(near(oy, 0)).toBe(true);
  });

  it('empty entries returns (0,0)', () => {
    const [ox, oy] = applyVariations([], 1, 2, mulberry32(1));
    expect(ox).toBe(0);
    expect(oy).toBe(0);
  });
});
