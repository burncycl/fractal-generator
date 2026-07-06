import { describe, it, expect } from 'vitest';
import { iterate, createChaosIterator } from '../src/flame/chaosGame.js';
import type { FlameGenome } from '../src/app/preset.js';

// Minimal 2-xform genome using only 'linear' (no RNG draws for variations).
// Guaranteed convergent IFS (contractive affines, distinct fixed points).
const GENOME: FlameGenome = {
  xforms: [
    {
      weight: 0.6, color: 0.0, colorSpeed: 0.5,
      coefs: [0.5, 0.0, 0.2, 0.0, 0.5, 0.1],
      variations: [{ name: 'linear', amount: 1.0 }],
    },
    {
      weight: 0.4, color: 1.0, colorSpeed: 0.5,
      coefs: [0.5, 0.0, -0.3, 0.0, 0.5, 0.4],
      variations: [{ name: 'linear', amount: 1.0 }],
    },
  ],
  palette: 'spectral',
  brightness: 2.3,
  gamma: 2.2,
  gammaThreshold: 0.01,
  vibrancy: 1.0,
  sampleBudget: 10000,
};

// Genome that includes juliascope (uses RNG inside variation)
const GENOME_WITH_JULIASCOPE: FlameGenome = {
  ...GENOME,
  xforms: [
    { ...GENOME.xforms[0], variations: [{ name: 'juliascope', amount: 1.0, params: { power: 3, dist: 1 } }] },
    GENOME.xforms[1],
  ],
};

// ---------------------------------------------------------------------------
// Determinism: same seed → identical output
// ---------------------------------------------------------------------------
describe('iterate — determinism', () => {
  it('same (genome, seed, count) produces byte-identical Float32Array', () => {
    const a = iterate(GENOME, 42, 200);
    const b = iterate(GENOME, 42, 200);
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i]).toBe(b[i]);
    }
  });

  it('different seed produces different output', () => {
    const a = iterate(GENOME, 42, 100);
    const b = iterate(GENOME, 99, 100);
    // Very high probability they differ; check first 10 triples
    let differs = false;
    for (let i = 0; i < 30; i++) {
      if (a[i] !== b[i]) { differs = true; break; }
    }
    expect(differs).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Batch-concat parity: concat(nextBatch(a), nextBatch(b)) === iterate(a+b)
// ---------------------------------------------------------------------------
describe('createChaosIterator — batch-concat parity', () => {
  const TOTAL = 300;

  function concat(arrays: Float32Array[]): Float32Array {
    const len = arrays.reduce((s, a) => s + a.length, 0);
    const out = new Float32Array(len);
    let offset = 0;
    for (const a of arrays) { out.set(a, offset); offset += a.length; }
    return out;
  }

  it('nextBatch(300) equals iterate(300)', () => {
    const iter = createChaosIterator(GENOME, 7);
    const batch = iter.nextBatch(TOTAL);
    const oneShot = iterate(GENOME, 7, TOTAL);
    expect(batch.length).toBe(oneShot.length);
    for (let i = 0; i < batch.length; i++) {
      expect(batch[i]).toBe(oneShot[i]);
    }
  });

  it('nextBatch(100)+nextBatch(200) equals iterate(300)', () => {
    const iter = createChaosIterator(GENOME, 13);
    const batched = concat([iter.nextBatch(100), iter.nextBatch(200)]);
    const oneShot = iterate(GENOME, 13, TOTAL);
    for (let i = 0; i < batched.length; i++) {
      expect(batched[i]).toBe(oneShot[i]);
    }
  });

  it('nextBatch(1)×300 equals iterate(300)', () => {
    const iter = createChaosIterator(GENOME, 17);
    const parts: Float32Array[] = [];
    for (let i = 0; i < TOTAL; i++) parts.push(iter.nextBatch(1));
    const batched = concat(parts);
    const oneShot = iterate(GENOME, 17, TOTAL);
    for (let i = 0; i < batched.length; i++) {
      expect(batched[i]).toBe(oneShot[i]);
    }
  });

  it('batch parity holds with juliascope (RNG-consuming variation)', () => {
    const iter = createChaosIterator(GENOME_WITH_JULIASCOPE, 5);
    const batched = concat([iter.nextBatch(50), iter.nextBatch(50)]);
    const oneShot = iterate(GENOME_WITH_JULIASCOPE, 5, 100);
    for (let i = 0; i < batched.length; i++) {
      expect(batched[i]).toBe(oneShot[i]);
    }
  });
});

// ---------------------------------------------------------------------------
// All samples are finite
// ---------------------------------------------------------------------------
describe('iterate — finite outputs', () => {
  it('all (x, y, c) are finite for linear genome', () => {
    const arr = iterate(GENOME, 42, 500);
    for (let i = 0; i < arr.length; i++) {
      expect(isFinite(arr[i])).toBe(true);
    }
  });

  it('all (x, y, c) are finite for juliascope genome', () => {
    const arr = iterate(GENOME_WITH_JULIASCOPE, 42, 200);
    for (let i = 0; i < arr.length; i++) {
      expect(isFinite(arr[i])).toBe(true);
    }
  });

  it('output length is exactly 3 * sampleCount', () => {
    const arr = iterate(GENOME, 1, 150);
    expect(arr.length).toBe(150 * 3);
  });

  it('color values are in [0, 1]', () => {
    const arr = iterate(GENOME, 42, 300);
    for (let i = 2; i < arr.length; i += 3) {
      expect(arr[i]).toBeGreaterThanOrEqual(0);
      expect(arr[i]).toBeLessThanOrEqual(1);
    }
  });
});

// ---------------------------------------------------------------------------
// Sane bounds: ≥99% of points within |x|,|y| < 5 after warm-up
// ---------------------------------------------------------------------------
describe('iterate — sane spatial bounds', () => {
  it('≥99% of samples are within |x|,|y| < 5', () => {
    const n = 500;
    const arr = iterate(GENOME, 42, n);
    let inBounds = 0;
    for (let i = 0; i < n; i++) {
      const x = arr[i * 3];
      const y = arr[i * 3 + 1];
      if (Math.abs(x) < 5 && Math.abs(y) < 5) inBounds++;
    }
    expect(inBounds / n).toBeGreaterThanOrEqual(0.99);
  });
});
