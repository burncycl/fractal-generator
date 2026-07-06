// Deterministic CPU chaos game for the fractal-flame renderer.
// Seeded only by `preset.seed` via mulberry32 — no Math.random / Date.now.
//
// RNG draw order per iteration (reproducibility contract):
//   1. One draw → xform selection (pickXform)
//   2. Zero or more draws → variation calls that need rng (e.g. juliascope: one draw each)
//      — first for the chosen xform's variations, then for finalXform's variations
//   3. If result non-finite: two draws → point reseed (x = rng()*2-1, y = rng()*2-1)
//   4. If genome.symmetry > 1: one draw → rotation index
//
// Both `iterate` and `createChaosIterator` share the same core (`collectSamples`),
// so their RNG streams are byte-identical for the same (genome, seed).
// Batch boundaries in createChaosIterator never perturb the stream.

import { mulberry32 } from '../randomizer/seededRandom.js';
import { applyVariations } from './variations.js';
import type { FlameGenome, Xform } from '../app/preset.js';
import type { Rng } from './variations.js';

const WARMUP = 20;
// Forward-progress guard: after this many consecutive non-finite steps we emit the
// (already-reseeded, finite) point instead of looping forever. Protects against a
// pathological / crafted genome whose orbit never produces finite points.
const MAX_CONSECUTIVE_BAD = 1000;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function applyAffine(
  coefs: [number, number, number, number, number, number],
  x: number, y: number,
): [number, number] {
  // coefs = [a, b, c, d, e, f]
  // x' = a*x + b*y + c
  // y' = d*x + e*y + f
  return [
    coefs[0] * x + coefs[1] * y + coefs[2],
    coefs[3] * x + coefs[4] * y + coefs[5],
  ];
}

function buildWeightTable(xforms: Xform[]): number[] {
  const total = xforms.reduce((s, xf) => s + xf.weight, 0);
  let cum = 0;
  return xforms.map(xf => { cum += xf.weight / total; return cum; });
}

function pickXform(rng: Rng, table: number[]): number {
  const r = rng();
  for (let i = 0; i < table.length; i++) {
    if (r < table[i]) return i;
  }
  return table.length - 1;
}

function applyXformTransform(xf: Xform, x: number, y: number, rng: Rng): [number, number] {
  let [nx, ny] = applyAffine(xf.coefs, x, y);
  [nx, ny] = applyVariations(xf.variations, nx, ny, rng);
  if (xf.post) [nx, ny] = applyAffine(xf.post, nx, ny);
  return [nx, ny];
}

// ---------------------------------------------------------------------------
// Mutable per-iterator state
// ---------------------------------------------------------------------------

type IterState = {
  rng: Rng;
  genome: FlameGenome;
  weightTable: number[];
  x: number;
  y: number;
  c: number;
  warmedUp: boolean;
};

function createState(genome: FlameGenome, seed: number): IterState {
  const rng = mulberry32(seed);
  // Two draws for initial point position
  const x = rng() * 2 - 1;
  const y = rng() * 2 - 1;
  return { rng, genome, weightTable: buildWeightTable(genome.xforms), x, y, c: 0, warmedUp: false };
}

// Advance one step. Returns true if the new point is finite and should be emitted.
function step(state: IterState): boolean {
  const { rng, genome, weightTable } = state;

  // 1. Pick xform
  const idx = pickXform(rng, weightTable);
  const xf  = genome.xforms[idx];

  // 2. Apply chosen xform (pre-affine + variations + optional post-affine)
  let [nx, ny] = applyXformTransform(xf, state.x, state.y, rng);

  // 3. Apply finalXform (if present) — no color update
  if (genome.finalXform) {
    [nx, ny] = applyXformTransform(genome.finalXform, nx, ny, rng);
  }

  // 4. Blend color (before point update, so color is from the chosen xform)
  state.c = state.c * (1 - xf.colorSpeed) + xf.color * xf.colorSpeed;

  // 5. Non-finite guard: reseed point but keep RNG stream advancing
  if (!isFinite(nx) || !isFinite(ny)) {
    state.x = rng() * 2 - 1;
    state.y = rng() * 2 - 1;
    state.c = 0;
    return false;
  }

  // 6. Optional rotational symmetry: pick a random rotation index
  if (genome.symmetry && genome.symmetry > 1) {
    const k = Math.floor(rng() * genome.symmetry);
    if (k > 0) {
      const angle = (2 * Math.PI * k) / genome.symmetry;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const sx = ca * nx - sa * ny;
      const sy = sa * nx + ca * ny;
      nx = sx;
      ny = sy;
      state.c = k / (genome.symmetry - 1);
    }
  }

  state.x = nx;
  state.y = ny;
  return true;
}

// Collect exactly `n` finite samples into a Float32Array of (x, y, c) triples.
// Warm-up is performed exactly once on the first call (shared across batches).
function collectSamples(state: IterState, n: number): Float32Array {
  if (!state.warmedUp) {
    for (let i = 0; i < WARMUP; i++) step(state);
    state.warmedUp = true;
  }
  const out = new Float32Array(n * 3);
  let emitted = 0;
  let bad = 0;
  while (emitted < n) {
    const finite = step(state);
    // Force-emit after a long non-finite run. step()'s guard has already reseeded
    // (state.x, state.y) to finite values and advanced the shared RNG, so this stays
    // deterministic and batch-concat parity holds (bad is always 0 at batch boundaries,
    // since every emit resets it).
    if (finite || ++bad >= MAX_CONSECUTIVE_BAD) {
      const base = emitted * 3;
      out[base]     = state.x;
      out[base + 1] = state.y;
      out[base + 2] = state.c;
      emitted++;
      bad = 0;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// One-shot: produce all sampleCount (x, y, colorIndex) triples at once.
// Used by export + golden tests.
export function iterate(
  genome: FlameGenome,
  seed: number,
  sampleCount: number,
): Float32Array {
  return collectSamples(createState(genome, seed), sampleCount);
}

// Resumable iterator: each nextBatch(n) call extends the same RNG stream.
// concat(iter.nextBatch(a), iter.nextBatch(b)) is byte-identical to
// iterate(genome, seed, a + b) for any split.
export function createChaosIterator(
  genome: FlameGenome,
  seed: number,
): { nextBatch(n: number): Float32Array } {
  const state = createState(genome, seed);
  return {
    nextBatch(n: number): Float32Array {
      return collectSamples(state, n);
    },
  };
}
