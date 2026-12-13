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
// and, from the larger reference set (297 artworks):
//
//   rosette — a motif repeated round a centre on a spiral flow   (pinwheels, starbursts, woven rings)
//   nebula  — overlapping contractions with a wisp of a fold     (cloud, smoke, fire)
//   aurora  — a straight flow fed by soft line seeds             (curtains and shafts of light)
//   shell   — a stepped flow copying one soft petal              (nautilus spirals, fans of leaves)
//
// Each style is a small parameterised builder. A seed picks a style, builds a
// handful of candidates, scores each one on a coarse image-space probe
// (flameAnalysis.composeView), keeps the best, then frames and exposes it.
//
// Determinism contract:
//   • One mulberry32(seed) stream drives every structural choice, in a fixed
//     order: style (exactly one draw, whatever `opts` restricts it to) →
//     palette → view rotation → candidates (each builder draws a fixed sequence
//     for a given branch).
//   • Probes run the real chaos game (chaosGame.iterate) with seeds derived
//     from `seed` — they never touch the structural stream, so adding or
//     resizing a probe cannot change which genome a seed produces.
//   • Framing and exposure are pure functions of probe samples.

import { mulberry32 } from '../randomizer/seededRandom.js';
import { iterate } from './chaosGame.js';
import { composeView, autoExposure } from './flameAnalysis.js';
import type { Composition, CompositionScorer, FlameView } from './flameAnalysis.js';
import { GRADIENT_NAMES, getGradientBytes } from './gradientPalettes.js';
import type {
  FlameGenome, FractalPreset, FlamePaletteName, VariationEntry, Xform,
} from '../app/preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';

type Rng    = () => number;
type Affine = [number, number, number, number, number, number];
type Mat2   = [number, number, number, number];   // [a, b, d, e] — row-major 2×2

export const FLAME_STYLES = [
  'silk', 'fan', 'plume', 'foam', 'veil',
  // flame styles added with the 297-artwork reference set (ids are appended, never reordered)
  'rosette', 'nebula', 'aurora', 'shell',
] as const;
export type FlameStyle = typeof FLAME_STYLES[number];

// User-facing names. `label` is what the style menu shows and what a generated
// preset is named after; `hint` is the one-line description beside it.
export const FLAME_STYLE_INFO: Record<FlameStyle, { label: string; hint: string }> = {
  silk:    { label: 'Silk',    hint: 'Bundles of fine hairline strands sweeping along a spiral' },
  fan:     { label: 'Fan',     hint: 'Evenly stepped rays fanning out around a hub' },
  plume:   { label: 'Plume',   hint: 'Feathers and ribbons: broad blades tapering into a curl' },
  foam:    { label: 'Aperture', hint: 'Glowing membranes and rings around dark openings' },
  veil:    { label: 'Veil',    hint: 'Translucent folded sheets with bright creases' },
  rosette: { label: 'Rosette', hint: 'A motif repeated around a centre: pinwheels, starbursts and woven rings' },
  nebula:  { label: 'Nebula',  hint: 'Wall-to-wall cloud: smoke, fire and cosmic dust' },
  aurora:  { label: 'Aurora',  hint: 'Curtains and shafts of light converging on a point' },
  shell:   { label: 'Shell',   hint: 'Overlapping petals winding into a spiral' },
};

// Relative odds of each style for a random seed ("Any").
// Every style is in this pool; a restricted draw (`opts.styles`) renormalises
// the same weights over the allowed subset.
// Kept within 2× of one another: a plain Generate should show every family.
// A style that is not good enough for this pool does not ship at all.
const STYLE_WEIGHTS: Record<FlameStyle, number> = {
  silk: 0.14, fan: 0.08, plume: 0.13, foam: 0.10, veil: 0.14,
  rosette: 0.11, nebula: 0.10, aurora: 0.10, shell: 0.10,
};

// Candidates built per seed (best composition wins) and the score below which a
// candidate is not worth showing. If a style produces nothing usable the
// generator moves on to the next style rather than settling.
const CANDIDATES = 7;
const MIN_SCORE  = 0.22;
// Styles whose builder misses more often get more tries per seed. (Their
// genomes are a handful of xforms, so a candidate costs little.)
const STYLE_CANDIDATES: Partial<Record<FlameStyle, number>> = { foam: 14 };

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
  rosette: 3.0, nebula: 3.4, aurora: 2.8, shell: 3.2,
};
const EXPOSE_TARGET = 1.0;
const EXPOSE_PCT    = 0.95;
// A style made of broad, smooth light has no dense lines to carry the image:
// exposed at the 95th percentile its sheets sit low on the palette and the
// frame reads as a dim wash. Exposing a lower percentile lets the cores of the
// shafts reach full colour and bloom toward white (highlightPower).
const STYLE_EXPOSE_PCT: Partial<Record<FlameStyle, number>> = { aurora: 0.72 };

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

