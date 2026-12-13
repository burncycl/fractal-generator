// Style-driven flame genome generator (flame-v3).
// All randomness from mulberry32(seed); no Math.random / Date.now (G4).
//
// flame-v2 drew 2–6 xforms with arbitrary affines and two random variations each
// — a "random soup" that mostly yields tangled hairballs. The reference
// backgrounds (fractal-examples/backgrounds) are not soups; each is one of a few
// recognisable *constructions*:
//
//   silk   — bundles of fine strands sweeping along a flow     (satin-ends, bad-hair-day, strelitzia)
//   fan    — discrete straight/curved rays fanning from a hub   (auroras-fan)
//   plume  — a flow smearing shrinking copies of itself         (phoenix, creeping-frost, ariel)
//   foam   — membranes pierced by round/elliptic apertures      (aperture, apparition, devilfish, jet-stream)
//   veil   — a few smooth nonlinear folds over a spiral         (cipher, reprise, colourwheel, alien-receiver)
//
// Each style is a small parameterised builder. A seed picks a style, builds a
// handful of candidates, scores each one on a coarse image-space probe
// (flameAnalysis.composeView), keeps the best, then frames and exposes it.
//
// Determinism contract:
//   • One mulberry32(seed) stream drives every structural choice, in a fixed
//     order: style → palette → view rotation → candidates (each builder draws a
//     fixed sequence for a given branch).
//   • Probes run the real chaos game (chaosGame.iterate) with seeds derived
//     from `seed` — they never touch the structural stream, so adding or
//     resizing a probe cannot change which genome a seed produces.
//   • Framing and exposure are pure functions of probe samples.

import { mulberry32 } from '../randomizer/seededRandom.js';
import { iterate } from './chaosGame.js';
import { composeView, autoExposure } from './flameAnalysis.js';
import type { Composition, FlameView } from './flameAnalysis.js';
import { GRADIENT_NAMES } from './gradientPalettes.js';
import type {
  FlameGenome, FractalPreset, FlamePaletteName, VariationEntry, Xform,
} from '../app/preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';

type Rng    = () => number;
type Affine = [number, number, number, number, number, number];
type Mat2   = [number, number, number, number];   // [a, b, d, e] — row-major 2×2

export const FLAME_STYLES = ['silk', 'fan', 'plume', 'foam', 'veil'] as const;
export type FlameStyle = typeof FLAME_STYLES[number];

// Relative odds of each style for a random seed.
const STYLE_WEIGHTS: Record<FlameStyle, number> = {
  silk: 0.27, fan: 0.06, plume: 0.20, foam: 0.20, veil: 0.27,
};

// Candidates built per seed (best composition wins) and the score below which a
// candidate is not worth showing. If a style produces nothing usable the
// generator moves on to the next style rather than settling.
const CANDIDATES = 7;
const MIN_SCORE  = 0.22;

// Probe sizes (chaos-game samples). The composition probe is run per candidate;
// the exposure probe once, on the winner.
const PROBE_SAMPLES    = 60_000;
const EXPOSURE_SAMPLES = 400_000;

// 50M samples ≈ 24/pixel at 1080p (schema max). Accumulation is progressive and
// the interactive pipeline scales the target with canvas pixels.
const SAMPLE_BUDGET = 50_000_000;

// Render parameters. gamma is per style (display-referred, see flameTonemap.frag):
// strand styles want deep blacks between hairlines; membranes and veils want
// their faint gossamer lifted. Exposure: the EXPOSE_PCT percentile of lit-pixel
// density is placed at display level EXPOSE_TARGET.
const STYLE_GAMMA: Record<FlameStyle, number> = {
  silk: 2.6, fan: 2.6, plume: 2.8, foam: 3.2, veil: 3.0,
};
const EXPOSE_TARGET = 1.0;
const EXPOSE_PCT    = 0.95;

const RENDER_DEFAULTS = {
  gammaThreshold: 0.01,
  vibrancy:       1.0,
  highlightPower: 1.0,
  // flam3 estimator defaults. With scatter-form density estimation (flameDe.frag)
  // converged filaments pass through untouched, so no minimum radius is needed.
  deRadius:       9,
  deCurve:        0.4,
  deMinRadius:    0,
} as const;

const BRIGHTNESS_MIN = 0.1;
const BRIGHTNESS_MAX = 50;

// ---------------------------------------------------------------------------
// Small deterministic helpers
// ---------------------------------------------------------------------------

const range = (rng: Rng, lo: number, hi: number): number => lo + rng() * (hi - lo);
const sign  = (rng: Rng): number => (rng() < 0.5 ? -1 : 1);
const pickIdx = (rng: Rng, n: number): number => Math.min(n - 1, Math.floor(rng() * n));
const pick = <T>(rng: Rng, items: readonly T[]): T => items[pickIdx(rng, items.length)];

