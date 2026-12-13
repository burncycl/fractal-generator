// Image-space analysis used by the flame generator: composition scoring,
// auto-framing and auto-exposure. All pure functions of probe samples.

import { describe, it, expect } from 'vitest';
import { composeView, autoExposure } from '../src/flame/flameAnalysis.js';
import { mulberry32 } from '../src/randomizer/seededRandom.js';
import { K1_SCALE } from '../src/flame/tonemapConstants.js';

type Gen = (rng: () => number) => [number, number];

function probe(n: number, seed: number, gen: Gen): Float32Array {
  const rng = mulberry32(seed);
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const [x, y] = gen(rng);
    out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = 0.5;
  }
  return out;
}

// A family of concentric arcs — drawn lines.
const arcs: Gen = (rng) => {
  const r = 0.3 + 0.1 * Math.floor(rng() * 8);
  const a = rng() * Math.PI * 1.6;
  return [r * Math.cos(a), r * Math.sin(a)];
};
// Uniform fog over a disc.
const fog: Gen = (rng) => {
  const r = Math.sqrt(rng());
  const a = rng() * 2 * Math.PI;
  return [r * Math.cos(a), r * Math.sin(a)];
};

describe('composeView — degenerate probes', () => {
  it('returns null for too few samples', () => {
    expect(composeView(new Float32Array(300), 0)).toBeNull();
  });

  it('returns null for a collapsed attractor (single point)', () => {
    expect(composeView(probe(5000, 1, () => [0.25, -0.5]), 0)).toBeNull();
  });

  it('returns null for an unbounded attractor', () => {
    expect(composeView(probe(5000, 1, (rng) => [rng() * 1e7, rng() * 1e7]), 0)).toBeNull();
  });
});

describe('composeView — framing', () => {
  it('centres and scales the view onto the attractor wherever it sits', () => {
    const shifted: Gen = (rng) => { const [x, y] = arcs(rng); return [x * 40 + 500, y * 40 - 300]; };
    const c = composeView(probe(30_000, 2, shifted), 0)!;
    expect(c).not.toBeNull();
    expect(c.inFrame).toBeGreaterThan(0.45);
    expect(Math.abs(c.view.center[0] - 500)).toBeLessThan(60);
    expect(Math.abs(c.view.center[1] + 300)).toBeLessThan(60);
    // A structure ~80 units across fills a frame 2/zoom units tall.
    expect(2 / c.view.zoom).toBeGreaterThan(15);
    expect(2 / c.view.zoom).toBeLessThan(160);
  });

  it('is deterministic', () => {
    const p = probe(20_000, 3, arcs);
    expect(composeView(p, 0.3)).toEqual(composeView(p, 0.3));
  });

  it('bakes the requested rotation into the view and keeps the subject framed', () => {
    const c = composeView(probe(30_000, 4, arcs), 0.6)!;
    expect(c.view.rotation).toBe(0.6);
    expect(c.inFrame).toBeGreaterThan(0.4);
  });
});

describe('composeView — scoring separates drawn structure from fog', () => {
  const lines  = composeView(probe(60_000, 5, arcs), 0)!;
  const cloudy = composeView(probe(60_000, 5, fog), 0)!;

  it('lines have far more fine detail than fog', () => {
    expect(lines.detail).toBeGreaterThan(cloudy.detail + 0.3);
  });

  it('lines have more coherent gradients than fog', () => {
    expect(lines.coherence).toBeGreaterThan(cloudy.coherence);
  });

  it('lines out-score fog', () => {
    expect(lines.score).toBeGreaterThan(cloudy.score);
  });

  it('a few saturated beads score near zero (concentration penalty)', () => {
    const beads: Gen = (rng) => {
      const k = Math.floor(rng() * 3);
      return [k - 1 + (rng() - 0.5) * 0.004, (rng() - 0.5) * 0.004];
    };
    const c = composeView(probe(60_000, 6, beads), 0);
    expect(c === null || c.score < 0.15).toBe(true);
  });
});

describe('autoExposure', () => {
  const view = { zoom: 1, center: [0, 0] as [number, number], rotation: 0 };

  it('places the chosen density percentile at the target display level', () => {
    const p = probe(200_000, 7, fog);
    const gamma = 3;
    const e = autoExposure(p, view, gamma, 1.0, 0.95);
    // Invert the tonemap at the density the exposure was solved for.
    const L = Math.pow(e.brightness * K1_SCALE * Math.log(1 + e.rho), 1 / gamma);
    expect(L).toBeCloseTo(1.0, 5);
    expect(e.brightness).toBeGreaterThan(0);
  });

  it('classifies sheets vs hairlines and exposes hairlines lower', () => {
    const line: Gen = (rng) => [rng() * 2 - 1, 0.1 * Math.sin(rng() * 0)];   // a single straight line
    const sheet = autoExposure(probe(200_000, 8, fog), view, 3, 1, 0.95);
    const hair  = autoExposure(probe(200_000, 8, line), view, 3, 1, 0.95);
    expect(sheet.lineness).toBeLessThan(0.35);
    expect(hair.lineness).toBeGreaterThan(0.7);
    // A hairline is far denser per pixel → needs less gain for the same level.
    expect(hair.brightness).toBeLessThan(sheet.brightness);
  });

  it('falls back to a sane brightness when nothing is in frame', () => {
    const off = probe(5000, 9, () => [1000, 1000]);
    const e = autoExposure(off, view, 3, 1, 0.95);
    expect(Number.isFinite(e.brightness) && e.brightness > 0).toBe(true);
  });

  it('is deterministic', () => {
    const p = probe(100_000, 10, arcs);
    expect(autoExposure(p, view, 2.6, 1, 0.95)).toEqual(autoExposure(p, view, 2.6, 1, 0.95));
  });
});