// rosette — a spiral flow about the origin fed by a small motif of
// seeds that is repeated at every 1/n turn. A pure spiral (no shear, no squash)
// commutes with rotation, so only the *seeds* need copying — the flow xforms are
// shared — and the invariant measure is exactly n-fold symmetric with every arm
// coloured alike. Often a mirror-image twin layer (counter-rotating flow,
// reflected seeds, kept apart by xaos) is added: the two sets of arms cross
// into a guilloche. A centred, rotation-symmetric lens may turn the figure
// inside out. Two shortcuts that do NOT give symmetry: one rotation xform (the
// set is symmetric but copy k gets weight p^k — one bright arm, the rest
// fading) and `genome.symmetry` (it recolours each sector by its index).
const ROSETTE_MAX_XFORMS = 96;

function buildRosette(rng: Rng): Draft {
  const win    = colorWindow(rng);
  const order  = pick(rng, [3, 4, 5, 5, 6, 6, 7, 8, 8, 10, 12] as const);
  const twin   = rng() < 0.55;
  const sector = 2 * Math.PI / order;
  // The spiral is set by its pitch — turns per e-fold of radius — not by the
  // step angle: at a fixed angle a slower contraction winds the arms into a
  // gramophone record. A near-zero pitch gives straight rays: a starburst.
  const scale = range(rng, 0.978, 0.995);
  const pitch = rng() < 0.15 ? range(rng, 0, 0.02) : range(rng, 0.06, 0.45);
  const flow: FlowSpec = {
    theta:  sign(rng) * pitch * 2 * Math.PI * -Math.log(scale),
    scale,
    shear:  0,
    squash: 1,
  };
  const wFlow = range(rng, 0.975, 0.993);

  // The motif: a few seeds inside one sector. Points draw hairlines, slivers
  // draw blades (see the flow note above).
  // Blades only, or blades with hairlines between them. (Never hairlines alone:
  // a rosette has room for only a few per sector, and a few hairlines are a
  // dim, empty frame.)
  const bladesP = pick(rng, [0.5, 0.5, 0.5, 1, 1] as const);
  const wanted  = bladesP === 1 ? 2 + pickIdx(rng, 4) : 5 + pickIdx(rng, 7);
  // Every seed is copied `order` times per layer; keep the genome under
  // ROSETTE_MAX_XFORMS (preset size, xaos rows and the chaos game's xform scan
  // all grow with it).
  const nLayers = twin ? 2 : 1;
  const room    = Math.floor((ROSETTE_MAX_XFORMS - nLayers * FLOW_POWERS.length) / (nLayers * order));
  const count   = Math.max(1, Math.min(wanted, room));
  const a0      = range(rng, 0, 2 * Math.PI);
  const motif: Array<{ at: [number, number]; l: Mat2; color: number; w: number; speed: number }> = [];
  for (let j = 0; j < count; j++) {
    const at    = polarPt(range(rng, 0.55, 1.25), a0 + sector * rng());
    const blade = rng() < bladesP;
    const len   = blade ? range(rng, 0.03, 0.13) : (rng() < 0.5 ? 0 : range(rng, 0.0006, 0.004));
    const thick = blade ? range(rng, 0.04, 0.3) : 1;
    motif.push({
      at,
      l: mul2(rotScale(range(rng, 0, 2 * Math.PI), len, len * thick), rotScale(-range(rng, 0, Math.PI), 1, 1)),
      color: win.at(count === 1 ? 0.3 : 0.75 * j / (count - 1)),
      w:     range(rng, 0.5, 1.5) * (blade ? 1.6 : 1),
      speed: range(rng, 0.85, 1),
    });
  }
  const wTotal = motif.reduce((sum, m) => sum + m.w, 0);

  const layers: Layer[] = [];
  for (let g = 0; g < nLayers; g++) {
    const mirrored = g === 1;
    const f: FlowSpec = mirrored ? { ...flow, theta: -flow.theta } : flow;
    const flows = flowXforms(f, [0, 0], FLOW_POWERS, flowWeight(wFlow, 1), win.at(1),
      Math.min(0.08, 2.2 * (1 - wFlow)));
    const seeds: Xform[] = [];
    for (let k = 0; k < order; k++) {
      const rot = rotScale(sector * k, 1, 1);
      const sym: Mat2 = mirrored ? mul2(rot, [1, 0, 0, -1]) : rot;
      for (const m of motif) {
        const l  = mul2(sym, m.l);
        const at: [number, number] = [sym[0] * m.at[0] + sym[1] * m.at[1], sym[2] * m.at[0] + sym[3] * m.at[1]];
        seeds.push(xform(m.w / (wTotal * order * nLayers), m.color, m.speed,
          affineAbout(l, [0, 0], at), LINEAR));
      }
    }
    layers.push({ flows, seeds });
  }

  // A lens centred on the origin whose variation commutes with rotation keeps
  // the symmetry. Inversion sends the arms outward, off the frame edges.
  const lens = pickWeighted(rng, [
    [null, 0.4], ['spherical', 0.25], ['swirl', 0.15], ['bubble', 0.1], ['eyefish', 0.1],
  ] as const);
  const draft: Draft = { xforms: assembleLayers(layers) };
  if (lens) {
    const sc = range(rng, 0.7, 1.4);
    draft.finalXform = xform(1, 0, 0, affineAbout(rotScale(0, sc, sc), [0, 0], [0, 0]), [{ name: lens, amount: 1 }]);
  }
  return draft;
}