// Weighted pick over [item, weight] pairs — exactly one draw.
function pickWeighted<T>(rng: Rng, items: ReadonlyArray<readonly [T, number]>): T {
  const total = items.reduce((s, it) => s + it[1], 0);
  let r = rng() * total;
  for (const [item, w] of items) {
    if (r < w) return item;
    r -= w;
  }
  return items[items.length - 1][0];
}

// R(θ)·diag(sx, sy)
function rotScale(theta: number, sx: number, sy: number): Mat2 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [sx * c, -sy * s, sx * s, sy * c];
}

function mul2(m: Mat2, n: Mat2): Mat2 {
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  ];
}

// Affine p ↦ to + L·(p − from).
// (`+ 0` turns −0 into 0: JSON has no −0, so without it a generated preset would
// not round-trip through serialize/loadPreset bit-for-bit.)
function affineAbout(l: Mat2, from: readonly [number, number], to: readonly [number, number]): Affine {
  return [
    l[0] + 0, l[1] + 0, to[0] - l[0] * from[0] - l[1] * from[1] + 0,
    l[2] + 0, l[3] + 0, to[1] - l[2] * from[0] - l[3] * from[1] + 0,
  ];
}

const polarPt = (r: number, a: number): [number, number] => [r * Math.cos(a), r * Math.sin(a)];

function xform(
  weight: number, color: number, colorSpeed: number,
  coefs: Affine, variations: VariationEntry[], post?: Affine,
): Xform {
  const xf: Xform = { weight, color, colorSpeed, coefs, variations };
  if (post) xf.post = post;
  return xf;
}

const LINEAR: VariationEntry[] = [{ name: 'linear', amount: 1 }];

// A palette window [start, start ± span]: xform colours are spread inside it so
// a flame uses one coherent stretch of the gradient instead of random points.
type ColorWindow = { at(t: number): number };
function colorWindow(rng: Rng): ColorWindow {
  const span  = range(rng, 0.45, 0.95);
  const start = range(rng, 0, 1 - span);
  const flip  = rng() < 0.5;
  return {
    at: (t: number) => {
      const u = Math.min(1, Math.max(0, t));
      return flip ? start + span * (1 - u) : start + span * u;
    },
  };
}

// ---------------------------------------------------------------------------
// Variation pools
// ---------------------------------------------------------------------------

// A smooth nonlinear variation with (seeded) parameters where it has any.
// Exactly one draw for the choice, plus the listed parameter draws.
type VarMaker = (rng: Rng) => VariationEntry;

const mk = (name: VariationEntry['name']): VarMaker => () => ({ name, amount: 1 });

const SMOOTH_VARS: ReadonlyArray<readonly [VarMaker, number]> = [
  [mk('swirl'), 3], [mk('sinusoidal'), 3], [mk('horseshoe'), 2], [mk('handkerchief'), 2],
  [mk('heart'), 2], [mk('polar'), 2], [mk('spherical'), 3], [mk('eyefish'), 1.5],
  [mk('bubble'), 1.5], [mk('cylinder'), 1.5], [mk('foci'), 1.5], [mk('elliptic'), 1.5],
  [mk('disc'), 1.5], [mk('spiral'), 1.5], [mk('ex'), 1], [mk('hyperbolic'), 1.5],
  [mk('hemisphere'), 1], [mk('power'), 1], [mk('diamond'), 1], [mk('exponential'), 1],
  [mk('cosine'), 0.7],
  [(rng) => ({ name: 'curl', amount: 1, params: { c1: range(rng, -0.9, 0.9), c2: range(rng, -0.5, 0.5) } }), 3],
  [(rng) => ({
    name: 'waves2', amount: 1,
    params: {
      freqx: range(rng, 1.5, 5), scalex: range(rng, 0.08, 0.4),
      freqy: range(rng, 1.5, 5), scaley: range(rng, 0.08, 0.4),
    },
  }), 3],
  [(rng) => ({ name: 'julian', amount: 1, params: { power: pick(rng, [2, 2, 3, 3, 4, -2, -3]), dist: range(rng, 0.7, 1.3) } }), 3],
  [(rng) => ({ name: 'juliascope', amount: 1, params: { power: pick(rng, [2, 3, 3, 4, 5]), dist: range(rng, 0.7, 1.3) } }), 2],
  [(rng) => ({
    name: 'pdj', amount: 1,
    params: { a: range(rng, -2.5, 2.5), b: range(rng, -2.5, 2.5), c: range(rng, -2.5, 2.5), d: range(rng, -2.5, 2.5) },
  }), 1],
];

