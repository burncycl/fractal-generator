// Curated flame genome randomizer — ported from Apophysis RndFlame.pas heuristics.
// All randomness from mulberry32(seed); no Math.random / Date.now (G4).
//
// RNG draw order per call (reproducibility contract):
// Outer retry loop (each attempt draws in this order until non-degenerate or MAX_RETRIES):
//   1. One draw: xform count n ∈ [MIN_XFORMS, MAX_XFORMS]
//   2. For each of n xforms (buildAffineXform):
//      r, sRaw, theta, phi, c20, c21  (6 affine draws)
//      color, colorSpeed              (2 color draws)
//      idxA, idxB, w                  (3 variation draws)
//      power if idxA=juliascope       (1 optional draw)
//      power if idxB=juliascope       (1 optional draw)
//   3. One draw: weight strategy (equalize vs area)
//   4. One draw: palette index
//   5. BlowsUp orbit test:
//      2 initial point draws, then for each of ORBIT_WARMUP+ORBIT_ITERS iterations:
//        1 draw for xform selection + variation draws (1/juliascope call) + 2 on non-finite
// Retries each consume the same rng stream, so the result is fully deterministic.

import { mulberry32 } from '../randomizer/seededRandom.js';
import { applyVariations } from './variations.js';
import type {
  FlameGenome, FractalPreset, FlamePaletteName, VariationName, Xform, VariationEntry,
} from '../app/preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';
import { CMAP_NAMES } from './cmapPalettes.js';

type Rng = () => number;

const MIN_XFORMS   = 2;
const MAX_XFORMS   = 6;
const ORBIT_WARMUP = 200;
const ORBIT_ITERS  = 5000;
const MAX_RETRIES  = 50;
// Best-of-N genome selection: score this many BlowsUp survivors per seed and
// keep the highest-scoring one. Random flame genomes are frequently degenerate
// bead-chains; the quality refs are curated picks — scoring shifts the odds.
const CANDIDATE_POOL = 8;
// flame-v2: 50M samples (~24/pixel at 1080p; schema max). flame-v1's 2M
// (~1/pixel) was the dominant cause of the speckled, thin look vs the
// quality-refs targets; accumulation is progressive so the first image still
// appears immediately. The interactive pipeline scales the target with canvas
// pixels so this spp holds across window sizes.
const SAMPLE_BUDGET = 50_000_000;

// flame-v2 render params: brightness/gamma are flam3 defaults; deCurve is
// steeper than flam3's 0.4 because our sample densities (~15–100/px) are far
// below Apophysis wallpaper quality — 0.6 shrinks the kernel faster as density
// rises, keeping hairline filament detail while still diffusing true speckle.
// Constants only — no rng draws, so the genome stream is unchanged.
const RENDER_DEFAULTS = {
  brightness:     3.4,
  gamma:          2.2,
  gammaThreshold: 0.01,
  vibrancy:       1.0,
  deRadius:       9,
  deCurve:        0.6,
  // A light always-on 3×3 kernel (r > 1 so orthogonal neighbours get weight)
  // averages away single-sample chromatic confetti in dense cells. 1.2 rather
  // than 1.5: at the 50M/res-normalised sample density the heavier kernel read
  // as blur on converged filament cores (user feedback, paste-nexus #861).
  deMinRadius:    1.2,
} as const;

// Biased toward look-producing variations (membrane / silk / lace families).
// juliascope is required in this pool (spec Phase 7).
const LOOK_VARIATIONS: ReadonlyArray<VariationName> = [
  'spherical', 'swirl', 'polar', 'handkerchief', 'disc',
  'eyefish', 'bubble', 'linear', 'sinusoidal', 'juliascope',
];

function pickIdx(rng: Rng, n: number): number {
  return Math.floor(rng() * n);
}

