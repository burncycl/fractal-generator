// flame-v3 chaos-game behaviour: xaos (per-xform transition weights) and
// flam3 finalXform semantics. Determinism/batch-parity for the base game is
// covered by tests/chaosGame.test.ts.

import { describe, it, expect } from 'vitest';
import { iterate, createChaosIterator } from '../src/flame/chaosGame.js';
import type { FlameGenome, Xform } from '../src/app/preset.js';

const RENDER = {
  palette: 'spectral' as const, brightness: 1, gamma: 2.2, gammaThreshold: 0.01,
  vibrancy: 1, sampleBudget: 10_000,
};

// p ↦ target (rank-0 affine): every application lands exactly on `target`.
function jumpTo(x: number, y: number, weight: number, chaos?: number[]): Xform {
  const xf: Xform = {
    weight, color: 0, colorSpeed: 1, coefs: [0, 0, x, 0, 0, y],
    variations: [{ name: 'linear', amount: 1 }],
  };
  if (chaos) xf.chaos = chaos;
  return xf;
}

function points(samples: Float32Array): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < samples.length; i += 3) out.push([samples[i], samples[i + 1]]);
  return out;
}

describe('xaos — transition weights', () => {
  // Three "places": A=(1,0), B=(2,0), C=(3,0).
  it('a zero entry forbids that transition', () => {
    // After A only B is allowed; after B only C; after C only A.
    const genome: FlameGenome = {
      ...RENDER,
      xforms: [
        jumpTo(1, 0, 1, [0, 1, 0]),
        jumpTo(2, 0, 1, [0, 0, 1]),
        jumpTo(3, 0, 1, [1, 0, 0]),
      ],
    };
    const pts = points(iterate(genome, 5, 600));
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1][0];
      const next = pts[i][0];
      expect(next).toBe(prev === 3 ? 1 : prev + 1);   // strict A → B → C → A cycle
    }
  });

  it('layers stay separate: a flow is only reached from its own layer', () => {
    // Layer 0: seed S0 → (0,0), flow F0 shifts +1 in x.
    // Layer 1: seed S1 → (0,10), flow F1 shifts +1 in x.
    // Seeds may follow anything; a flow may only follow its own layer.
    const shift = (weight: number, chaos: number[]): Xform => ({
      weight, color: 0, colorSpeed: 0, coefs: [1, 0, 1, 0, 1, 0],
      variations: [{ name: 'linear', amount: 1 }], chaos,
    });
    const row0 = [1, 1, 1, 0];   // from layer 0: S0, F0, S1 allowed; F1 forbidden
    const row1 = [1, 0, 1, 1];   // from layer 1: S0, S1, F1 allowed; F0 forbidden
    const genome: FlameGenome = {
      ...RENDER,
      xforms: [jumpTo(0, 0, 1, row0), shift(4, row0), jumpTo(0, 10, 1, row1), shift(4, row1)],
    };
    const pts = points(iterate(genome, 9, 4000));
    // Every sample sits on one of the two rails; integer x ≥ 0 means it was only
    // ever shifted by its own layer's flow since the last seed.
    for (const [x, y] of pts) {
      expect(y === 0 || y === 10).toBe(true);
      expect(Number.isInteger(x) && x >= 0).toBe(true);
    }
    expect(pts.some(p => p[1] === 0 && p[0] > 0)).toBe(true);
    expect(pts.some(p => p[1] === 10 && p[0] > 0)).toBe(true);
  });

  it('an all-zero row is ignored instead of deadlocking', () => {
    const genome: FlameGenome = {
      ...RENDER,
      xforms: [jumpTo(1, 0, 1, [0, 0]), jumpTo(2, 0, 1, [0, 0])],
    };
    const pts = points(iterate(genome, 3, 400));
    expect(pts.some(p => p[0] === 1)).toBe(true);
    expect(pts.some(p => p[0] === 2)).toBe(true);
  });

  it('a genome without chaos rows is unaffected by the xaos machinery', () => {
    const plain: FlameGenome = { ...RENDER, xforms: [jumpTo(1, 0, 1), jumpTo(2, 0, 3)] };
    const ones:  FlameGenome = { ...RENDER, xforms: [jumpTo(1, 0, 1, [1, 1]), jumpTo(2, 0, 3, [1, 1])] };
    expect(Array.from(iterate(plain, 77, 500))).toEqual(Array.from(iterate(ones, 77, 500)));
  });

  it('batch-concat parity holds with xaos', () => {
    const genome: FlameGenome = {
      ...RENDER,
      xforms: [jumpTo(1, 0, 1, [0.2, 1, 1]), jumpTo(2, 0, 2, [1, 0, 1]), jumpTo(3, 0, 1, [1, 1, 0.5])],
    };
    const whole = iterate(genome, 21, 300);
    const it2   = createChaosIterator(genome, 21);
    const parts = [it2.nextBatch(70), it2.nextBatch(1), it2.nextBatch(229)];
    const joined = new Float32Array(900);
    let o = 0;
    for (const p of parts) { joined.set(p, o); o += p.length; }
    expect(Array.from(joined)).toEqual(Array.from(whole));
  });
});

describe('finalXform — flam3 semantics', () => {
  const body: Xform[] = [
    { weight: 1, color: 0.2, colorSpeed: 0.5, coefs: [0.5, 0, 0.3, 0, 0.5, 0.1], variations: [{ name: 'linear', amount: 1 }] },
    { weight: 1, color: 0.8, colorSpeed: 0.5, coefs: [-0.4, 0.3, -0.2, -0.3, -0.4, 0.2], variations: [{ name: 'linear', amount: 1 }] },
  ];

  it('transforms the plotted sample only — the orbit is not fed the final point', () => {
    // Final = translate by (100, 0). If the final point were fed back, the
    // contractions above would keep dragging it home and samples would not sit
    // at exactly (orbit + 100).
    const plain: FlameGenome = { ...RENDER, xforms: body };
    const withFinal: FlameGenome = {
      ...RENDER, xforms: body,
      finalXform: { weight: 1, color: 0, colorSpeed: 0, coefs: [1, 0, 100, 0, 1, 0], variations: [{ name: 'linear', amount: 1 }] },
    };
    const a = iterate(plain, 31, 500);
    const b = iterate(withFinal, 31, 500);
    for (let i = 0; i < a.length; i += 3) {
      expect(b[i]).toBeCloseTo(a[i] + 100, 3);
      expect(b[i + 1]).toBeCloseTo(a[i + 1], 5);
      expect(b[i + 2]).toBe(a[i + 2]);            // colour untouched by the final xform
    }
  });

  it('a non-finite final point is skipped without disturbing the orbit', () => {
    // exponential overflows for large x → Infinity for part of the attractor.
    const genome: FlameGenome = {
      ...RENDER, xforms: body,
      finalXform: { weight: 1, color: 0, colorSpeed: 0, coefs: [5000, 0, 0, 0, 1, 0], variations: [{ name: 'exponential', amount: 1 }] },
    };
    const s = iterate(genome, 8, 300);
    expect(s.length).toBe(900);
    expect(Array.from(s).every(Number.isFinite)).toBe(true);
  });
});