function smoothVar(rng: Rng): VariationEntry {
  return pickWeighted(rng, SMOOTH_VARS)(rng);
}

// Folds: variations that genuinely fold or wrap the plane. As the *body* of a
// flame they give overlapping translucent sheets and caustic filaments. The
// gentle contractions left out here (bubble, eyefish, hemisphere, cylinder,
// near-identity curl) behave like plain IFS maps — fine as a lens, but as an
// xform they produce tiled "cauliflower" dust rather than veils.
const FOLD_VARS: ReadonlyArray<readonly [VarMaker, number]> = [
  [mk('swirl'), 3], [mk('sinusoidal'), 3], [mk('horseshoe'), 2.5], [mk('handkerchief'), 2.5],
  [mk('heart'), 2], [mk('polar'), 2], [mk('spherical'), 3], [mk('disc'), 1.5],
  [mk('spiral'), 1.5], [mk('ex'), 1.5], [mk('hyperbolic'), 2], [mk('power'), 1],
  [mk('diamond'), 1.5], [mk('foci'), 1], [mk('elliptic'), 1], [mk('cosine'), 0.7],
  [(rng) => ({ name: 'curl', amount: 1, params: { c1: sign(rng) * range(rng, 0.55, 1.1), c2: range(rng, -0.6, 0.6) } }), 2],
  [(rng) => ({
    name: 'waves2', amount: 1,
    params: {
      freqx: range(rng, 2, 6), scalex: range(rng, 0.2, 0.6),
      freqy: range(rng, 2, 6), scaley: range(rng, 0.2, 0.6),
    },
  }), 2.5],
  [(rng) => ({ name: 'julian', amount: 1, params: { power: pick(rng, [2, 2, 3, -2, -2, -3]), dist: range(rng, 0.8, 1.3) } }), 3],
  [(rng) => ({ name: 'juliascope', amount: 1, params: { power: pick(rng, [2, 3, 3, 4]), dist: range(rng, 0.8, 1.3) } }), 2],
  [(rng) => ({
    name: 'pdj', amount: 1,
    params: { a: range(rng, -2.5, 2.5), b: range(rng, -2.5, 2.5), c: range(rng, -2.5, 2.5), d: range(rng, -2.5, 2.5) },
  }), 1],
];

function foldVar(rng: Rng): VariationEntry {
  return pickWeighted(rng, FOLD_VARS)(rng);
}

// ---------------------------------------------------------------------------
// Lens — an optional finalXform that bends the whole attractor
// ---------------------------------------------------------------------------

// The lens is where straight flow lines become arcs, loops and tufts. Its
// pre-affine places the variation's centre/singularity somewhere inside the
// attractor (radius ≲ 1) rather than always at the origin.
function buildLens(rng: Rng, strength: number): Xform | undefined {
  if (rng() >= strength) return undefined;
  const v      = smoothVar(rng);
  const mix    = rng() < 0.55 ? 1 : range(rng, 0.35, 0.85);
  const scale  = range(rng, 0.55, 1.35);
  const theta  = range(rng, 0, 2 * Math.PI);
  const offset = polarPt(range(rng, 0, 0.9), range(rng, 0, 2 * Math.PI));
  const coefs  = affineAbout(rotScale(theta, scale, scale), [0, 0], offset);
  const vars: VariationEntry[] = [{ ...v, amount: mix }];
  if (mix < 1) vars.push({ name: 'linear', amount: 1 - mix });
  return xform(1, 0, 0, coefs, vars);
}

// ---------------------------------------------------------------------------
// Flow — the shared engine of silk / fan / plume
// ---------------------------------------------------------------------------

// A flow is a near-identity spiral map M about the origin:
//   M = C · (s·R(θ)) · C⁻¹        (C = shear/squash → elliptical spirals)
// Applying M repeatedly drags every point along a spiral toward the origin.
//
// One near-identity xform leaves a *dotted* trail (positions M¹, M², M³ …). The
// trick for continuous strands: use several fractional powers of the same map
// — successive powers of the golden ratio, M^1, M^0.618…, M^0.382…, M^0.236…,
// M^0.146…. They commute, so a point after k random steps sits at M^e with
// e = a + 0.618·b + 0.382·c + … — exponents that densely fill the line within a
// handful of steps. The trail becomes a smooth curve, no blur variations needed.
//
// Consequence worth knowing when designing styles: a continuous flow is a
// motion blur along its flow lines. Whatever is fed to it is smeared — only a
// *point-like* seed stays sharp (and becomes a hairline strand); a line-like
// seed becomes a smooth striated sheet; a large copy of the attractor becomes fog.
const FLOW_POWERS = [1, 0.6180339887, 0.3819660113, 0.2360679775, 0.1458980338] as const;