// nebula — three to five overlapping contractions, each mostly linear with a
// small wisp of a smooth variation. Their similarity dimension is ≥ 2, so the
// attractor fills the plane with fractal density variation: cloud, not line.
// Mottled colour (moderate colorSpeed) gives the hot and cold regions.
const WISP_VARS: ReadonlyArray<readonly [VarMaker, number]> = [
  // Deliberately no inversions or spirals (spherical, spiral, handkerchief, polar):
  // even a small share of those draws rings and loops — a veil, not a cloud.
  [mk('swirl'), 2.5], [mk('sinusoidal'), 3], [mk('horseshoe'), 1.5],
  [mk('bent'), 1], [mk('heart'), 1.5],
  [(rng) => ({ name: 'curl', amount: 1, params: { c1: range(rng, -0.9, 0.9), c2: range(rng, -0.5, 0.5) } }), 3],
  [(rng) => ({
    name: 'waves2', amount: 1,
    params: {
      freqx: range(rng, 1.5, 5), scalex: range(rng, 0.1, 0.45),
      freqy: range(rng, 1.5, 5), scaley: range(rng, 0.1, 0.45),
    },
  }), 4],
];

function buildNebula(rng: Rng): Draft {
  const win = colorWindow(rng);
  const n   = 3 + pickIdx(rng, 3);
  const xforms: Xform[] = [];
  for (let i = 0; i < n; i++) {
    const s    = range(rng, 0.56, 0.9);
    const wisp = pickWeighted(rng, WISP_VARS)(rng);
    const amt  = range(rng, 0.08, 0.38);
    xforms.push(xform(
      range(rng, 0.6, 1.4), win.at(i / (n - 1)), range(rng, 0.25, 0.6),
      affineAbout(rotScale(range(rng, 0, 2 * Math.PI), s, s * range(rng, 0.7, 1)), [0, 0],
        polarPt(range(rng, 0.1, 0.9), range(rng, 0, 2 * Math.PI))),
      [{ name: 'linear', amount: 1 - amt }, { ...wisp, amount: amt }],
    ));
  }
  return { xforms };
}

// A cloud is judged on filling the frame with varied density; it has no drawn
// lines, so the default score's coherence and hairline-detail terms would
// reject every one of them.
const nebulaScore: CompositionScorer = (m) => {
  const covTerm    = Math.min(1, m.coverage / 0.85);
  const concTerm   = m.concentration > 0.3 ? Math.max(0, 1 - (m.concentration - 0.3) / 0.4) : 1;
  const structTerm = Math.min(1, m.structure / 0.45);
  const frameTerm  = Math.min(1, m.inFrame / 0.5);
  const balance    = 0.5 + 0.5 * Math.min(1, m.balance / 0.6);
  const detailTerm = 0.5 + 0.5 * Math.min(1, m.detail / 0.5);
  return covTerm * covTerm * concTerm * (0.3 + 0.7 * structTerm) * frameTerm * balance * detailTerm;
};

