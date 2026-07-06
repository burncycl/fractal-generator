// Fractal-flame variation library — pure TypeScript, no GL.
// Formulas ported from apophysis-7x/src/Flame/XForm.pas and the flam3 standard.
// Each variation: f(x, y) → (x', y'). The chaos game weights and sums these
// per-xform: output = sum(entry.amount * variation(x, y)).
//
// RNG contract: only `juliascope` consumes the RNG (one draw per application).
// All other variations ignore `rng`. The chaos game passes its single shared
// mulberry32 stream so determinism is centralized.

import type { VariationEntry, VariationName, VariationParams } from '../app/preset.js';

export type Rng = () => number; // uniform float in [0, 1)

const EPSILON = 1e-10;

// ---------------------------------------------------------------------------
// Internal helpers — computed once per (x, y) call
// ---------------------------------------------------------------------------

function r2(x: number, y: number): number { return x * x + y * y; }
function r(x: number, y: number): number  { return Math.sqrt(r2(x, y)); }
function theta(x: number, y: number): number { return Math.atan2(y, x); }

// ---------------------------------------------------------------------------
// Individual variation functions
// ---------------------------------------------------------------------------

function linear(x: number, y: number): [number, number] {
  return [x, y];
}

function sinusoidal(x: number, y: number): [number, number] {
  return [Math.sin(x), Math.sin(y)];
}

// spherical: reflect through unit circle
function spherical(x: number, y: number): [number, number] {
  const k = 1 / (r2(x, y) + EPSILON);
  return [x * k, y * k];
}

// swirl: rotate by r2 radians
function swirl(x: number, y: number): [number, number] {
  const R2 = r2(x, y);
  const s = Math.sin(R2);
  const c = Math.cos(R2);
  return [x * s - y * c, x * c + y * s];
}

// horseshoe: (x²-y², 2xy) / r  (like complex z²/|z|)
function horseshoe(x: number, y: number): [number, number] {
  const k = 1 / (r(x, y) + EPSILON);
  return [(x - y) * (x + y) * k, 2 * x * y * k];
}

// polar: maps to (angle, radius-1)
function polar(x: number, y: number): [number, number] {
  return [theta(x, y) / Math.PI, r(x, y) - 1];
}

// disc: remap angle via disc folding
function disc(x: number, y: number): [number, number] {
  const k = theta(x, y) / Math.PI;
  const pr = Math.PI * r(x, y);
  return [Math.sin(pr) * k, Math.cos(pr) * k];
}

// hyperbolic: per XForm.pas formula
function hyperbolic(x: number, y: number): [number, number] {
  return [x / (r2(x, y) + EPSILON), y];
}

// eyefish: 2/(r+1) scale
function eyefish(x: number, y: number): [number, number] {
  const k = 2 / (r(x, y) + 1);
  return [k * x, k * y];
}

// bubble: 4/(r2+4) scale
function bubble(x: number, y: number): [number, number] {
  const k = 4 / (r2(x, y) + 4);
  return [k * x, k * y];
}

// handkerchief: flam3-standard (r·sin(θ+r), r·cos(θ-r))
function handkerchief(x: number, y: number): [number, number] {
  const R = r(x, y);
  const T = theta(x, y);
  return [R * Math.sin(T + R), R * Math.cos(T - R)];
}

// exponential: e^(x-1) * (cos πy, sin πy)
function exponential(x: number, y: number): [number, number] {
  const e = Math.exp(x - 1);
  return [e * Math.cos(Math.PI * y), e * Math.sin(Math.PI * y)];
}

// juliascope: parametric — reads power (N) and dist from genome entry params.
// Requires one RNG draw from the chaos-game stream (determinism centralized).
// Ported verbatim from apophysis-7x/src/Variations/varJuliaScope.pas (CalcFunction):
//   rN := abs(N);  cn := dist/N/2;  rnd := random(rN);   // rnd ∈ [0, N)
//   even rnd → angle = (2π·rnd + θ)/N ;  odd rnd → angle = (2π·rnd − θ)/N
//   r := pow(r2, cn);  out := (r·cos angle, r·sin angle)
// RNG draw order: one call to rng() producing rnd ∈ [0, N).
function juliascope(
  x: number, y: number,
  rng: Rng,
  params: VariationParams | undefined,
): [number, number] {
  const N    = Math.max(1, Math.round(params?.['power'] ?? 3)); // rN = abs(N), N ≥ 1
  const dist = params?.['dist'] ?? 1;
  const R2   = r2(x, y);
  const T    = theta(x, y);
  const rnd  = Math.floor(rng() * N);              // one draw in [0, N) (random(rN))
  const angle = ((rnd & 1) === 0)
    ? (2 * Math.PI * rnd + T) / N                  // even: +θ
    : (2 * Math.PI * rnd - T) / N;                 // odd:  −θ
  const rad = Math.pow(Math.max(R2, 0), dist / (2 * N));
  return [rad * Math.cos(angle), rad * Math.sin(angle)];
}

// ---------------------------------------------------------------------------
// Dispatch map & public API
// ---------------------------------------------------------------------------

type VariationFn = (
  x: number, y: number,
  rng: Rng,
  params: VariationParams | undefined,
) => [number, number];

const VARIATION_MAP: Record<VariationName, VariationFn> = {
  linear:       (x, y) => linear(x, y),
  sinusoidal:   (x, y) => sinusoidal(x, y),
  spherical:    (x, y) => spherical(x, y),
  swirl:        (x, y) => swirl(x, y),
  horseshoe:    (x, y) => horseshoe(x, y),
  polar:        (x, y) => polar(x, y),
  disc:         (x, y) => disc(x, y),
  hyperbolic:   (x, y) => hyperbolic(x, y),
  eyefish:      (x, y) => eyefish(x, y),
  bubble:       (x, y) => bubble(x, y),
  handkerchief: (x, y) => handkerchief(x, y),
  exponential:  (x, y) => exponential(x, y),
  juliascope:   (x, y, rng, params) => juliascope(x, y, rng, params),
};

// Apply all weighted variation entries for a single xform to point (x, y).
// Returns the accumulated [x', y'] = sum(entry.amount * variation(x, y)).
export function applyVariations(
  entries: VariationEntry[],
  x: number,
  y: number,
  rng: Rng,
): [number, number] {
  let ox = 0;
  let oy = 0;
  for (const entry of entries) {
    const fn = VARIATION_MAP[entry.name];
    const [vx, vy] = fn(x, y, rng, entry.params);
    ox += entry.amount * vx;
    oy += entry.amount * vy;
  }
  return [ox, oy];
}

// Expose all variation names for use by the randomizer.
export const VARIATION_NAMES = Object.keys(VARIATION_MAP) as VariationName[];