type FlowSpec = { theta: number; scale: number; shear: number; squash: number };

function flowMatrix(f: FlowSpec, t: number): Mat2 {
  const c: Mat2    = [1, f.shear, 0, f.squash];
  const cInv: Mat2 = [1, -f.shear / f.squash, 0, 1 / f.squash];
  const st = Math.pow(f.scale, t);
  return mul2(mul2(c, rotScale(f.theta * t, st, st)), cInv);
}

// Flow xforms about `hub`, sharing `weight` equally. `powers` = FLOW_POWERS for
// a continuous flow, [1] for a discrete (stepped) one.
function flowXforms(
  f: FlowSpec, hub: readonly [number, number], powers: readonly number[],
  weight: number, color: number, colorSpeed: number,
): Xform[] {
  return powers.map(t =>
    xform(weight / powers.length, color, colorSpeed,
      affineAbout(flowMatrix(f, t), hub, hub), [{ name: 'linear', amount: 1 }]));
}

// A layer is one flow plus the seeds that feed it. Several layers share a
// flame through xaos (Xform.chaos): after any xform, the next one is either a
// seed (of any layer) or a flow *of the current layer* — so each seed's strand
// is carried only by its own layer's flow, and independent strand systems with
// different hubs and directions overlap in one image.
type Layer = { flows: Xform[]; seeds: Xform[] };

// `wFlow` is the per-step probability of continuing along the flow; the flows'
// total weight is set so that holds given all seeds together weigh `seedTotal`.
function flowWeight(wFlow: number, seedTotal: number): number {
  return seedTotal * wFlow / (1 - wFlow);
}

function assembleLayers(layers: Layer[]): Xform[] {
  const all: Xform[] = [];
  const meta: Array<{ layer: number; seed: boolean }> = [];
  layers.forEach((l, li) => {
    for (const f of l.flows) { all.push(f); meta.push({ layer: li, seed: false }); }
    for (const s of l.seeds) { all.push(s); meta.push({ layer: li, seed: true }); }
  });
  if (layers.length > 1) {
    all.forEach((xf, i) => {
      xf.chaos = meta.map(m => (m.seed || m.layer === meta[i].layer ? 1 : 0));
    });
  }
  return all;
}

// Hub of layer g: the first sits at the origin, later ones are offset so the
// layers' spirals cross instead of nesting.
function layerHub(rng: Rng, g: number): [number, number] {
  return g === 0 ? [0, 0] : polarPt(range(rng, 0.25, 0.95), range(rng, 0, 2 * Math.PI));
}

// A collapse seed: squeezes the whole attractor onto a thin sliver at `at`.
// The sliver carries the attractor's own projected density — a striated line —
// and the flow then drags each striation out into a strand. Self-consistent
// bundles of strands are the fixed point of that loop.
function collapseSeed(
  rng: Rng, weight: number, color: number, at: readonly [number, number], radialAngle: number,
  length: readonly [number, number],
): Xform {
  const along  = range(rng, length[0], length[1]);
  const across = rng() < 0.3 ? 0 : range(rng, 0.002, 0.03);
  // Lie roughly across the flow (radial ± 35°) so strands separate.
  const phi = radialAngle + range(rng, -0.6, 0.6);
  const psi = range(rng, 0, Math.PI);
  const l   = mul2(rotScale(phi, along, across), rotScale(-psi, 1, 1));
  return xform(weight, color, range(rng, 0.8, 1), affineAbout(l, [0, 0], at), LINEAR);
}

// A bud: a tiny (possibly zero-size) copy of the whole attractor placed at `at`.
// Under a continuous flow each bud draws one strand — a hairline when the bud
// is a point, a tapering blade (with the attractor's own detail inside it) when
// it has some size.
function bud(
  rng: Rng, weight: number, color: number, at: readonly [number, number],
  size: number, aspect: number,
): Xform {
  const l = rotScale(range(rng, 0, 2 * Math.PI), size, size * aspect);
  return xform(weight, color, range(rng, 0.85, 1), affineAbout(l, [0, 0], at), LINEAR);
}

type Draft = { xforms: Xform[]; finalXform?: Xform };

// silk — a continuous flow fed by tufts of point-like buds (each bud → one
// hairline strand) and, usually, one collapse seed (a faint striated sheet
// behind the strands). The lens bends the bundle.
const SILK_BUD_BUDGET = 54;   // strands per flame, shared across layers

