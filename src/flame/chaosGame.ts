// Deterministic CPU chaos game for the fractal-flame renderer.
// Seeded only by `preset.seed` via mulberry32 — no Math.random / Date.now.
//
// RNG draw order per iteration (reproducibility contract):
//   1. One draw → xform selection. Transition weights are weight_j · chaos_i[j]
//      where i is the xform applied on the previous step (flam3 "xaos"); xforms
//      without a `chaos` row — and the first step / a step after a reseed — use
//      the plain weights.
//   2. Zero or more draws → the chosen xform's rng-consuming variations
//      (see the variations.ts header for per-variation draw counts)
//   3. If result non-finite: two draws → point reseed (x = rng()*2-1, y = rng()*2-1),
//      and the step ends
//   4. If genome.symmetry > 1: one draw → rotation index
//   5. Zero or more draws → finalXform's rng-consuming variations
//
// finalXform follows flam3 semantics (flame-v3): it transforms the *plotted*
// sample only; the orbit continues from the pre-final point. (flame-v2 fed the
// post-final point back into the orbit, which made finalXform just another
// composition step. No flame-v2 generator ever emitted a finalXform.)
//
// Both `iterate` and `createChaosIterator` share the same core (`collectSamples`),
// so their RNG streams are byte-identical for the same (genome, seed).
// Batch boundaries in createChaosIterator never perturb the stream.
//
// Hot-path note: the genome is compiled once into flat numeric records and the
// per-step loop allocates nothing (no tuples, no closures per variation) — the
// chaos game is the CPU bottleneck of flame rendering, and samples-per-second
// translates directly into image smoothness.

import { mulberry32 } from '../randomizer/seededRandom.js';
import { compileVariations, applyCompiled, VAR_OUT } from './variations.js';
import type { CompiledVariations, Rng } from './variations.js';
import type { FlameGenome, Xform } from '../app/preset.js';

const WARMUP = 20;
// Forward-progress guard: after this many consecutive non-finite steps we emit the
// (already-reseeded, finite) point instead of looping forever. Protects against a
// pathological / crafted genome whose orbit never produces finite points.
const MAX_CONSECUTIVE_BAD = 1000;
// Largest coordinate magnitude treated as finite. Samples are emitted as
// Float32 (max ≈ 3.4e38); anything at or beyond this bound — including NaN and
// ±Infinity — counts as non-finite.
const COORD_MAX = 1e30;

// ---------------------------------------------------------------------------
// Compiled genome
// ---------------------------------------------------------------------------

type CompiledXform = {
  // pre-affine: x' = a*x + b*y + c ; y' = d*x + e*y + f
  a: number; b: number; c: number; d: number; e: number; f: number;
  hasPost: boolean;
  pa: number; pb: number; pc: number; pd: number; pe: number; pf: number;
  vars: CompiledVariations;
  color: number;
  colorSpeed: number;
};

function compileXform(xf: Xform): CompiledXform {
  const p = xf.post;
  return {
    a: xf.coefs[0], b: xf.coefs[1], c: xf.coefs[2],
    d: xf.coefs[3], e: xf.coefs[4], f: xf.coefs[5],
    hasPost: p !== undefined,
    pa: p ? p[0] : 1, pb: p ? p[1] : 0, pc: p ? p[2] : 0,
    pd: p ? p[3] : 0, pe: p ? p[4] : 1, pf: p ? p[5] : 0,
    vars: compileVariations(xf.variations),
    color: xf.color,
    colorSpeed: xf.colorSpeed,
  };
}

// Cumulative weight table, built with the same accumulation order as flame-v2
// (cum += weight / total) so xform selection is bit-compatible.
function cumulative(weights: number[]): Float64Array {
  const total = weights.reduce((s, w) => s + w, 0);
  const table = new Float64Array(weights.length);
  let cum = 0;
  for (let i = 0; i < weights.length; i++) {
    cum += weights[i] / total;
    table[i] = cum;
  }
  return table;
}

// Selection tables. tables[n] (n = xform count) is the base table — plain
// weights — used for the first step and after a reseed. tables[i] is the table
// used when the *previous* step applied xform i: weight_j · chaos_i[j] (flam3
// "xaos"). Xforms without a `chaos` row share the base table, so a genome with
// no xaos behaves exactly as before. A row that zeroes every transition is
// ignored (base table) rather than deadlocking the orbit.
function buildTables(xforms: Xform[]): Float64Array[] {
  const weights = xforms.map(xf => xf.weight);
  const base    = cumulative(weights);
  const tables: Float64Array[] = [];
  for (const xf of xforms) {
    const row = xf.chaos;
    if (!row) { tables.push(base); continue; }
    const w = weights.map((wj, j) => wj * Math.max(0, row[j] ?? 1));
    tables.push(w.some(v => v > 0) ? cumulative(w) : base);
  }
  tables.push(base);
  return tables;
}

