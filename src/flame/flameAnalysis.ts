// Image-space analysis of a flame genome from a small chaos-game probe:
// composition scoring, auto-framing, and auto-exposure. Pure functions of the
// probe samples — no rng, no GL, no time — so everything derived here is a
// deterministic function of (genome, seed).
//
// Why image-space: flame-v2 scored genomes by orbit bounding-box occupancy and
// framed the 5–95 % box at a fixed margin. That selects "fills its bbox" (blobs)
// and frames every attractor as a small object floating on black. The reference
// backgrounds are *compositions*: the structure runs off the frame edges, covers
// most of it, and has clear tonal range. These helpers measure those properties
// directly on a coarse histogram of the framed image.

import { K1_SCALE, FLAME_REF_WIDTH, FLAME_REF_HEIGHT } from './tonemapConstants.js';

export type FlameView = { zoom: number; center: [number, number]; rotation: number };

export type Composition = {
  view:  FlameView;
  score: number;          // higher is better; 0 = unusable
  coverage: number;       // fraction of frame cells that are lit
  inFrame: number;        // fraction of probe samples that land in the frame
  concentration: number;  // share of in-frame samples held by the densest 1 % of cells
  structure: number;      // mean log-density gradient between neighbouring cells
  detail: number;         // fine-scale density contrast beyond sampling noise (0 = fog)
  coherence: number;      // orientedness of density gradients (dust ≲ 0.4, lines ≳ 0.6)
};

// The measurements a window is judged on. `balance` is the lit share of the
// emptiest frame quadrant (0 = one quadrant empty, 1 = all four full).
export type CompositionMetrics = Omit<Composition, 'view' | 'score'> & { balance: number };

// A style may judge windows by its own standard (a nebula wants wall-to-wall
// cloud, which the default score reads as fog). Must be a pure function.
export type CompositionScorer = (m: CompositionMetrics) => number;

// Coherence calibration (see scoreWindow): at or below DUST the image reads as
// fog/fractal dust; at or above LINE it reads as drawn filaments and rims.
const COHERENCE_DUST = 0.38;
const COHERENCE_LINE = 0.62;

const ASPECT = FLAME_REF_WIDTH / FLAME_REF_HEIGHT;

// Composition grid (coarse on purpose: a probe is ~10⁴–10⁵ samples). The probe
// is binned on a FINE_K× finer grid first; the fine grid measures detail, the
// pooled grid everything else.
const GRID_W = 64;
const GRID_H = 36;
const FINE_K = 2;
const FINE_W = GRID_W * FINE_K;
const FINE_H = GRID_H * FINE_K;
// Detail is measured inside blocks of BLOCK×BLOCK fine cells.
const BLOCK = 4;

// Window sizes tried per genome. Two families:
//   FIT_CROPS — fractions of the robust (2–98 %) bounding box: 1 = the whole
//               attractor fits the frame, smaller crops into it.
//   IQR_SCALES — multiples of the interquartile half-range around the density
//               median: follows the *mass*, so heavy-tailed attractors (anything
//               with an inversion in it) are framed on their core rather than
//               on the far-flung tails.
const FIT_CROPS  = [1.0, 0.72] as const;
const IQR_SCALES = [1.6, 2.3, 3.2, 4.4] as const;

function percentile(sorted: Float32Array, p: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[i];
}