function buildSilk(rng: Rng): Draft {
  const win     = colorWindow(rng);
  const nLayers = pickWeighted(rng, [[1, 0.3], [2, 0.45], [3, 0.25]] as const);
  const layers: Layer[] = [];

  for (let g = 0; g < nLayers; g++) {
    const hub = layerHub(rng, g);
    const flow: FlowSpec = {
      theta:  sign(rng) * range(rng, 0.004, 0.04),
      scale:  range(rng, 0.984, 0.997),
      shear:  range(rng, -0.5, 0.5),
      squash: range(rng, 0.6, 1.0),
    };
    const wFlow = range(rng, 0.982, 0.995);
    const share = range(rng, 0.6, 1.4) / nLayers;       // this layer's slice of the seed weight
    // Each layer owns a slice [c0, c1] of the palette window.
    const c0 = g / nLayers;
    const c1 = (g + 1) / nLayers;
    const flows = flowXforms(flow, hub, FLOW_POWERS, flowWeight(wFlow, 1), win.at(c1),
      Math.min(0.08, 2.2 * (1 - wFlow)));

    // Combs: collapse seeds of assorted lengths. A comb carries the projection
    // of every strand in the flame, so each one re-draws the whole bundle in
    // miniature — a few combs turn dozens of strands into hundreds.
    const combs     = 1 + pickIdx(rng, 4);
    const combShare = range(rng, 0.25, 0.5);

    const tufts     = 1 + pickIdx(rng, 2);
    const perTuft   = Math.max(6, Math.floor(SILK_BUD_BUDGET / (nLayers * tufts)));
    const baseAngle = range(rng, 0, 2 * Math.PI);
    const budDefs: Array<{ at: [number, number]; color: number; w: number; size: number }> = [];
    for (let t = 0; t < tufts; t++) {
      const angle  = baseAngle + t * range(rng, 0.6, 2.4);
      const radius = range(rng, 0.7, 1.3);
      // Buds lie along a short segment roughly across the flow.
      const dir    = angle + range(rng, -0.7, 0.7);
      const span   = range(rng, 0.15, 0.65);
      const count  = Math.max(6, Math.round(perTuft * range(rng, 0.6, 1)));
      for (let b = 0; b < count; b++) {
        const u = rng() * 2 - 1;                       // position along the segment
        budDefs.push({
          at: [
            hub[0] + radius * Math.cos(angle) + Math.cos(dir) * span * u,
            hub[1] + radius * Math.sin(angle) + Math.sin(dir) * span * u,
          ],
          color: win.at(c0 + (c1 - c0) * (0.1 + 0.6 * (u * 0.5 + 0.5))),
          w:     rng() < 0.15 ? range(rng, 2, 4) : range(rng, 0.4, 1.4),   // a few accent strands
          size:  rng() < 0.45 ? 0 : range(rng, 0.0006, 0.005),
        });
      }
    }
    const budTotal = budDefs.reduce((s, b) => s + b.w, 0);
    const seeds = budDefs.map(b =>
      bud(rng, share * (1 - combShare) * b.w / budTotal, b.color, b.at, b.size, 1));
    for (let k = 0; k < combs; k++) {
      const angle = baseAngle + range(rng, -0.6, 2.6);
      const at    = polarPt(range(rng, 0.6, 1.3), angle);
      // Mostly short: a long comb starts its sheet on a visibly straight edge.
      const long  = rng() < 0.12;
      seeds.push(collapseSeed(rng, share * combShare / combs, win.at(c0 + (c1 - c0) * rng() * 0.6),
        [hub[0] + at[0], hub[1] + at[1]], angle, long ? [0.25, 0.5] : [0.05, 0.22]));
    }
    layers.push({ flows, seeds });
  }
  return { xforms: assembleLayers(layers), finalXform: buildLens(rng, 0.75) };
}

// fan — one *stepped* flow (a single power → discrete images) fed by a long
// collapse seed: rays fanning around a hub, with a small bud for feathering.
function buildFan(rng: Rng): Draft {
  const win  = colorWindow(rng);
  const flow: FlowSpec = {
    theta:  sign(rng) * range(rng, 0.018, 0.07),
    scale:  range(rng, 0.972, 0.995),
    shear:  range(rng, -0.4, 0.4),
    squash: range(rng, 0.65, 1.0),
  };
  const wFlow  = range(rng, 0.93, 0.975);
  const wSeed  = 1 - wFlow;
  const xforms = flowXforms(flow, [0, 0], [1], wFlow, win.at(1), Math.min(0.12, 2.2 * wSeed));

  const angle   = range(rng, 0, 2 * Math.PI);
  const at      = polarPt(range(rng, 0.6, 1.1), angle);
  const feather = range(rng, 0.2, 0.5);
  xforms.push(collapseSeed(rng, wSeed * (1 - feather), win.at(0), at, angle, [0.5, 0.95]));
  xforms.push(bud(rng, wSeed * feather, win.at(0.35),
    polarPt(range(rng, 0.5, 1.1), angle + range(rng, 0.4, 1.6)), range(rng, 0.12, 0.3), range(rng, 0.4, 1)));
  return { xforms, finalXform: buildLens(rng, 0.5) };
}