// ---------------------------------------------------------------------------
// Mutable per-iterator state
// ---------------------------------------------------------------------------

type IterState = {
  rng: Rng;
  xforms: CompiledXform[];
  final: CompiledXform | null;
  tables: Float64Array[];   // per previous xform; last entry = base table
  prev: number;             // index of the xform applied last step (xforms.length = none)
  symmetry: number;
  x: number;   // orbit point (pre-final)
  y: number;
  px: number;  // plotted point (post-final; equals the orbit point without a finalXform)
  py: number;
  c: number;
  warmedUp: boolean;
};

function createState(genome: FlameGenome, seed: number): IterState {
  const rng = mulberry32(seed);
  // Two draws for initial point position
  const x = rng() * 2 - 1;
  const y = rng() * 2 - 1;
  return {
    rng,
    xforms: genome.xforms.map(compileXform),
    final: genome.finalXform ? compileXform(genome.finalXform) : null,
    tables: buildTables(genome.xforms),
    prev: genome.xforms.length,
    symmetry: genome.symmetry && genome.symmetry > 1 ? genome.symmetry : 1,
    x, y, px: x, py: y, c: 0, warmedUp: false,
  };
}

// Advance one step. Returns true if the new point is finite and should be emitted.
function step(state: IterState): boolean {
  const rng   = state.rng;
  const table = state.tables[state.prev];

  // 1. Pick xform (transition weights depend on the previous xform — xaos)
  const r = rng();
  let idx = table.length - 1;
  for (let i = 0; i < table.length; i++) {
    if (r < table[i]) { idx = i; break; }
  }
  const xf = state.xforms[idx];
  state.prev = idx;

  // 2. Apply chosen xform (pre-affine + variations + optional post-affine)
  const x = state.x;
  const y = state.y;
  applyCompiled(xf.vars, xf.a * x + xf.b * y + xf.c, xf.d * x + xf.e * y + xf.f, rng);
  let nx = VAR_OUT.x;
  let ny = VAR_OUT.y;
  if (xf.hasPost) {
    const px = xf.pa * nx + xf.pb * ny + xf.pc;
    const py = xf.pd * nx + xf.pe * ny + xf.pf;
    nx = px; ny = py;
  }

  // 3. Blend color (before point update, so color is from the chosen xform)
  state.c = state.c * (1 - xf.colorSpeed) + xf.color * xf.colorSpeed;

  // 4. Non-finite guard: reseed point but keep RNG stream advancing.
  //    "Finite" means representable in the Float32 sample buffer — a double like
  //    1e200 would silently become Infinity on output.
  if (!(Math.abs(nx) < COORD_MAX && Math.abs(ny) < COORD_MAX)) {
    state.x = rng() * 2 - 1;
    state.y = rng() * 2 - 1;
    state.c = 0;
    state.prev = state.xforms.length;   // fresh point → base selection table
    return false;
  }

  // 5. Optional rotational symmetry: pick a random rotation index
  const sym = state.symmetry;
  if (sym > 1) {
    const k = Math.floor(rng() * sym);
    if (k > 0) {
      const angle = (2 * Math.PI * k) / sym;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const sx = ca * nx - sa * ny;
      const sy = sa * nx + ca * ny;
      nx = sx;
      ny = sy;
      state.c = k / (sym - 1);
    }
  }

  // The orbit continues from the pre-final point (flam3 semantics).
  state.x = nx;
  state.y = ny;

  // 6. finalXform (if present) shapes the *plotted* point only — it is a lens
  //    over the whole attractor, not part of the iterated system. No color update.
  const fin = state.final;
  if (fin !== null) {
    applyCompiled(fin.vars, fin.a * nx + fin.b * ny + fin.c, fin.d * nx + fin.e * ny + fin.f, rng);
    nx = VAR_OUT.x;
    ny = VAR_OUT.y;
    if (fin.hasPost) {
      const px = fin.pa * nx + fin.pb * ny + fin.pc;
      const py = fin.pd * nx + fin.pe * ny + fin.pf;
      nx = px; ny = py;
    }
    // A non-finite plotted point is skipped; the (finite) orbit is left alone.
    if (!(Math.abs(nx) < COORD_MAX && Math.abs(ny) < COORD_MAX)) return false;
  }

  state.px = nx;
  state.py = ny;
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
    // since every emit resets it). The forced sample is the finite orbit point.
    if (finite || ++bad >= MAX_CONSECUTIVE_BAD) {
      const base = emitted * 3;
      out[base]     = finite ? state.px : state.x;
      out[base + 1] = finite ? state.py : state.y;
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