// Build one xform: affine coefs (Apophysis RndFlame.pas case 7/8) + color + variations.
// Exactly 11–13 draws depending on whether juliascope appears.
function buildAffineXform(rng: Rng): Xform {
  // Affine (Apophysis chaos algorithm)
  const r     = rng() * 2 - 1;             // ∈ [-1, 1]
  const sRaw  = rng() * 2 - 1;
  const s     = sRaw + (sRaw >= 0 ? 0.2 : -0.2);  // nudge s away from 0
  const theta = rng() * Math.PI;
  const phi   = (2 + rng()) * Math.PI / 4;
  const c20   = rng() * 2 - 1;
  const c21   = rng() * 2 - 1;

  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const cosP = Math.cos(phi);

  // Apophysis RndFlame.pas:510-513 (case 7/8 "chaos" affine). NOTE the second terms
  // are bare sin(theta)/cos(theta) — there is NO sin(phi) factor (verified against the
  // Pascal source; an earlier port wrongly used cos(θ+φ)/sin(θ+φ)).
  //   c[0][0]=r·cosθ;  c[1][0]=s·(cosθ·cosφ − sinθ)
  //   c[0][1]=r·sinθ;  c[1][1]=s·(sinθ·cosφ + cosθ)
  const coefs: [number, number, number, number, number, number] = [
    r * cosT,
    s * (cosT * cosP - sinT),
    c20,
    r * sinT,
    s * (sinT * cosP + cosT),
    c21,
  ];

  // Per-xform color
  const color      = rng();               // ∈ [0, 1]
  const colorSpeed = 0.3 + rng() * 0.4;  // ∈ [0.3, 0.7]

  // Pick 2 distinct look-producing variations (Apophysis RandomVariation)
  const poolLen = LOOK_VARIATIONS.length;
  const idxA    = pickIdx(rng, poolLen);
  let   idxB    = pickIdx(rng, poolLen);
  if (idxB === idxA) idxB = (idxB + 1) % poolLen;  // ensure distinct
  const nameA = LOOK_VARIATIONS[idxA];
  const nameB = LOOK_VARIATIONS[idxB];

  const w = rng();  // nameA gets weight w, nameB gets 1-w

  const entryA: VariationEntry = { name: nameA, amount: w };
  if (nameA === 'juliascope') {
    entryA.params = { power: 2 + pickIdx(rng, 4), dist: 1 };  // power ∈ [2, 5]
  }
  const entryB: VariationEntry = { name: nameB, amount: 1 - w };
  if (nameB === 'juliascope') {
    entryB.params = { power: 2 + pickIdx(rng, 4), dist: 1 };  // power ∈ [2, 5]
  }

  return {
    weight:     1,   // placeholder — overwritten by buildWeights()
    color,
    colorSpeed,
    coefs,
    variations: [entryA, entryB],
  };
}

// Assign xform weights: 50/50 equalize vs area-style (|det| of linear affine part).
// Exactly one draw for the coin flip; no additional draws.
function buildWeights(rng: Rng, xforms: Xform[]): void {
  const n = xforms.length;
  if (rng() < 0.5) {
    for (const xf of xforms) xf.weight = 1 / n;
  } else {
    // Weight by |det(linear part)| = |a*e − b*d|; floor at 0.01 to avoid zeros.
    for (const xf of xforms) {
      const det = Math.abs(xf.coefs[0] * xf.coefs[4] - xf.coefs[1] * xf.coefs[3]);
      xf.weight = Math.max(det, 0.01);
    }
    xforms[0].weight = Math.max(xforms[0].weight, 0.01);  // spec: xform[0] nonzero
    const total = xforms.reduce((s, xf) => s + xf.weight, 0);
    for (const xf of xforms) xf.weight /= total;
  }
}

// Lightweight orbit test that consumes from the shared rng stream.
// Returns null if the orbit is degenerate (unbounded or collapsed); otherwise
// the emitted orbit points — used for Apophysis-style auto-framing (CalcBounds).
// Mirrors the Apophysis BlowsUp(5000) check but without CPU readback.
function orbitBlowsUp(genome: FlameGenome, rng: Rng): { xs: number[]; ys: number[] } | null {
  let x = rng() * 2 - 1;
  let y = rng() * 2 - 1;

  const total = genome.xforms.reduce((s, xf) => s + xf.weight, 0);
  let cum = 0;
  const table = genome.xforms.map(xf => { cum += xf.weight / total; return cum; });

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  const xs: number[] = [];
  const ys: number[] = [];

  for (let i = 0; i < ORBIT_WARMUP + ORBIT_ITERS; i++) {
    // Pick xform by weight
    const rv = rng();
    let xfi = table.length - 1;
    for (let j = 0; j < table.length; j++) {
      if (rv < table[j]) { xfi = j; break; }
    }
    const xf = genome.xforms[xfi];

    // Pre-affine
    let nx = xf.coefs[0] * x + xf.coefs[1] * y + xf.coefs[2];
    let ny = xf.coefs[3] * x + xf.coefs[4] * y + xf.coefs[5];

    // Variations (juliascope draws one value from rng per application)
    [nx, ny] = applyVariations(xf.variations, nx, ny, rng);

    // Post-affine (not used by the v1 randomizer but handled for safety)
    if (xf.post) {
      const px = xf.post[0] * nx + xf.post[1] * ny + xf.post[2];
      const py = xf.post[3] * nx + xf.post[4] * ny + xf.post[5];
      nx = px; ny = py;
    }

    if (!isFinite(nx) || !isFinite(ny)) {
      x = rng() * 2 - 1;
      y = rng() * 2 - 1;
      continue;
    }

    x = nx; y = ny;

    if (i >= ORBIT_WARMUP) {
      if (Math.abs(x) > 1e4 || Math.abs(y) > 1e4) return null;  // escaped
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      xs.push(x); ys.push(y);
    }
  }

  if (xs.length < ORBIT_ITERS * 0.5) return null;  // too few finite points
  if (Math.max(maxX - minX, maxY - minY) < 1e-6) return null;  // collapsed
  return { xs, ys };
}