// Score one candidate window over the rotated probe points.
function scoreWindow(
  qx: Float32Array, qy: Float32Array, n: number,
  cx: number, cy: number, halfH: number,
  scorer?: CompositionScorer,
): Omit<Composition, 'view'> {
  const halfW = halfH * ASPECT;
  const fine  = new Float32Array(FINE_W * FINE_H);
  let inside  = 0;
  for (let i = 0; i < n; i++) {
    const u = (qx[i] - cx) / halfW;   // [-1, 1] across the frame
    const v = (qy[i] - cy) / halfH;
    if (u <= -1 || u >= 1 || v <= -1 || v >= 1) continue;
    const gx = Math.min(FINE_W - 1, Math.floor((u * 0.5 + 0.5) * FINE_W));
    const gy = Math.min(FINE_H - 1, Math.floor((v * 0.5 + 0.5) * FINE_H));
    fine[gy * FINE_W + gx]++;
    inside++;
  }
  const cells   = GRID_W * GRID_H;
  const inFrame = inside / n;
  if (inside < n * 0.05) {
    return { score: 0, coverage: 0, inFrame, concentration: 1, structure: 0, detail: 0, coherence: 0 };
  }

  // Pool FINE_K×FINE_K → the composition grid.
  const grid = new Float32Array(cells);
  for (let y = 0; y < FINE_H; y++) {
    const gy = Math.floor(y / FINE_K) * GRID_W;
    for (let x = 0; x < FINE_W; x++) grid[gy + Math.floor(x / FINE_K)] += fine[y * FINE_W + x];
  }

  // Detail: variance of the fine cells inside each block, minus the variance
  // pure sampling noise would give (Poisson: var = mean), relative to mean².
  // Fog → 0; a sheet with striations → ~0.4; a hairline crossing a block → >1.
  let detailSum = 0;
  let detailW   = 0;
  for (let by = 0; by < FINE_H; by += BLOCK) {
    for (let bx = 0; bx < FINE_W; bx += BLOCK) {
      let sum = 0;
      let sq  = 0;
      for (let y = by; y < by + BLOCK; y++) {
        for (let x = bx; x < bx + BLOCK; x++) {
          const f = fine[y * FINE_W + x];
          sum += f; sq += f * f;
        }
      }
      const m = sum / (BLOCK * BLOCK);
      if (m < 1.5) continue;                       // too few samples to judge
      const variance = sq / (BLOCK * BLOCK) - m * m;
      detailSum += Math.max(0, variance - m) / (m * m) * sum;
      detailW   += sum;
    }
  }
  const detail = detailW > 0 ? Math.sqrt(detailSum / detailW) : 0;

  // Coverage: cells holding at least a trace of density.
  let lit = 0;
  for (let i = 0; i < cells; i++) if (grid[i] >= 2) lit++;
  const coverage = lit / cells;

  // Concentration: how much of the image is a few saturated cells (collapsed
  // attractors, fixed-point "beads").
  const sorted = Float32Array.from(grid).sort();
  let top = 0;
  const topN = Math.max(1, Math.round(cells * 0.01));
  for (let i = cells - topN; i < cells; i++) top += sorted[i];
  const concentration = top / inside;

  // Structure: mean absolute log-density step between neighbours. Flat fog and
  // empty frames score low; strands, rims and folds score high.
  let grad = 0;
  let gradN = 0;
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const l = Math.log1p(grid[y * GRID_W + x]);
      if (x + 1 < GRID_W) { grad += Math.abs(l - Math.log1p(grid[y * GRID_W + x + 1])); gradN++; }
      if (y + 1 < GRID_H) { grad += Math.abs(l - Math.log1p(grid[(y + 1) * GRID_W + x])); gradN++; }
    }
  }
  const structure = grad / gradN;

  // Coherence: are the density gradients *oriented* (filaments, rims, folds) or
  // isotropic (fractal dust, fog, sampling noise)? Structure-tensor coherence of
  // the log-density, averaged over 5×5 neighbourhoods and weighted by gradient
  // energy. ≲0.4 = dust; ≳0.6 = drawn lines.
  const logGrid = new Float32Array(cells);
  for (let i = 0; i < cells; i++) logGrid[i] = Math.log1p(grid[i]);
  const jxx = new Float32Array(cells);
  const jyy = new Float32Array(cells);
  const jxy = new Float32Array(cells);
  for (let y = 1; y < GRID_H - 1; y++) {
    for (let x = 1; x < GRID_W - 1; x++) {
      const i  = y * GRID_W + x;
      const gx = logGrid[i + 1] - logGrid[i - 1];
      const gy = logGrid[i + GRID_W] - logGrid[i - GRID_W];
      jxx[i] = gx * gx; jyy[i] = gy * gy; jxy[i] = gx * gy;
    }
  }
  let cohSum = 0;
  let cohW   = 0;
  const WIN = 2;
  for (let y = WIN; y < GRID_H - WIN; y += 2) {
    for (let x = WIN; x < GRID_W - WIN; x += 2) {
      let a = 0, b = 0, c = 0;
      for (let dy = -WIN; dy <= WIN; dy++) {
        for (let dx = -WIN; dx <= WIN; dx++) {
          const i = (y + dy) * GRID_W + (x + dx);
          a += jxx[i]; b += jyy[i]; c += jxy[i];
        }
      }
      const energy = a + b;
      if (energy <= 1e-6) continue;
      cohSum += Math.sqrt((a - b) * (a - b) + 4 * c * c);
      cohW   += energy;
    }
  }
  const coherence = cohW > 0 ? cohSum / cohW : 0;

  // Balance: is the density spread over the frame, or piled in one quadrant?
  const quad = [0, 0, 0, 0];
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      if (grid[y * GRID_W + x] >= 2) quad[(y < GRID_H / 2 ? 0 : 2) + (x < GRID_W / 2 ? 0 : 1)]++;
    }
  }
  const quadCells = cells / 4;
  const minQuad   = Math.min(quad[0], quad[1], quad[2], quad[3]) / quadCells;

  // Coverage sweet spot ≈ 0.45–0.9 (structure against some black, not a
  // floating speck and not wall-to-wall fog).
  const covTerm =
    coverage < 0.45 ? coverage / 0.45 :
    coverage > 0.9  ? Math.max(0.3, 1 - (coverage - 0.9) * 4) : 1;
  const concTerm    = concentration > 0.35 ? Math.max(0, 1 - (concentration - 0.35) / 0.4) : 1;
  const structTerm  = Math.min(1, structure / 0.55);
  const frameTerm   = Math.min(1, inFrame / 0.45);
  const balanceTerm = 0.6 + 0.4 * Math.min(1, minQuad / 0.25);
  const detailTerm  = 0.25 + 0.75 * Math.min(1, detail / 0.8);
  const cohTerm     = 0.2 + 0.8 * Math.min(1, Math.max(0, coherence - COHERENCE_DUST) / (COHERENCE_LINE - COHERENCE_DUST));

  const metrics = { coverage, inFrame, concentration, structure, detail, coherence, balance: minQuad };
  const score = scorer
    ? scorer(metrics)
    : covTerm * concTerm * (0.35 + 0.65 * structTerm) * frameTerm * balanceTerm * detailTerm * cohTerm;
  return { score, coverage, inFrame, concentration, structure, detail, coherence };
}

