// "Generate Fractal": a seeded escape-time generator that *looks before it leaps*.
//
// randomizePreset (ranges.ts) draws a view from fixed boxes and hopes; roughly a
// third of its images are solid interior, featureless exterior, or per-pixel
// colour noise. This generator instead works in named *styles* — each a region of
// the Mandelbrot/Julia search space known to hold a particular kind of picture —
// proposes several views of the chosen style, evaluates each on a small CPU probe
// with the same maths as fractal.frag (escape count *and* distance estimate),
// scores them, and keeps the best. Iteration budget and palette density come from
// what the probe actually saw.
//
// Every generated preset turns on the shader's boundary treatment
// (`color.edgeWidth`) and seamless palette (`color.paletteWrap: 'mirror'`): without
// them the band next to the set is per-pixel noise and non-periodic palettes draw
// a hard contour at every wrap. See core/coloring.glsl.
//
// Pure module (AD-9): no DOM/GL. Deterministic in `seed` (one mulberry32 stream,
// fixed draw order: style → candidates → look). Changing the draw order
// regenerates every seed's image.

import type { FractalPreset, PaletteName } from '../app/preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';
import { PALETTES } from '../shaders/palettes.js';
import { mulberry32 } from './seededRandom.js';
import { JULIA_SEED_POINTS } from './ranges.js';

type Rng = () => number;
type Vec2 = [number, number];

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export const FRACTAL_STYLES = ['coast', 'spirals', 'islands', 'julia'] as const;
export type FractalStyle = typeof FRACTAL_STYLES[number];

export const FRACTAL_STYLE_INFO: Record<FractalStyle, { label: string; hint: string }> = {
  coast:   { label: 'Coastline', hint: 'The shore of the Mandelbrot set, combed with field lines' },
  spirals: { label: 'Spirals',   hint: 'Deep zoom into the valleys: spiral arms and seahorse tails' },
  islands: { label: 'Islands',   hint: 'A miniature Mandelbrot set in its halo of filaments' },
  julia:   { label: 'Julia',     hint: 'A whole Julia set: dragons, rabbits and dendrites' },
};

export type FractalGenerateOptions = {
  /** Exactly this style. Wins over `styles`. */
  style?: FractalStyle;
  /** The styles the seed may draw from. Absent or empty = all. Unknown ids are ignored. */
  styles?: readonly FractalStyle[];
};

// Relative odds of each style when the seed chooses. Every shipped style is in
// the default draw, and none is rare: the weights stay within 2× of each other.
export const FRACTAL_STYLE_WEIGHTS: Record<FractalStyle, number> = {
  coast: 1.0, spirals: 1.3, islands: 0.9, julia: 1.2,
};
const STYLE_WEIGHTS = FRACTAL_STYLE_WEIGHTS;

// ---------------------------------------------------------------------------
// Probe — the CPU twin of fractal.frag
// ---------------------------------------------------------------------------

// Probe grid (16:9). 80×45 resolves composition, not detail.
const PROBE_W = 80;
const PROBE_H = 45;
const PROBE_ASPECT = 16 / 9;
// Above the highest escape count scoreView accepts (0.75 × ITER_MAX), so the probe
// can tell a slow lit point from an interior one.
const PROBE_MAX_ITER = 1200;
// The shader's bailout (DEFAULT_PRESET.fractal.bailout = 256), squared.
const BAILOUT2 = DEFAULT_PRESET.fractal.bailout * DEFAULT_PRESET.fractal.bailout;
// Image height the boundary line width is expressed against (coloring.glsl).
const REF_LINES = 1080;

/** Subtle boundary hairline every generated preset uses, in 1/1080ths of the image height. */
export const EDGE_WIDTH = 0.25;

// Boundary-proximity width (in 1/1080ths of image height) used by the coarse 80x45
// composition probe to detect thin boundary filaments and valleys. Kept wider than
// the rendered hairline so composition scoring still sees thin Julia/spiral boundaries.
const PROBE_BOUNDARY_WIDTH = 1.6;
const EDGE_DARK_REACH = 1.5;

const ITER_MIN = 160;
const ITER_MAX = 1500;
// Above this the fragment shader's 32-bit coordinates quantise visibly at 4K.
const ZOOM_MAX = 2500;

const CANDIDATES = 10;
const MAX_PROPOSALS = 40;
const BOUNDARY_TRIES = 400;
// Iteration cap of the slow-point search (its callers ask for at most 300).
const SLOW_POINT_ITER = 400;

const uniform = (rng: Rng, lo: number, hi: number): number => lo + rng() * (hi - lo);
const logUniform = (rng: Rng, lo: number, hi: number): number =>
  Math.exp(uniform(rng, Math.log(lo), Math.log(hi)));
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];