// aurora — a continuous, nearly straight flow fed by soft *line* seeds lying
// across it. A line under a continuous flow is a sheet (see the flow note
// above), so each seed becomes a curtain of light that narrows to the flow's
// hub. The line is a gaussian blur stretched by its post-affine — brightest in
// the middle, fading to nothing at both ends — so a curtain has no hard side
// edges (a collapse seed of the same shape gives cut-paper triangles). Point
// buds strung along each line draw the bright rays inside the curtains.
function buildAurora(rng: Rng): Draft {
  const win     = colorWindow(rng);
  const nLayers = rng() < 0.45 ? 2 : 1;
  const layers: Layer[] = [];

  for (let g = 0; g < nLayers; g++) {
    const hub = layerHub(rng, g);
    const flow: FlowSpec = {
      theta:  sign(rng) * range(rng, 0, 0.012),
      scale:  range(rng, 0.976, 0.992),
      shear:  range(rng, -0.4, 0.4),
      squash: range(rng, 0.55, 1.0),
    };
    const wFlow = range(rng, 0.975, 0.992);
    const share = range(rng, 0.6, 1.4) / nLayers;
    const c0 = g / nLayers;
    const c1 = (g + 1) / nLayers;
    const flows = flowXforms(flow, hub, FLOW_POWERS, flowWeight(wFlow, 1), win.at(c1),
      Math.min(0.08, 2.2 * (1 - wFlow)));

    // Several *narrow* curtains with dark between them: one wide curtain is a
    // flat, low-contrast wash.
    const curtains  = 3 + pickIdx(rng, 4);
    const baseAngle = range(rng, 0, 2 * Math.PI);
    const arc       = range(rng, 0.8, 2.3);
    const rayShare  = range(rng, 0.3, 0.55);
    const perLine   = 2 + pickIdx(rng, 5);          // rays per curtain
    const seeds: Xform[] = [];
    for (let i = 0; i < curtains; i++) {
      const u      = curtains === 1 ? 0.5 : i / (curtains - 1);
      const angle  = baseAngle + arc * (u - 0.5) + range(rng, -0.1, 0.1);
      const at: [number, number] = [
        hub[0] + range(rng, 0.85, 1.3) * Math.cos(angle),
        hub[1] + range(rng, 0.85, 1.3) * Math.sin(angle),
      ];
      const along  = range(rng, 0.07, 0.32);        // gaussian σ ≈ 0.58 × this
      // Thick enough that a curtain *begins* softly: a thin line starts its sheet
      // on a ruler-straight edge.
      const across = Math.min(along * 0.8, range(rng, 0.05, 0.22));
      // Across the flow: tangential, give or take.
      const phi   = angle + Math.PI / 2 + range(rng, -0.5, 0.5);
      const color = win.at(c0 + (c1 - c0) * u * 0.8);
      seeds.push(xform(share * (1 - rayShare) * range(rng, 0.6, 1.4) / curtains,
        color, range(rng, 0.8, 1), [0, 0, 0, 0, 0, 0], [{ name: 'gaussian_blur', amount: 1 }],
        affineAbout(rotScale(phi, along, across), [0, 0], at)));
      for (let q = 0; q < perLine; q++) {
        const t = (rng() * 2 - 1) * along * 0.9;
        seeds.push(bud(rng, share * rayShare * range(rng, 0.4, 1.6) / (curtains * perLine),
          win.at(c0 + (c1 - c0) * rng()),
          [at[0] + Math.cos(phi) * t, at[1] + Math.sin(phi) * t], 0, 1));
      }
    }
    layers.push({ flows, seeds });
  }
  return { xforms: assembleLayers(layers), finalXform: buildLens(rng, 0.2) };
}