// Find the best 16:9 composition for a probe (triples of x, y, colour).
// `rotation` is the desired view rotation (radians); it is baked into the
// framing so the returned view centres correctly once rotated. `scorer`
// replaces the default window score (the measurements are unchanged).
// Returns null when the probe is degenerate (collapsed or unbounded).
export function composeView(
  samples: Float32Array, rotation: number, scorer?: CompositionScorer,
): Composition | null {
  const n = Math.floor(samples.length / 3);
  if (n < 1000) return null;

  // Rotate into screen-aligned coordinates: q = R(−θ)·p (matches flameAccum.vert).
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  const qx = new Float32Array(n);
  const qy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = samples[i * 3];
    const y = samples[i * 3 + 1];
    qx[i] =  cosR * x + sinR * y;
    qy[i] = -sinR * x + cosR * y;
  }

  const sx = Float32Array.from(qx).sort();
  const sy = Float32Array.from(qy).sort();
  const x0 = percentile(sx, 0.02), x1 = percentile(sx, 0.98);
  const y0 = percentile(sy, 0.02), y1 = percentile(sy, 0.98);
  const w  = x1 - x0;
  const h  = y1 - y0;
  if (!(w > 1e-4) || !(h > 1e-4) || !isFinite(w) || !isFinite(h)) return null;   // collapsed
  if (Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) > 1e4) return null;  // unbounded

  const bx = (x0 + x1) / 2;
  const by = (y0 + y1) / 2;
  const mx = percentile(sx, 0.5);   // density median — where the mass is
  const my = percentile(sy, 0.5);

  // Half-height that fits the robust box into the frame at crop = 1.
  const fitHalfH = Math.max(h / 2, w / (2 * ASPECT));
  // Half-height of the interquartile core.
  const iqrHalfH = Math.max(
    (percentile(sy, 0.75) - percentile(sy, 0.25)) / 2,
    (percentile(sx, 0.75) - percentile(sx, 0.25)) / (2 * ASPECT),
    fitHalfH * 0.02,
  );

  // [halfH, lean]: lean 0 = centre on the box, 1 = centre on the density median.
  const windows: Array<[number, number]> = [];
  for (const crop of FIT_CROPS)   windows.push([fitHalfH * crop, crop === 1 ? 0 : 0.6]);
  for (const k of IQR_SCALES)     windows.push([Math.min(iqrHalfH * k, fitHalfH), 0.85]);

  let best: Composition | null = null;
  for (const [halfH, lean] of windows) {
    const cx = bx + (mx - bx) * lean;
    const cy = by + (my - by) * lean;
    const s  = scoreWindow(qx, qy, n, cx, cy, halfH, scorer);
    if (!best || s.score > best.score) {
      best = {
        ...s,
        view: {
          zoom: 1 / halfH,
          // Back to IFS space: c = R(θ)·cq
          center: [cosR * cx - sinR * cy, sinR * cx + cosR * cy],
          rotation,
        },
      };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Auto-exposure
// ---------------------------------------------------------------------------

// Bin the probe into a (gw × gh) histogram of the framed view and return the
// relative densities ρ = count / (samples-per-cell) of the lit cells, sorted.
function litDensities(
  samples: Float32Array, n: number, view: FlameView, gw: number, gh: number, minCount: number,
): Float32Array {
  const cosR  = Math.cos(view.rotation);
  const sinR  = Math.sin(view.rotation);
  const grid  = new Float32Array(gw * gh);
  const zx    = view.zoom / ASPECT;
  for (let i = 0; i < n; i++) {
    const dx = samples[i * 3]     - view.center[0];
    const dy = samples[i * 3 + 1] - view.center[1];
    const u  = ( cosR * dx + sinR * dy) * zx;
    const v  = (-sinR * dx + cosR * dy) * view.zoom;
    if (u <= -1 || u >= 1 || v <= -1 || v >= 1) continue;
    grid[Math.min(gh - 1, Math.floor((v * 0.5 + 0.5) * gh)) * gw +
         Math.min(gw - 1, Math.floor((u * 0.5 + 0.5) * gw))]++;
  }
  // spp counts every sample, on screen or not — same convention as the renderer.
  const spp = n / (gw * gh);
  const out: number[] = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] >= minCount) out.push(grid[i] / spp);
  return Float32Array.from(out).sort();
}