// plume — a continuous flow fed by a few *sized* buds arranged on an arc. Each
// bud is swept into a blade that tapers toward the flow's hub; because a bud is
// a small copy of the whole attractor, every blade carries the feathering of
// the entire figure inside it.
function buildPlume(rng: Rng): Draft {
  const win     = colorWindow(rng);
  const nLayers = rng() < 0.55 ? 2 : 1;
  const layers: Layer[] = [];

  for (let g = 0; g < nLayers; g++) {
    const hub = layerHub(rng, g);
    const flow: FlowSpec = {
      theta:  sign(rng) * range(rng, 0.002, 0.022),
      scale:  range(rng, 0.974, 0.992),
      shear:  range(rng, -0.5, 0.5),
      squash: range(rng, 0.6, 1.0),
    };
    const wFlow = range(rng, 0.965, 0.99);
    const share = range(rng, 0.6, 1.4) / nLayers;
    const c0 = g / nLayers;
    const c1 = (g + 1) / nLayers;
    const flows = flowXforms(flow, hub, FLOW_POWERS, flowWeight(wFlow, 1), win.at(c1),
      Math.min(0.1, 2.2 * (1 - wFlow)));

    // Blades: short, slightly thick slivers lying across the flow, spaced along
    // an arc. Each is swept into a tapering vane striped with the projection of
    // the whole figure (the "barbs").
    const blades    = 6 + pickIdx(rng, 12);
    const baseAngle = range(rng, 0, 2 * Math.PI);
    const arc       = range(rng, 0.7, 2.8);
    const radius    = range(rng, 0.75, 1.2);
    const size      = range(rng, 0.03, 0.14);
    const thick     = range(rng, 0.04, 0.3);
    const weights: number[] = [];
    for (let i = 0; i < blades; i++) weights.push(range(rng, 0.5, 1.5));
    const wTotal = weights.reduce((s, w) => s + w, 0);
    // A few point buds add bright hairline quills among the blades.
    const quills     = pickIdx(rng, 7);
    const quillShare = quills > 0 ? range(rng, 0.1, 0.3) : 0;
    const seeds: Xform[] = [];
    for (let i = 0; i < blades; i++) {
      const u     = i / (blades - 1);
      const angle = baseAngle + arc * (u - 0.5) + range(rng, -0.06, 0.06);
      const at    = polarPt(radius * range(rng, 0.8, 1.2), angle);
      const len   = size * range(rng, 0.6, 1.4);
      const l     = mul2(rotScale(angle + range(rng, -0.6, 0.6), len, len * thick),
                         rotScale(-range(rng, 0, Math.PI), 1, 1));
      seeds.push(xform(share * (1 - quillShare) * weights[i] / wTotal,
        win.at(c0 + (c1 - c0) * u * 0.7), range(rng, 0.85, 1),
        affineAbout(l, [0, 0], [hub[0] + at[0], hub[1] + at[1]]), LINEAR));
    }
    for (let q = 0; q < quills; q++) {
      const angle = baseAngle + arc * (rng() - 0.5);
      const at    = polarPt(radius * range(rng, 0.8, 1.25), angle);
      seeds.push(bud(rng, share * quillShare / quills, win.at(c0 + (c1 - c0) * rng()),
        [hub[0] + at[0], hub[1] + at[1]], 0, 1));
    }
    layers.push({ flows, seeds });
  }
  return { xforms: assembleLayers(layers), finalXform: buildLens(rng, 0.6) };
}