/** True inside the main cardioid or the period-2 bulb (closed forms; saves the full loop). */
function inMainBody(x: number, y: number): boolean {
  const xm = x - 0.25;
  const q = xm * xm + y * y;
  if (q * (q + xm) <= 0.25 * y * y) return true;
  const xp = x + 1;
  return xp * xp + y * y <= 0.0625;
}

/** Escape count and distance estimate for one point, as fractal.frag computes them. */
export type Escape = {
  /** Continuous escape count (`i − log2(log2(|z|²)) + 4`), or −1 if the point never escapes. */
  count: number;
  /** Lower bound on the distance to the set, in plane units. 0 for interior points. */
  de: number;
};

export function escapeDe(x: number, y: number, julia: Vec2 | null, maxIter: number): Escape {
  if (!julia && inMainBody(x, y)) return { count: -1, de: 0 };
  let zx = julia ? x : 0, zy = julia ? y : 0;
  const cx = julia ? julia[0] : x, cy = julia ? julia[1] : y;
  let dx = julia ? 1 : 0, dy = 0;
  const add = julia ? 0 : 1;
  let big = false;
  for (let i = 0; i < maxIter; i++) {
    if (!big) {
      const ndx = 2 * (zx * dx - zy * dy) + add;
      dy = 2 * (zx * dy + zy * dx);
      dx = ndx;
      if (Math.abs(dx) + Math.abs(dy) > 1e18) big = true;   // DZ_LIMIT in core/stripes.glsl
    }
    const nx = zx * zx - zy * zy + cx;
    zy = 2 * zx * zy + cy;
    zx = nx;
    const r2 = zx * zx + zy * zy;
    if (r2 > BAILOUT2) {
      const r = Math.sqrt(r2);
      return {
        count: i - Math.log2(Math.log2(r2)) + 4,
        de: big ? 0 : (0.5 * Math.log(r) * r) / Math.max(Math.hypot(dx, dy), 1e-300),
      };
    }
  }
  return { count: -1, de: 0 };
}

/**
 * Continuous escape count for one point — the value fractal.frag feeds the palette.
 * Returns −1 for points that never escape. For Mandelbrot pass `julia = null`.
 */
export function smoothEscape(x: number, y: number, julia: Vec2 | null, maxIter: number): number {
  return escapeDe(x, y, julia, maxIter).count;
}

export type ViewProbe = {
  /** Fraction of probe points that never escape (the set's interior). */
  interior: number;
  /** Fraction that escape but lie inside the boundary line — drawn in the interior colour. */
  edge: number;
  /** 10th / 50th / 90th / 99th percentile of the escape count over the *lit* points. */
  p10: number; p50: number; p90: number; p99: number;
  /** Highest escape count among the lit points: the iteration budget must exceed it. */
  maxCount: number;
  /** Escape counts on the grid, row-major; −1 = dark (interior or inside the line). */
  grid: Float32Array;
};

/** Evaluate a view on the probe grid, using fractal.frag's screen → plane mapping. */
export function probeView(
  julia: Vec2 | null, center: Vec2, zoom: number, rotation: number,
): ViewProbe {
  const grid = new Float32Array(PROBE_W * PROBE_H);
  const lit: number[] = [];
  const cosR = Math.cos(rotation), sinR = Math.sin(rotation);
  // Coarse boundary-proximity threshold so the 80x45 composition probe detects thin
  // filaments and valleys even though the rendered edge line is a delicate hairline.
  const line = (PROBE_BOUNDARY_WIDTH * EDGE_DARK_REACH * 2) / (zoom * REF_LINES);   // plane units
  let interior = 0, edge = 0, maxCount = 0;

  for (let j = 0; j < PROBE_H; j++) {
    const ny = ((j + 0.5) / PROBE_H) * 2 - 1;
    for (let i = 0; i < PROBE_W; i++) {
      const nx = (((i + 0.5) / PROBE_W) * 2 - 1) * PROBE_ASPECT;
      const rx = nx * cosR - ny * sinR;
      const ry = nx * sinR + ny * cosR;
      const e = escapeDe(rx / zoom + center[0], ry / zoom + center[1], julia, PROBE_MAX_ITER);
      let v = -1;
      if (e.count < 0) interior++;
      else if (e.de < line) edge++;
      else {
        v = e.count;
        lit.push(v);
        if (v > maxCount) maxCount = v;
      }
      grid[j * PROBE_W + i] = v;
    }
  }

  lit.sort((a, b) => a - b);
  const pct = (q: number): number =>
    lit.length ? lit[Math.min(lit.length - 1, Math.floor(q * lit.length))] : 0;

  return {
    interior: interior / grid.length,
    edge: edge / grid.length,
    p10: pct(0.10), p50: pct(0.50), p90: pct(0.90), p99: pct(0.99),
    maxCount, grid,
  };
}