// shell — a *stepped* flow with a large turn per step, fed by a soft petal: a
// blurred disc (it ignores its input, so the petal is clean rather than a
// miniature of the whole figure) stretched and placed by its post-affine. The
// flow copies the petal round a logarithmic spiral, each copy smaller than the
// last: a nautilus, a pinwheel, a fan of overlapping translucent leaves.
function buildShell(rng: Rng): Draft {
  const win  = colorWindow(rng);
  const flow: FlowSpec = {
    theta:  sign(rng) * range(rng, 0.1, 0.42),
    scale:  range(rng, 0.9, 0.975),
    shear:  range(rng, -0.25, 0.25),
    squash: range(rng, 0.75, 1.0),
  };
  const wFlow  = range(rng, 0.88, 0.955);
  const wSeed  = 1 - wFlow;
  const xforms = flowXforms(flow, [0, 0], [1], wFlow, win.at(1), Math.min(0.2, 2.2 * wSeed));

  const angle  = range(rng, 0, 2 * Math.PI);
  const radius = range(rng, 0.85, 1.15);
  const petals = 1 + pickIdx(rng, 2);
  const rim    = range(rng, 0.15, 0.4);            // share of seed weight drawn as petal edges
  for (let k = 0; k < petals; k++) {
    const a      = angle + k * range(rng, 0.5, 2.6);
    const at     = polarPt(radius * range(rng, 0.85, 1.1), a);
    const length = range(rng, 0.35, 0.75);
    // No wider than about one angular step, or the petals merge into fog.
    const width  = Math.min(length * 0.5, radius * Math.abs(flow.theta) * range(rng, 0.45, 1.25));
    const tilt   = a + range(rng, -0.7, 0.7);
    // Petal body: unit disc → ellipse, long axis roughly radial.
    xforms.push(xform(
      wSeed * (1 - rim) / petals, win.at(0.15 + 0.5 * k), range(rng, 0.7, 1),
      [0, 0, 0, 0, 0, 0], [{ name: rng() < 0.5 ? 'blur' : 'gaussian_blur', amount: 1 }],
      affineAbout(rotScale(tilt, length, width), [0, 0], at),
    ));
    // Petal edge: the whole figure squeezed onto the petal's long axis.
    const l = mul2(rotScale(tilt, length, rng() < 0.5 ? 0 : range(rng, 0.002, 0.02)),
                   rotScale(-range(rng, 0, Math.PI), 1, 1));
    xforms.push(xform(wSeed * rim / petals, win.at(0), range(rng, 0.8, 1),
      affineAbout(l, [0, 0], [at[0] + Math.cos(tilt + Math.PI / 2) * width * 0.9, at[1] + Math.sin(tilt + Math.PI / 2) * width * 0.9]),
      LINEAR));
  }
  // No lens: the spiral is the figure, and a bent one reads as a mistake.
  return { xforms };
}

const BUILDERS: Record<FlameStyle, (rng: Rng) => Draft> = {
  silk: buildSilk, fan: buildFan, plume: buildPlume, foam: buildFoam, veil: buildVeil,
  rosette: buildRosette, nebula: buildNebula, aurora: buildAurora, shell: buildShell,
};

// Styles that judge their candidates by their own standard (default otherwise).
const STYLE_SCORER: Partial<Record<FlameStyle, CompositionScorer>> = {
  nebula: nebulaScore,
};

// Styles that are light rather than line. Their xform colours are moved, as a
// block, to the brightest stretch of the palette: squeezed to at most
// LUMINOUS_SPAN of it (order and spacing kept, so the colour relationships a
// builder set up survive) and slid to where the mean luminance is highest. A
// curtain of light drawn from the navy end of a gradient is a dark smear, and
// no exposure setting rescues it.
const LUMINOUS_STYLES: ReadonlySet<FlameStyle> = new Set<FlameStyle>(['aurora']);
const LUMINOUS_SPAN = 0.4;

// Pure function of (xforms, palette): no rng, so it cannot disturb the
// structural stream.
function moveToBrightest(xforms: Xform[], palette: string): void {
  const bytes = getGradientBytes(palette);
  const luma  = (t: number): number => {
    const i = Math.min(255, Math.max(0, Math.round(t * 255))) * 3;
    return (0.2126 * bytes[i] + 0.7152 * bytes[i + 1] + 0.0722 * bytes[i + 2]) / 255;
  };
  let lo = 1;
  let hi = 0;
  for (const xf of xforms) {
    lo = Math.min(lo, xf.color);
    hi = Math.max(hi, xf.color);
  }
  const span  = hi - lo;
  const width = Math.min(span, LUMINOUS_SPAN);
  const place = (c: number, start: number): number =>
    span > 0 ? start + (c - lo) * (width / span) : start;

  const STEPS = 64;
  let bestStart = lo;
  let bestLuma  = -1;
  for (let k = 0; k <= STEPS; k++) {
    const start = (1 - width) * (k / STEPS);
    let sum = 0;
    let w   = 0;
    for (const xf of xforms) {
      const influence = xf.weight * xf.colorSpeed;
      sum += influence * luma(place(xf.color, start));
      w   += influence;
    }
    const mean = w > 0 ? sum / w : 0;
    if (mean > bestLuma + 1e-9) { bestLuma = mean; bestStart = start; }
  }
  for (const xf of xforms) xf.color = Math.min(1, Math.max(0, place(xf.color, bestStart))) + 0;
}