// foam — a spiral, a spherical inversion and (usually) a streak. The inversion
// maps the empty space outside the bounded attractor to a disc *inside* it: a
// round hole with a hard bright rim. The linear xforms then copy that hole at
// every scale and shear it into ellipses.
function buildFoam(rng: Rng): Draft {
  const win = colorWindow(rng);
  const xforms: Xform[] = [];

  // A *weak* contraction: successive copies overlap into continuous membrane.
  // Strong contraction (s ≲ 0.75) separates the copies into fractal dust — fog
  // instead of film.
  const s1 = range(rng, 0.8, 0.96);
  const a1 = range(rng, 0.85, 1.18);
  xforms.push(xform(
    range(rng, 0.4, 0.6), win.at(0), range(rng, 0.15, 0.4),
    affineAbout(rotScale(range(rng, 0, 2 * Math.PI), s1 * a1, s1 / a1), [0, 0], polarPt(range(rng, 0, 0.6), range(rng, 0, 2 * Math.PI))),
    LINEAR,
  ));

  const s2  = range(rng, 0.7, 1.5);
  const lin = rng() < 0.4 ? range(rng, 0.03, 0.18) : 0;
  const sph: VariationEntry[] = [{ name: 'spherical', amount: 1 - lin }];
  if (lin > 0) sph.push({ name: 'linear', amount: lin });
  xforms.push(xform(
    range(rng, 0.28, 0.5), win.at(1), range(rng, 0.4, 0.8),
    affineAbout(rotScale(range(rng, 0, 2 * Math.PI), s2, s2), [0, 0], polarPt(range(rng, 0.3, 1.2), range(rng, 0, 2 * Math.PI))),
    sph,
  ));

  if (rng() < 0.7) {
    // Streak: long in one axis, thin in the other — the fibres across membranes.
    xforms.push(xform(
      range(rng, 0.08, 0.2), win.at(0.5), range(rng, 0.2, 0.6),
      affineAbout(rotScale(range(rng, 0, 2 * Math.PI), range(rng, 0.88, 0.97), range(rng, 0.12, 0.4)), [0, 0], polarPt(range(rng, 0, 0.5), range(rng, 0, 2 * Math.PI))),
      LINEAR,
    ));
  }
  if (rng() < 0.3) {
    const s4 = range(rng, 0.6, 1.2);
    xforms.push(xform(
      range(rng, 0.08, 0.2), win.at(0.75), range(rng, 0.3, 0.7),
      affineAbout(rotScale(range(rng, 0, 2 * Math.PI), s4, s4), [0, 0], polarPt(range(rng, 0.2, 1.0), range(rng, 0, 2 * Math.PI))),
      [{ name: pick(rng, ['spherical', 'bubble', 'eyefish'] as const), amount: 1 }],
    ));
  }
  return { xforms, finalXform: buildLens(rng, 0.25) };
}

// veil — a rotating linear contraction plus one or two smooth nonlinear folds,
// one dominant variation each (no 50/50 mixes — those are what turn to mud).
function buildVeil(rng: Rng): Draft {
  const win = colorWindow(rng);
  const xforms: Xform[] = [];

  const s1 = range(rng, 0.72, 0.93);
  xforms.push(xform(
    range(rng, 0.4, 0.55), win.at(0), range(rng, 0.1, 0.3),
    affineAbout(rotScale(sign(rng) * range(rng, 0.3, 1.2), s1, s1 * range(rng, 0.8, 1)), [0, 0], polarPt(range(rng, 0, 0.5), range(rng, 0, 2 * Math.PI))),
    LINEAR,
  ));

  const folds = rng() < 0.6 ? 2 : 1;
  for (let i = 0; i < folds; i++) {
    const v   = foldVar(rng);
    const amt = range(rng, 0.75, 1);
    const s   = range(rng, 0.7, 1.2);
    const vars: VariationEntry[] = [{ ...v, amount: amt }];
    if (amt < 0.97) vars.push({ name: 'linear', amount: 1 - amt });
    xforms.push(xform(
      i === 0 ? range(rng, 0.25, 0.4) : range(rng, 0.1, 0.25),
      win.at(i === 0 ? 1 : 0.5), range(rng, 0.3, 0.7),
      affineAbout(rotScale(range(rng, 0, 2 * Math.PI), s, s * range(rng, 0.75, 1)), [0, 0], polarPt(range(rng, 0, 0.8), range(rng, 0, 2 * Math.PI))),
      vars,
    ));
  }
  return { xforms, finalXform: buildLens(rng, 0.2) };
}

const BUILDERS: Record<FlameStyle, (rng: Rng) => Draft> = {
  silk: buildSilk, fan: buildFan, plume: buildPlume, foam: buildFoam, veil: buildVeil,
};

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

// Fallback genome used when every style is exhausted — known non-degenerate.
function fallbackGenome(): FlameGenome {
  return {
    xforms: [
      xform(0.5, 0.0, 0.5, [0.5, 0.0, 0.2, 0.0, 0.5, 0.1],
        [{ name: 'spherical', amount: 0.6 }, { name: 'linear', amount: 0.4 }]),
      xform(0.5, 1.0, 0.5, [-0.5, 0.3, -0.2, -0.3, 0.5, -0.1],
        [{ name: 'swirl', amount: 0.7 }, { name: 'linear', amount: 0.3 }]),
    ],
    palette:      'grad-blue-gold',
    brightness:   4,
    gamma:        3,
    ...RENDER_DEFAULTS,
    sampleBudget: SAMPLE_BUDGET,
  };
}

function normaliseWeights(xforms: Xform[]): void {
  const total = xforms.reduce((s, xf) => s + xf.weight, 0);
  for (const xf of xforms) xf.weight /= total;
}