/**
 * Palette density (`color.gradientScale`) that spreads `cycles` passes of the
 * palette across the bulk of the visible escape counts.
 */
export function paletteDensity(probe: ViewProbe, cycles: number): number {
  const span = Math.max(probe.p90 - probe.p10, 4);
  return Math.min(0.5, Math.max(0.004, cycles / span));
}

// Dark share (interior + boundary line) a style is happy with: [min, ideal lo, ideal hi, max].
type DarkBand = readonly [number, number, number, number];
const DEFAULT_DARK: DarkBand = [0, 0.06, 0.34, 0.6];

/**
 * Composition score in [0, 1] for a probed view coloured at `scale`. Rewards a
 * balance of dark (set + boundary line) and lit area, a wide spread of escape
 * counts, boundary that reaches across the frame, and colour structure at
 * composition scale; rejects solid dark, flat exterior, and views that need more
 * iterations than the renderer will spend.
 */
export function scoreView(probe: ViewProbe, scale: number, darkBand: DarkBand = DEFAULT_DARK): number {
  const dark = probe.interior + probe.edge;
  const [dMin, dLo, dHi, dMax] = darkBand;
  if (dark > dMax || dark < dMin) return 0;
  const span = probe.p90 - probe.p10;
  if (span < 2.5) return 0;                           // featureless exterior
  if (probe.maxCount > ITER_MAX * 0.75) return 0;     // lit points the shader could not resolve

  const darkScore = dark < dLo
    ? 0.55 + 0.45 * (dLo > 0 ? dark / dLo : 1)
    : dark <= dHi ? 1 : Math.max(0, 1 - (dark - dHi) / Math.max(dMax - dHi, 1e-6));

  const spreadScore = Math.min(1, span / 20);

  // A frame that is mostly boundary line is a tangle too fine to draw.
  const tangle = Math.max(0, 1 - Math.max(0, probe.edge - 0.22) / 0.25);

  // Structure at composition scale: neighbouring probe cells that differ visibly
  // (dark against lit, or colour phase apart by > 4% of a palette pass).
  let pairs = 0, varied = 0;
  for (let j = 0; j < PROBE_H; j++) {
    for (let i = 0; i + 1 < PROBE_W; i++) {
      const a = probe.grid[j * PROBE_W + i], b = probe.grid[j * PROBE_W + i + 1];
      pairs++;
      if ((a < 0) !== (b < 0)) { varied++; continue; }
      if (a < 0) continue;
      if (Math.abs(a - b) * scale > 0.04) varied++;
    }
  }
  const structureScore = Math.min(1, (varied / Math.max(pairs, 1)) / 0.4);

  // Reach: how many of a 4×3 grid of blocks hold both dark and lit cells — a
  // boundary crossing the frame, not huddled in one corner.
  const BX = 4, BY = 3;
  let mixed = 0;
  for (let by = 0; by < BY; by++) {
    for (let bx = 0; bx < BX; bx++) {
      let d = 0, l = 0;
      for (let j = Math.floor((by * PROBE_H) / BY); j < Math.floor(((by + 1) * PROBE_H) / BY); j++) {
        for (let i = Math.floor((bx * PROBE_W) / BX); i < Math.floor(((bx + 1) * PROBE_W) / BX); i++) {
          if (probe.grid[j * PROBE_W + i] < 0) d++; else l++;
        }
      }
      if (d > 2 && l > 2) mixed++;
    }
  }
  const reachScore = Math.min(1, mixed / 7);

  return tangle * (0.24 * darkScore + 0.18 * spreadScore + 0.30 * structureScore + 0.28 * reachScore);
}

// ---------------------------------------------------------------------------
// Where to look
// ---------------------------------------------------------------------------

/** A point just outside the Mandelbrot set (it escapes, but slowly), drawn from `box`. */
function slowPoint(rng: Rng, minIter: number, box: (rng: Rng) => Vec2, fallback: Vec2): Vec2 {
  for (let t = 0; t < BOUNDARY_TRIES; t++) {
    const c = box(rng);
    if (smoothEscape(c[0], c[1], null, SLOW_POINT_ITER) >= minIter) return c;
  }
  return fallback;
}

const WHOLE_SET = (rng: Rng): Vec2 => [uniform(rng, -2.0, 0.55), uniform(rng, -1.15, 1.15)];
const SEAHORSE: Vec2 = [-0.745, 0.113];