export type Exposure = { brightness: number; rho: number; lineness: number };

// Choose genome.brightness so the `pct` percentile of lit-pixel density maps to
// display level `target` under the flame tonemap:
//   L = (k1 · ln(1 + ρ))^(1/gamma),  k1 = brightness · K1_SCALE
//
// ρ is resolution dependent: a sheet has the same relative density at any
// pixel size, a hairline's relative density grows linearly with resolution.
// The probe is binned at two resolutions and the growth between them is
// extrapolated to the reference canvas width, so strand-like flames are not
// over-exposed when rendered at full size.
export function autoExposure(
  samples: Float32Array, view: FlameView, gamma: number,
  target: number, pct: number,
): Exposure {
  const n = Math.floor(samples.length / 3);
  const COARSE_W = 128, COARSE_H = 72, FINE_W = 256, FINE_H = 144;
  const coarse = litDensities(samples, n, view, COARSE_W, COARSE_H, 4);
  const fine   = litDensities(samples, n, view, FINE_W,   FINE_H,   4);
  if (coarse.length < 8 || fine.length < 8) return { brightness: 4, rho: 1, lineness: 0 };

  const rc = Math.max(percentile(coarse, pct), 1e-3);
  const rf = Math.max(percentile(fine,   pct), 1e-3);
  // Growth per resolution doubling: 1 = sheet, 2 = line.
  const growth   = Math.min(2, Math.max(1, rf / rc));
  const lineness = Math.log2(growth);
  const rho      = rf * Math.pow(growth, Math.log2(FLAME_REF_WIDTH / FINE_W));

  const k1 = Math.pow(target, gamma) / Math.log(1 + rho);
  return { brightness: k1 / K1_SCALE, rho, lineness };
}