// Styles whose figure is symmetric about the IFS origin: the view is centred
// there (the composer still chooses the zoom).
const CENTRED_STYLES: ReadonlySet<FlameStyle> = new Set<FlameStyle>(['rosette']);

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
  // Exactly one style. Shorthand for `styles: [style]`; wins if both are given.
  style?: FlameStyle;
  // The styles the seed may draw from, with the usual weights renormalised over
  // them. Absent or empty = every style ("Any"); unknown ids are ignored.
  // Either way the structural rng stream spends exactly one draw on the style,
  // so the rest of the genome is what the seed would produce had it drawn that
  // style unprompted.
  styles?: readonly FlameStyle[];
};

export const FLAME_STYLE_WEIGHTS: Readonly<Record<FlameStyle, number>> = STYLE_WEIGHTS;

// The allowed styles, in FLAME_STYLES order, without duplicates or unknown ids.
function allowedStyles(opts: FlameGenerateOptions): FlameStyle[] {
  if (opts.style !== undefined && FLAME_STYLES.includes(opts.style)) return [opts.style];
  const wanted = new Set<string>(opts.styles ?? []);
  const allowed = FLAME_STYLES.filter(s => wanted.has(s));
  return allowed.length > 0 ? allowed : [...FLAME_STYLES];
}

export type GeneratedFlame = {
  genome: FlameGenome;
  view:   FlameView;
  style:  FlameStyle | 'fallback';
  // Composition metrics of the winning candidate (absent for the fallback).
  // Diagnostic only — never serialized into the preset.
  composition?: Composition;
};

// The order styles are tried in: the drawn style first; if it yields nothing
// above MIN_SCORE, the other allowed styles, and only then the rest.
export function flameStyleOrder(first: FlameStyle, allowed: readonly FlameStyle[]): FlameStyle[] {
  return [
    first,
    ...allowed.filter(s => s !== first),
    ...FLAME_STYLES.filter(s => s !== first && !allowed.includes(s)),
  ];
}

// Produce a deterministic FlameGenome + composed view from `seed`.
// Same seed always → same result; different seed → different result (G4).
export function randomizeFlameGenomeWithView(
  seed: number,
  opts: FlameGenerateOptions = {},
): GeneratedFlame {
  const rng = mulberry32(seed);

  // 1. style  2. palette  3. view rotation — fixed order, one draw each (+1 for the angle).
  const allowed  = allowedStyles(opts);
  const first    = pickWeighted(rng, allowed.map(s => [s, STYLE_WEIGHTS[s]] as const));
  const palette  = pick(rng, GRADIENT_NAMES) as FlamePaletteName;
  const rotation = rng() < 0.55 ? 0 : sign(rng) * range(rng, 0.15, 0.75);

  const styles = flameStyleOrder(first, allowed);

  for (const style of styles) {
    let best: { draft: Draft; comp: Composition } | null = null;
    const tries = STYLE_CANDIDATES[style] ?? CANDIDATES;
    for (let i = 0; i < tries; i++) {
      const draft = BUILDERS[style](rng);
      normaliseWeights(draft.xforms);
      const probeGenome: FlameGenome = {
        ...draft, palette, brightness: 4, gamma: STYLE_GAMMA[style],
        ...RENDER_DEFAULTS, sampleBudget: SAMPLE_BUDGET,
      };
      // Probe seed derived from `seed` — independent of the structural stream.
      const probe = iterate(probeGenome, (seed ^ 0x9e3779b9) + i, PROBE_SAMPLES);
      const comp  = composeView(probe, rotation, STYLE_SCORER[style]);
      if (comp && (!best || comp.score > best.comp.score)) best = { draft, comp };
    }
    if (!best || best.comp.score < MIN_SCORE) continue;
    if (CENTRED_STYLES.has(style)) best.comp.view = { ...best.comp.view, center: [0, 0] };
    if (LUMINOUS_STYLES.has(style)) moveToBrightest(best.draft.xforms, palette);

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
      iterate(genome, seed, EXPOSURE_SAMPLES), best.comp.view, gamma, EXPOSE_TARGET,
      STYLE_EXPOSE_PCT[style] ?? EXPOSE_PCT,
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
  const { genome, view, style } = randomizeFlameGenomeWithView(seed, opts);
  return {
    ...DEFAULT_PRESET,
    version:   3,
    // Named after the style actually produced (a forced style can fall through).
    name:      `${style === 'fallback' ? 'Flame' : FLAME_STYLE_INFO[style].label} #${seed >>> 0}`,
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