// Valleys between the main cardioid (or the period-2 disc) and an attached bulb:
// the tangent point, the outward normal there, and how far along the shore to look.
type Valley = { at: Vec2; normal: Vec2; reach: number; weight: number };
const VALLEYS: readonly Valley[] = (() => {
  const out: Valley[] = [];
  // Main cardioid c(θ) = e^{iθ}/2 − e^{2iθ}/4; bulb p/q touches at θ = 2πp/q.
  const cardioid = (p: number, q: number, weight: number, reach: number): void => {
    const th = (2 * Math.PI * p) / q;
    const at: Vec2 = [Math.cos(th) / 2 - Math.cos(2 * th) / 4, Math.sin(th) / 2 - Math.sin(2 * th) / 4];
    // Tangent c'(θ) = i(e^{iθ} − e^{2iθ})/2; the outward normal is the tangent turned −90°.
    const tx = (-Math.sin(th) + Math.sin(2 * th)) / 2, ty = (Math.cos(th) - Math.cos(2 * th)) / 2;
    const len = Math.hypot(tx, ty) || 1;
    out.push({ at, normal: [ty / len, -tx / len], reach, weight });
  };
  cardioid(1, 2, 3.0, 0.16);                      // seahorse valley (−0.75)
  cardioid(1, 3, 1.4, 0.10); cardioid(2, 3, 1.4, 0.10);
  cardioid(1, 4, 0.9, 0.07); cardioid(3, 4, 0.9, 0.07);
  cardioid(1, 5, 0.6, 0.05); cardioid(4, 5, 0.6, 0.05);
  cardioid(2, 5, 0.6, 0.05); cardioid(3, 5, 0.6, 0.05);
  // Elephant valley: the cusp at 0.25, opening along +x.
  out.push({ at: [0.25, 0], normal: [1, 0], reach: 0.14, weight: 2.2 });
  // Period-2 disc (centre −1, radius ¼): its own period-doubling and period-3 valleys.
  out.push({ at: [-1.25, 0], normal: [-1, 0], reach: 0.05, weight: 0.8 });
  out.push({ at: [-1.125, 0.2165], normal: [-0.5, 0.866], reach: 0.035, weight: 0.5 });
  out.push({ at: [-1.125, -0.2165], normal: [-0.5, -0.866], reach: 0.035, weight: 0.5 });
  return out;
})();

function pickWeighted<T>(u: number, items: ReadonlyArray<readonly [T, number]>): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let acc = 0;
  for (const [item, w] of items) {
    acc += w / total;
    if (u < acc) return item;
  }
  return items[items.length - 1][0];
}

/**
 * Nucleus (centre) and size of the miniature Mandelbrot set nearest to `c0` whose
 * period is the one `c0`'s critical orbit comes closest to closing at. Newton's
 * method on z_p(c) = 0, then the standard size estimate 1 / (β·λ²). Null if the
 * search does not settle on a nucleus of that exact period.
 */