// Genome quality score — how "reference-like" a surviving orbit is. Lacy /
// sheet-like attractors (the quality-refs look) visit many distinct regions;
// degenerate bead-chain attractors concentrate in a few fat blobs. Score =
// fraction of a 48×48 grid (over the robust bbox) the orbit touches, with a
// penalty for extremely elongated bounding boxes. Pure function of the orbit
// — consumes no rng draws, fully deterministic.
const SCORE_GRID = 48;

function scoreOrbit(orbit: { xs: number[]; ys: number[] }): number {
  const pct = (sorted: number[], p: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
  const xs = [...orbit.xs].sort((a, b) => a - b);
  const ys = [...orbit.ys].sort((a, b) => a - b);
  const x0 = pct(xs, FRAME_PCT_LO), x1 = pct(xs, FRAME_PCT_HI);
  const y0 = pct(ys, FRAME_PCT_LO), y1 = pct(ys, FRAME_PCT_HI);
  const w  = Math.max(x1 - x0, 1e-9);
  const h  = Math.max(y1 - y0, 1e-9);

  const cells = new Set<number>();
  for (let i = 0; i < orbit.xs.length; i++) {
    const cx = Math.floor(((orbit.xs[i] - x0) / w) * SCORE_GRID);
    const cy = Math.floor(((orbit.ys[i] - y0) / h) * SCORE_GRID);
    if (cx < 0 || cx >= SCORE_GRID || cy < 0 || cy >= SCORE_GRID) continue;
    cells.add(cy * SCORE_GRID + cx);
  }
  const occupancy = cells.size / (SCORE_GRID * SCORE_GRID);

  const aspect = w / h;
  const aspectPenalty = aspect > 4 || aspect < 0.25 ? 0.5 : 1.0;
  return occupancy * aspectPenalty;
}

// Auto-framing (Apophysis CalcBounds): robust percentile bounding box of the
// orbit → view center/zoom that fills the frame with the attractor. Pure
// function of the orbit points — consumes no rng draws, fully deterministic.
const FRAME_PCT_LO  = 0.05;   // trim 5% per axis per side — crops INTO the dense
const FRAME_PCT_HI  = 0.95;   // mass like the reference images, not the outliers
const FRAME_FILL    = 0.92;   // attractor mass fills 92% of the short screen axis

function frameView(orbit: { xs: number[]; ys: number[] }): { zoom: number; center: [number, number] } {
  const pct = (sorted: number[], p: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
  const xs = [...orbit.xs].sort((a, b) => a - b);
  const ys = [...orbit.ys].sort((a, b) => a - b);
  const x0 = pct(xs, FRAME_PCT_LO), x1 = pct(xs, FRAME_PCT_HI);
  const y0 = pct(ys, FRAME_PCT_LO), y1 = pct(ys, FRAME_PCT_HI);
  const extent = Math.max(x1 - x0, y1 - y0, 1e-3);
  // flameAccum.vert maps (p - center) * zoom → clip; the short screen axis
  // covers clip [-1, 1], so zoom = 2·fill / extent fits the box with margin.
  return {
    zoom:   (2 * FRAME_FILL) / extent,
    center: [(x0 + x1) / 2, (y0 + y1) / 2],
  };
}

// Fallback genome used when all retries are exhausted — known non-degenerate.
function fallbackGenome(): FlameGenome {
  return {
    xforms: [
      {
        weight: 0.5, color: 0.0, colorSpeed: 0.5,
        coefs:  [0.5, 0.0, 0.2, 0.0, 0.5, 0.1],
        variations: [{ name: 'spherical', amount: 0.6 }, { name: 'linear', amount: 0.4 }],
      },
      {
        weight: 0.5, color: 1.0, colorSpeed: 0.5,
        coefs:  [-0.5, 0.3, -0.2, -0.3, 0.5, -0.1],
        variations: [{ name: 'swirl', amount: 0.7 }, { name: 'linear', amount: 0.3 }],
      },
    ],
    palette:      'cmap-101',  // rw-multi-color-2 — vibrant, reference-like
    ...RENDER_DEFAULTS,
    sampleBudget: SAMPLE_BUDGET,
  };
}

// Produce a deterministic FlameGenome + auto-framed view from `seed`.
// Same seed always → same result; different seed → different result (G4).
// Ported from Apophysis RndFlame.pas (RandomFlame + RandomVariation + BlowsUp
// + CalcBounds-style framing from the gate orbit).
export function randomizeFlameGenomeWithView(
  seed: number,
): { genome: FlameGenome; view: { zoom: number; center: [number, number] } } {
  const rng      = mulberry32(seed);
  // Prefer Apophysis cmap LUT palettes — far richer reference-matching colour than the
  // IQ-cosine set (spec Open Question #3). One rng draw, same as before.
  const palettes = CMAP_NAMES as readonly FlamePaletteName[];

  let best: { genome: FlameGenome; orbit: { xs: number[]; ys: number[] }; score: number } | null = null;
  let survivors = 0;

  for (let attempt = 0; attempt < MAX_RETRIES && survivors < CANDIDATE_POOL; attempt++) {
    // 1. xform count ∈ [MIN_XFORMS, MAX_XFORMS]
    const n = MIN_XFORMS + pickIdx(rng, MAX_XFORMS - MIN_XFORMS + 1);

    // 2. Build xforms
    const xforms: Xform[] = [];
    for (let i = 0; i < n; i++) xforms.push(buildAffineXform(rng));

    // 3. Assign weights
    buildWeights(rng, xforms);

    // 4. Palette
    const palette = palettes[pickIdx(rng, palettes.length)];

    const candidate: FlameGenome = {
      xforms,
      palette,
      ...RENDER_DEFAULTS,
      sampleBudget: SAMPLE_BUDGET,
    };

    // 5. BlowsUp gate — consumes from the same rng for determinism.
    //    A surviving orbit doubles as the scoring + auto-framing sample.
    const orbit = orbitBlowsUp(candidate, rng);
    if (!orbit) continue;  // blown up — next attempt draws from same stream

    survivors++;
    const score = scoreOrbit(orbit);
    if (!best || score > best.score) best = { genome: candidate, orbit, score };
  }

  if (best) return { genome: best.genome, view: frameView(best.orbit) };
  return { genome: fallbackGenome(), view: { zoom: 1.0, center: [0, 0] } };
}

// Genome-only variant (kept for tests / callers that frame separately).
export function randomizeFlameGenome(seed: number): FlameGenome {
  return randomizeFlameGenomeWithView(seed).genome;
}

// Wrap the genome in a complete FractalPreset (renderer:'flame') with the
// auto-framed view — the attractor fills the frame like the reference images
// instead of floating in a fixed zoom-1 viewport.
export function randomizeFlamePreset(seed: number): FractalPreset {
  const { genome, view } = randomizeFlameGenomeWithView(seed);
  return {
    ...DEFAULT_PRESET,
    version:   3,
    name:      `Flame #${seed >>> 0}`,
    seed,
    renderer:  'flame',
    flame:     genome,
    view:      { zoom: view.zoom, center: view.center, rotation: 0 },
    // Restrained post-effects for flames: the DE + log-density pipeline already
    // produces its own glow; the default bloom (0.5) fattens fine filaments.
    effects:   { ...DEFAULT_PRESET.effects, glow: 0.3, bloomIntensity: 0.2, grain: 0 },
    animation: { enabled: false, speed: DEFAULT_PRESET.animation.speed, drift: DEFAULT_PRESET.animation.drift },
  };
}