export type FlameGenerateOptions = {
  // Force a style instead of drawing one (visual QA / tests). The structural
  // rng stream still spends the style draw, so the rest of the genome matches
  // what the seed would produce had it drawn that style.
  style?: FlameStyle;
};

export type GeneratedFlame = {
  genome: FlameGenome;
  view:   FlameView;
  style:  FlameStyle | 'fallback';
  // Composition metrics of the winning candidate (absent for the fallback).
  // Diagnostic only — never serialized into the preset.
  composition?: Composition;
};

// Produce a deterministic FlameGenome + composed view from `seed`.
// Same seed always → same result; different seed → different result (G4).
export function randomizeFlameGenomeWithView(
  seed: number,
  opts: FlameGenerateOptions = {},
): GeneratedFlame {
  const rng = mulberry32(seed);

  // 1. style  2. palette  3. view rotation — fixed order, one draw each (+1 for the angle).
  const drawn    = pickWeighted(rng, FLAME_STYLES.map(s => [s, STYLE_WEIGHTS[s]] as const));
  const palette  = pick(rng, GRADIENT_NAMES) as FlamePaletteName;
  const rotation = rng() < 0.55 ? 0 : sign(rng) * range(rng, 0.15, 0.75);

  // Style order: the chosen style first, then the rest as fallbacks.
  const first  = opts.style ?? drawn;
  const styles = [first, ...FLAME_STYLES.filter(s => s !== first)];

  for (const style of styles) {
    let best: { draft: Draft; comp: Composition } | null = null;
    for (let i = 0; i < CANDIDATES; i++) {
      const draft = BUILDERS[style](rng);
      normaliseWeights(draft.xforms);
      const probeGenome: FlameGenome = {
        ...draft, palette, brightness: 4, gamma: STYLE_GAMMA[style],
        ...RENDER_DEFAULTS, sampleBudget: SAMPLE_BUDGET,
      };
      // Probe seed derived from `seed` — independent of the structural stream.
      const probe = iterate(probeGenome, (seed ^ 0x9e3779b9) + i, PROBE_SAMPLES);
      const comp  = composeView(probe, rotation);
      if (comp && (!best || comp.score > best.comp.score)) best = { draft, comp };
    }
    if (!best || best.comp.score < MIN_SCORE) continue;

    const gamma = STYLE_GAMMA[style];
    const genome: FlameGenome = {
      xforms: best.draft.xforms,
      ...(best.draft.finalXform ? { finalXform: best.draft.finalXform } : {}),
      palette,
      brightness: 4,
      gamma,
      ...RENDER_DEFAULTS,
      sampleBudget: SAMPLE_BUDGET,
    };
    // Exposure from the image the renderer will actually accumulate: same
    // (genome, seed) stream, framed by the chosen view.
    const exposure = autoExposure(
      iterate(genome, seed, EXPOSURE_SAMPLES), best.comp.view, gamma, EXPOSE_TARGET, EXPOSE_PCT,
    );
    genome.brightness = Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, exposure.brightness));
    return { genome, view: best.comp.view, style, composition: best.comp };
  }

  return { genome: fallbackGenome(), view: { zoom: 1.0, center: [0, 0], rotation: 0 }, style: 'fallback' };
}

// Genome-only variant (kept for tests / callers that frame separately).
export function randomizeFlameGenome(seed: number, opts: FlameGenerateOptions = {}): FlameGenome {
  return randomizeFlameGenomeWithView(seed, opts).genome;
}

// Wrap the genome in a complete FractalPreset (renderer:'flame') with the
// composed view — the attractor fills the frame like the reference images.
export function randomizeFlamePreset(seed: number, opts: FlameGenerateOptions = {}): FractalPreset {
  const { genome, view } = randomizeFlameGenomeWithView(seed, opts);
  return {
    ...DEFAULT_PRESET,
    version:   3,
    name:      `Flame #${seed >>> 0}`,
    seed,
    renderer:  'flame',
    flame:     genome,
    view:      { zoom: view.zoom, center: view.center, rotation: view.rotation },
    // Flames are tone-mapped by FlameTonemapPass (hue-preserving, display-referred);
    // a second filmic curve would only desaturate them, so tonemap is 'none'.
    // A light bloom gives the hot cores their glow without fattening hairlines.
    effects:   {
      ...DEFAULT_PRESET.effects,
      glow: 0.3, bloomThreshold: 0.75, bloomIntensity: 0.18, vignette: 0.12, grain: 0, tonemap: 'none',
    },
    animation: { enabled: false, speed: DEFAULT_PRESET.animation.speed, drift: DEFAULT_PRESET.animation.drift },
  };
}