export function findIsland(c0: Vec2, maxPeriod = 48): { center: Vec2; size: number; period: number } | null {
  // Atom-domain period: the n ≥ 3 at which |z_n| is smallest.
  let zx = 0, zy = 0, period = 0, best = Infinity;
  for (let n = 1; n <= maxPeriod; n++) {
    const nx = zx * zx - zy * zy + c0[0];
    zy = 2 * zx * zy + c0[1];
    zx = nx;
    const r2 = zx * zx + zy * zy;
    if (r2 > 1e6) break;
    if (n >= 3 && r2 < best) { best = r2; period = n; }
  }
  if (period < 3) return null;

  let cx = c0[0], cy = c0[1];
  for (let step = 0; step < 40; step++) {
    let ax = 0, ay = 0, dx = 0, dy = 0;               // z and dz/dc
    for (let n = 0; n < period; n++) {
      const ndx = 2 * (ax * dx - ay * dy) + 1;
      dy = 2 * (ax * dy + ay * dx);
      dx = ndx;
      const nx = ax * ax - ay * ay + cx;
      ay = 2 * ax * ay + cy;
      ax = nx;
    }
    const d2 = dx * dx + dy * dy;
    if (!(d2 > 0) || !Number.isFinite(d2)) return null;
    const sx = (ax * dx + ay * dy) / d2, sy = (ay * dx - ax * dy) / d2;   // z / dz
    cx -= sx; cy -= sy;
    if (!Number.isFinite(cx) || cx * cx + cy * cy > 5) return null;
    if (sx * sx + sy * sy < 1e-30) break;
  }
  if (Math.hypot(cx - c0[0], cy - c0[1]) > 0.5) return null;

  // Exact period. Newton for period p also converges to nuclei whose period
  // divides p (a start inside a period-3 island comes closest to closing at 6, 9, …),
  // so take the first return to 0 as the real period.
  {
    let ax = 0, ay = 0, exact = 0;
    for (let k = 1; k <= period; k++) {
      const nx = ax * ax - ay * ay + cx;
      ay = 2 * ax * ay + cy;
      ax = nx;
      if (ax * ax + ay * ay < 1e-16) { exact = k; break; }
    }
    if (exact < 3) return null;                        // none, or the main cardioid / period-2 disc
    period = exact;
  }

  // Size: λ = ∏ 2 z_k (k = 1..p−1), β = Σ 1/λ_k (λ_0 = 1); size = 1 / (β·λ²).
  let ax = cx, ay = cy;                                // z_1
  let lx = 1, ly = 0, bx = 1, by = 0;
  for (let k = 1; k < period; k++) {
    const nlx = 2 * (lx * ax - ly * ay);
    ly = 2 * (lx * ay + ly * ax);
    lx = nlx;
    const l2 = lx * lx + ly * ly;
    if (!(l2 > 0)) return null;
    bx += lx / l2; by -= ly / l2;
    const nx = ax * ax - ay * ay + cx;
    ay = 2 * ax * ay + cy;
    ax = nx;
  }
  const size = 1 / (Math.hypot(bx, by) * (lx * lx + ly * ly));
  if (!Number.isFinite(size) || size <= 0) return null;
  return { center: [cx, cy], size, period };
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

type Shape = {
  type: 'mandelbrot' | 'julia';
  juliaConstant: Vec2;
  center: Vec2;
  zoom: number;
};

type Candidate = Shape & {
  rotation: number;
  scale: number;
  probe: ViewProbe;
  score: number;
};

// Coarse look before the full probe: the dark share on a 24×13 grid. Proposals
// that are plainly outside their style's band (the slit between two bodies, an
// empty field) are most of what a style proposes, and the full probe of a mostly
// interior frame is the most expensive kind.
const QUICK_W = 24;
const QUICK_H = 13;
const QUICK_MARGIN = 0.12;

function quickDark(shape: Shape, rotation: number): number {
  const julia = shape.type === 'julia' ? shape.juliaConstant : null;
  const cosR = Math.cos(rotation), sinR = Math.sin(rotation);
  const line = (PROBE_BOUNDARY_WIDTH * EDGE_DARK_REACH * 2) / (shape.zoom * REF_LINES);
  let dark = 0;
  for (let j = 0; j < QUICK_H; j++) {
    const ny = ((j + 0.5) / QUICK_H) * 2 - 1;
    for (let i = 0; i < QUICK_W; i++) {
      const nx = (((i + 0.5) / QUICK_W) * 2 - 1) * PROBE_ASPECT;
      const rx = nx * cosR - ny * sinR;
      const ry = nx * sinR + ny * cosR;
      const e = escapeDe(rx / shape.zoom + shape.center[0], ry / shape.zoom + shape.center[1], julia, PROBE_MAX_ITER);
      if (e.count < 0 || e.de < line) dark++;
    }
  }
  return dark / (QUICK_W * QUICK_H);
}

const EMPTY_PROBE: ViewProbe = {
  interior: 0, edge: 0, p10: 0, p50: 0, p90: 0, p99: 0, maxCount: 0, grid: new Float32Array(0),
};

const NO_JULIA: Vec2 = [DEFAULT_PRESET.fractal.juliaConstant[0], DEFAULT_PRESET.fractal.juliaConstant[1]];

type StyleSpec = {
  propose: (rng: Rng) => Shape;
  dark: DarkBand;
  /** Palette passes across the bulk of the visible escape counts. */
  cycles: readonly [number, number];
};

const STYLE_SPECS: Record<FractalStyle, StyleSpec> = {
  // The shore of the whole set at low zoom: bulbs, antennae, a third of the frame dark.
  coast: {
    dark: [0.08, 0.14, 0.42, 0.58],
    cycles: [0.8, 1.6],
    propose: (rng) => {
      const anchor = slowPoint(rng, uniform(rng, 22, 60), WHOLE_SET, SEAHORSE);
      const zoom = logUniform(rng, 1.4, 26);
      return {
        type: 'mandelbrot', juliaConstant: NO_JULIA, zoom,
        center: [anchor[0] + uniform(rng, -0.45, 0.45) / zoom, anchor[1] + uniform(rng, -0.45, 0.45) / zoom],
      };
    },
  },

  // Deep in a valley beside a bulb's tangent point, where the shore winds into spirals.
  spirals: {
    dark: [0.02, 0.08, 0.30, 0.44],
    cycles: [1.0, 2.2],
    propose: (rng) => {
      const v = pickWeighted(rng(), VALLEYS.map(x => [x, x.weight] as const));
      const tangent: Vec2 = [-v.normal[1], v.normal[0]];
      const anchor = slowPoint(rng, uniform(rng, 40, 130), (r) => {
        const s = (r() < 0.5 ? -1 : 1) * logUniform(r, v.reach * 0.12, v.reach);
        const h = uniform(r, 0, 1) * Math.abs(s) * 0.9;
        return [v.at[0] + tangent[0] * s + v.normal[0] * h, v.at[1] + tangent[1] * s + v.normal[1] * h];
      }, SEAHORSE);
      // Frame by the anchor's distance to the set: the shore then sits a fixed
      // fraction of the frame away, whatever the local scale. (A fixed zoom range
      // lands in the slit between the two bodies as often as on the spirals.)
      const de = Math.max(escapeDe(anchor[0], anchor[1], null, PROBE_MAX_ITER).de, 1e-7);
      // …up to a drawn ceiling, so the style spans shallow and deep views alike.
      const ceiling = logUniform(rng, 90, ZOOM_MAX);
      const zoom = Math.min(ceiling, Math.max(24, 2 / (logUniform(rng, 9, 70) * de)));
      return {
        type: 'mandelbrot', juliaConstant: NO_JULIA, zoom,
        center: [anchor[0] + uniform(rng, -0.3, 0.3) / zoom, anchor[1] + uniform(rng, -0.3, 0.3) / zoom],
      };
    },
  },

  // A miniature set, found by Newton's method from a slow-escaping point and framed
  // so it sits in its halo with room around it.
  islands: {
    dark: [0.03, 0.07, 0.3, 0.5],
    cycles: [0.9, 1.9],
    propose: (rng) => {
      for (let t = 0; t < 40; t++) {
        const anchor = slowPoint(rng, uniform(rng, 16, 70), rng() < 0.3
          ? (r) => [uniform(r, -1.98, -1.42), uniform(r, -0.02, 0.02)]      // the antenna
          : WHOLE_SET, [-1.7549, 0]);
        const island = findIsland(anchor);
        if (!island) continue;
        // The mini spans about 2.6 × size; let it fill 1/k of the image height.
        const k = uniform(rng, 2.4, 6.5);
        const zoom = 2 / (k * 2.6 * island.size);
        if (zoom < 6 || zoom > ZOOM_MAX) continue;
        return {
          type: 'mandelbrot', juliaConstant: NO_JULIA, zoom,
          center: [island.center[0] + uniform(rng, -0.35, 0.35) / zoom, island.center[1] + uniform(rng, -0.25, 0.25) / zoom],
        };
      }
      // The period-3 island on the antenna always qualifies.
      return { type: 'mandelbrot', juliaConstant: NO_JULIA, zoom: 22, center: [-1.7549, 0] };
    },
  },

  // A whole Julia set whose constant sits on the Mandelbrot shore.
  julia: {
    dark: [0.03, 0.08, 0.34, 0.52],
    cycles: [0.8, 1.8],
    propose: (rng) => {
      let juliaConstant: Vec2;
      if (rng() < 0.35) {
        const base = pick(rng, JULIA_SEED_POINTS);
        juliaConstant = [base[0] + uniform(rng, -0.012, 0.012), base[1] + uniform(rng, -0.012, 0.012)];
      } else {
        juliaConstant = slowPoint(rng, uniform(rng, 60, 300), WHOLE_SET, [-0.8, 0.156]);
      }
      const zoom = logUniform(rng, 0.72, 2.6);
      const reach = Math.max(0, 1.1 - 0.9 / zoom);
      return {
        type: 'julia', juliaConstant, zoom,
        center: [uniform(rng, -reach, reach), uniform(rng, -reach * 0.6, reach * 0.6)],
      };
    },
  },
};

// One view per style that is known to compose (pinned by a unit test).
const FALLBACK_SHAPES: Record<FractalStyle, Shape & { rotation: number }> = {
  coast:   { type: 'mandelbrot', juliaConstant: NO_JULIA, center: [-0.62, 0.52], zoom: 2.4, rotation: 0 },
  spirals: { type: 'mandelbrot', juliaConstant: NO_JULIA, center: [-0.03911, -0.68411], zoom: 376, rotation: 0 },
  islands: { type: 'mandelbrot', juliaConstant: NO_JULIA, center: [-1.7549, 0], zoom: 22, rotation: 0 },
  julia:   { type: 'julia', juliaConstant: [-0.8, 0.156], center: [0, 0], zoom: 0.95, rotation: 0 },
};

/** Composition score of a style's fallback view (exported so a test can pin it). */
export function fallbackScore(style: FractalStyle): number {
  return fallbackCandidate(style).score;
}

function fallbackCandidate(style: FractalStyle): Candidate {
  const shape = FALLBACK_SHAPES[style];
  const probe = probeView(shape.type === 'julia' ? shape.juliaConstant : null, shape.center, shape.zoom, shape.rotation);
  const scale = paletteDensity(probe, 1.3);
  return { ...shape, scale, probe, score: scoreView(probe, scale, STYLE_SPECS[style].dark) };
}

function proposeCandidate(rng: Rng, style: FractalStyle): Candidate {
  const spec = STYLE_SPECS[style];
  const shape = spec.propose(rng);
  const rotation = uniform(rng, 0, 2 * Math.PI);
  const cycles = uniform(rng, spec.cycles[0], spec.cycles[1]);
  const dark = quickDark(shape, rotation);
  if (dark > spec.dark[3] + QUICK_MARGIN || dark < spec.dark[0] - QUICK_MARGIN) {
    return { ...shape, rotation, scale: 0, probe: EMPTY_PROBE, score: 0 };
  }
  const probe = probeView(shape.type === 'julia' ? shape.juliaConstant : null, shape.center, shape.zoom, rotation);
  const scale = paletteDensity(probe, cycles);
  return { ...shape, rotation, scale, probe, score: scoreView(probe, scale, spec.dark) };
}

// ---------------------------------------------------------------------------
// Look
// ---------------------------------------------------------------------------

// Palettes per style: mostly the designed gradients (shaders/palettes.ts), which
// follow the reference images' two- and three-hue harmonies, plus the classics
// that hold up when read as display colours. The loud ones (spectral, neon,
// cyberpunk) are left to the palette picker.
const PALETTE_POOL: Record<FractalStyle, readonly PaletteName[]> = {
  coast:   ['midnight-gold', 'rust-sky', 'coral-reef', 'lagoon', 'ember', 'electric', 'frost', 'high-contrast', 'fire'],
  // (No ember / electric here: their long black end leaves half a deep-zoom frame empty.)
  spirals: ['coral-reef', 'lagoon', 'midnight-gold', 'orchid', 'rust-sky', 'fire', 'frost'],
  islands: ['electric', 'midnight-gold', 'frost', 'ember', 'lagoon', 'orchid', 'ice'],
  julia:   ['orchid', 'lagoon', 'coral-reef', 'midnight-gold', 'frost', 'ember', 'rust-sky', 'electric', 'deep-space'],
};

// Field lines (stripe average): [probability, density choices, amount range].
const STRIPES: Record<FractalStyle, { p: number; density: readonly number[]; amount: readonly [number, number] }> = {
  coast:   { p: 0.9,  density: [3, 4, 5, 6, 8],  amount: [0.45, 0.8] },
  spirals: { p: 0.45, density: [2, 3, 4, 6],     amount: [0.3, 0.6] },
  islands: { p: 0.85, density: [4, 6, 8, 10, 12], amount: [0.5, 0.85] },
  julia:   { p: 0.6,  density: [2, 3, 4, 6, 8],  amount: [0.35, 0.7] },
};

/**
 * How a probed view reads when coloured with `palette` at `scale` and `offset` —
 * the CPU twin of paletteColor() in coloring.glsl for the settings every generated
 * preset uses (display-referred, mirrored). `mean` is the mean display luminance
 * over the whole frame (dark cells count as black); `blown` is the share of the
 * frame that is near-white, and `black` the share that is lit by the palette's
 * near-black end (an empty-looking field, as opposed to the set itself).
 */
export function exposure(
  probe: ViewProbe, palette: PaletteName, scale: number, offset: number,
): { mean: number; blown: number; black: number } {
  const { a, b, c, d } = PALETTES[palette];
  const TAU = 2 * Math.PI;
  let sum = 0, blown = 0, black = 0;
  for (let i = 0; i < probe.grid.length; i++) {
    const n = probe.grid[i];
    if (n < 0) continue;
    const t = 0.5 - 0.5 * Math.cos(Math.PI * (n * scale + offset));
    const ch = (k: number): number => Math.min(1, Math.max(0, a[k] + b[k] * Math.cos(TAU * (c[k] * t + d[k]))));
    const luma = 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
    sum += luma;
    if (luma > 0.82) blown++;
    else if (luma < 0.05) black++;
  }
  const n = probe.grid.length;
  return { mean: sum / n, blown: blown / n, black: black / n };
}

// Offsets tried per image; the one whose mean luminance lands nearest the target wins.
const OFFSET_TRIES = 16;

/** Resolve the style the seed draws from the allowed set, given its uniform draw `u`. */
function chooseStyle(u: number, opts: FractalGenerateOptions): FractalStyle {
  if (opts.style && (FRACTAL_STYLES as readonly string[]).includes(opts.style)) return opts.style;
  const allowed = FRACTAL_STYLES.filter(s => opts.styles?.includes(s));
  const pool = allowed.length ? allowed : FRACTAL_STYLES;
  return pickWeighted(u, pool.map(s => [s, STYLE_WEIGHTS[s]] as const));
}

/** The style a seed resolves to under `opts` — the same choice generateFractalPreset makes. */
export function fractalStyleForSeed(seed: number, opts: FractalGenerateOptions = {}): FractalStyle {
  return chooseStyle(mulberry32(seed)(), opts);
}

/** Deterministic, probe-selected escape-time preset for `seed`. */
export function generateFractalPreset(seed: number, opts: FractalGenerateOptions = {}): FractalPreset {
  const rng = mulberry32(seed);

  // Draw 1 — style. Always spent, however the style was selected, so a seed's
  // image for a given style does not depend on how that style came to be chosen.
  const style = chooseStyle(rng(), opts);

  // Keep proposing until CANDIDATES of them are usable (score > 0), within a
  // bounded number of tries; a style's proposals are not all good frames.
  let best: Candidate | null = null;
  for (let tries = 0, usable = 0; tries < MAX_PROPOSALS && usable < CANDIDATES; tries++) {
    const cand = proposeCandidate(rng, style);
    if (cand.score > 0) usable++;
    if (!best || cand.score > best.score) best = cand;
  }
  // Nothing usable at all (not seen in 2000 seeds per style): a known-good view.
  const chosen = best && best.score > 0 ? best : fallbackCandidate(style);

  // Every lit point must escape within the budget, or it is drawn as interior —
  // a dark speck in a lit field. Headroom covers the pixels between probe points.
  const iterations = Math.round(Math.min(ITER_MAX, Math.max(ITER_MIN, chosen.probe.maxCount * 1.35 + 60)));

  const palette        = pick(rng, PALETTE_POOL[style]);
  // Exposure by palette phase: a random offset can park the large, slowly varying
  // far field on the palette's white (a washed-out frame) or on its black (an empty
  // one). Draw several and keep the one nearest a mid-dark target with little
  // near-white area, as the references are: deep fields, bright accents at the shore.
  const lumaTarget = uniform(rng, 0.24, 0.38);
  let gradientOffset = 0, exposureErr = Infinity;
  for (let k = 0; k < OFFSET_TRIES; k++) {
    const offset = rng() * 2;                         // the mirrored palette has period 2
    const e = exposure(chosen.probe, palette, chosen.scale, offset);
    const err = Math.abs(e.mean - lumaTarget)
      + 1.5 * Math.max(0, e.blown - 0.08)
      + 1.0 * Math.max(0, e.black - 0.10);
    if (err < exposureErr) { exposureErr = err; gradientOffset = offset; }
  }
  const contrast       = uniform(rng, 1.0, 1.2);
  const brightness     = uniform(rng, 0.95, 1.08);
  const glow           = uniform(rng, 0.2, 0.5);
  const bloomThreshold = uniform(rng, 0.72, 0.9);
  const bloomIntensity = uniform(rng, 0.15, 0.4);
  const vignette       = uniform(rng, 0.15, 0.4);

  const st = STRIPES[style];
  const striped       = rng() < st.p;
  const stripeDensity = pick(rng, st.density);
  const stripeAmount  = uniform(rng, st.amount[0], st.amount[1]);
  const halo          = uniform(rng, 0.2, 0.7);

  return {
    ...DEFAULT_PRESET,
    seed,
    name: `${FRACTAL_STYLE_INFO[style].label} #${seed >>> 0}`,
    fractal: {
      type: chosen.type,
      iterations,
      bailout: DEFAULT_PRESET.fractal.bailout,
      juliaConstant: chosen.juliaConstant,
    },
    view: { zoom: chosen.zoom, center: chosen.center, rotation: chosen.rotation },
    color: {
      palette,
      mode: 'smoothIter',
      gradientOffset,
      gradientScale: chosen.scale,
      contrast,
      brightness,
      gamma: 1.0,
      paletteSpace: 'display',
      paletteWrap: 'mirror',
      edgeWidth: EDGE_WIDTH,
      halo,
      ...(striped ? { stripeDensity, stripeAmount } : {}),
    },
    effects: {
      ...DEFAULT_PRESET.effects,
      warp: 0,
      glow,
      bloomThreshold,
      bloomIntensity,
      vignette,
      grain: 0,          // film grain on a clean escape-time image reads as noise
      tonemap: 'aces',
    },
    animation: {
      enabled: false,
      speed: DEFAULT_PRESET.animation.speed,
      drift: DEFAULT_PRESET.animation.drift,
    },
  };
}
