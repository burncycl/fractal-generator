// Fractal-flame variation library — pure TypeScript, no GL.
// Formulas ported from apophysis-7x/src/Flame/XForm.pas and the flam3 standard.
// Each variation: f(x, y) → (x', y'). The chaos game weights and sums these
// per-xform: output = sum(entry.amount * variation(x, y)).
//
// RNG contract — draws per application, taken from the chaos game's single
// shared mulberry32 stream (determinism is centralized there):
//   juliascope, julian ......... 1 draw   (pre-image branch)
//   blur, square ............... 2 draws
//   radial_blur ................ 4 draws
//   gaussian_blur .............. 5 draws  (angle, then 4 for the radius)
//   every other variation ...... 0 draws
//
// Two entry points share one implementation:
//   compileVariations(entries) + applyCompiled(cv, x, y, rng)  — allocation-free
//     hot path used by the chaos game (result in the module-level VAR_OUT).
//   applyVariations(entries, x, y, rng) — convenience tuple API (tests, tools).

import type { VariationEntry, VariationName, VariationParams } from '../app/preset.js';

export type Rng = () => number; // uniform float in [0, 1)

const EPSILON = 1e-10;
const TWO_PI  = 2 * Math.PI;

// ---------------------------------------------------------------------------
// Variation ids (dense, stable within a build — never serialized)
// ---------------------------------------------------------------------------

const V_LINEAR = 0, V_SINUSOIDAL = 1, V_SPHERICAL = 2, V_SWIRL = 3, V_HORSESHOE = 4,
  V_POLAR = 5, V_DISC = 6, V_HYPERBOLIC = 7, V_EYEFISH = 8, V_BUBBLE = 9,
  V_HANDKERCHIEF = 10, V_EXPONENTIAL = 11, V_JULIASCOPE = 12,
  // flame-v3 additions
  V_JULIAN = 13, V_CURL = 14, V_GAUSSIAN_BLUR = 15, V_BLUR = 16, V_SQUARE = 17,
  V_CYLINDER = 18, V_SPIRAL = 19, V_DIAMOND = 20, V_HEART = 21, V_EX = 22,
  V_BENT = 23, V_FISHEYE = 24, V_COSINE = 25, V_TANGENT = 26, V_POWER = 27,
  V_CROSS = 28, V_PDJ = 29, V_WAVES2 = 30, V_ELLIPTIC = 31, V_RADIAL_BLUR = 32,
  V_HEMISPHERE = 33, V_FOCI = 34;

const VARIATION_IDS: Record<VariationName, number> = {
  linear: V_LINEAR, sinusoidal: V_SINUSOIDAL, spherical: V_SPHERICAL, swirl: V_SWIRL,
  horseshoe: V_HORSESHOE, polar: V_POLAR, disc: V_DISC, hyperbolic: V_HYPERBOLIC,
  eyefish: V_EYEFISH, bubble: V_BUBBLE, handkerchief: V_HANDKERCHIEF,
  exponential: V_EXPONENTIAL, juliascope: V_JULIASCOPE,
  julian: V_JULIAN, curl: V_CURL, gaussian_blur: V_GAUSSIAN_BLUR, blur: V_BLUR,
  square: V_SQUARE, cylinder: V_CYLINDER, spiral: V_SPIRAL, diamond: V_DIAMOND,
  heart: V_HEART, ex: V_EX, bent: V_BENT, fisheye: V_FISHEYE, cosine: V_COSINE,
  tangent: V_TANGENT, power: V_POWER, cross: V_CROSS, pdj: V_PDJ, waves2: V_WAVES2,
  elliptic: V_ELLIPTIC, radial_blur: V_RADIAL_BLUR, hemisphere: V_HEMISPHERE, foci: V_FOCI,
};

// Parameter slots per parametric variation: [name, default] × up to 4.
// Unlisted variations take no parameters. Defaults apply to absent params.
const PARAM_SLOTS: Partial<Record<VariationName, ReadonlyArray<readonly [string, number]>>> = {
  juliascope:  [['power', 3], ['dist', 1]],
  julian:      [['power', 3], ['dist', 1]],
  curl:        [['c1', 0.5], ['c2', 0]],
  pdj:         [['a', 1], ['b', 1], ['c', 1], ['d', 1]],
  waves2:      [['freqx', 2], ['scalex', 0.3], ['freqy', 2], ['scaley', 0.3]],
  radial_blur: [['angle', 0], ['strength', 0.3]],
};

// ---------------------------------------------------------------------------
// Compiled form — flat typed arrays, one slot per variation entry
// ---------------------------------------------------------------------------

export type CompiledVariations = {
  readonly n:       number;
  readonly ids:     Int32Array;
  readonly amounts: Float64Array;
  readonly params:  Float64Array;   // 4 slots per entry (see PARAM_SLOTS)
};

export function compileVariations(entries: readonly VariationEntry[]): CompiledVariations {
  const n       = entries.length;
  const ids     = new Int32Array(n);
  const amounts = new Float64Array(n);
  const params  = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    const e = entries[i];
    ids[i]     = VARIATION_IDS[e.name];
    amounts[i] = e.amount;
    const slots = PARAM_SLOTS[e.name];
    if (slots) {
      const p: VariationParams | undefined = e.params;
      for (let k = 0; k < slots.length; k++) {
        params[i * 4 + k] = p?.[slots[k][0]] ?? slots[k][1];
      }
    }
  }
  return { n, ids, amounts, params };
}

// Result of the last applyCompiled() call. Module-level scalars instead of a
// returned tuple: the chaos game calls this ~10⁸ times per image.
export const VAR_OUT = { x: 0, y: 0 };

// Apply all weighted entries of one xform to (x, y); writes VAR_OUT.
export function applyCompiled(cv: CompiledVariations, x: number, y: number, rng: Rng): void {
  let ox = 0;
  let oy = 0;
  const { n, ids, amounts, params } = cv;

  for (let i = 0; i < n; i++) {
    const w = amounts[i];
    let vx = 0;
    let vy = 0;

    switch (ids[i]) {
      case V_LINEAR:
        vx = x; vy = y;
        break;

      case V_SINUSOIDAL:
        vx = Math.sin(x); vy = Math.sin(y);
        break;

      case V_SPHERICAL: {            // reflect through the unit circle
        const k = 1 / (x * x + y * y + EPSILON);
        vx = x * k; vy = y * k;
        break;
      }

      case V_SWIRL: {                // rotate by r² radians
        const R2 = x * x + y * y;
        const s = Math.sin(R2);
        const c = Math.cos(R2);
        vx = x * s - y * c; vy = x * c + y * s;
        break;
      }

      case V_HORSESHOE: {            // (x²−y², 2xy) / r  (complex z²/|z|)
        const k = 1 / (Math.sqrt(x * x + y * y) + EPSILON);
        vx = (x - y) * (x + y) * k; vy = 2 * x * y * k;
        break;
      }

      case V_POLAR:                  // (angle, radius − 1)
        vx = Math.atan2(y, x) / Math.PI;
        vy = Math.sqrt(x * x + y * y) - 1;
        break;

      case V_DISC: {
        const k  = Math.atan2(y, x) / Math.PI;
        const pr = Math.PI * Math.sqrt(x * x + y * y);
        vx = Math.sin(pr) * k; vy = Math.cos(pr) * k;
        break;
      }

      case V_HYPERBOLIC:             // per XForm.pas
        vx = x / (x * x + y * y + EPSILON); vy = y;
        break;

      case V_EYEFISH: {
        const k = 2 / (Math.sqrt(x * x + y * y) + 1);
        vx = k * x; vy = k * y;
        break;
      }

      case V_BUBBLE: {
        const k = 4 / (x * x + y * y + 4);
        vx = k * x; vy = k * y;
        break;
      }

      case V_HANDKERCHIEF: {         // (r·sin(θ+r), r·cos(θ−r))
        const R = Math.sqrt(x * x + y * y);
        const T = Math.atan2(y, x);
        vx = R * Math.sin(T + R); vy = R * Math.cos(T - R);
        break;
      }

      case V_EXPONENTIAL: {          // e^(x−1) · (cos πy, sin πy)
        const e = Math.exp(x - 1);
        vx = e * Math.cos(Math.PI * y); vy = e * Math.sin(Math.PI * y);
        break;
      }

      case V_JULIASCOPE: {
        // Ported verbatim from apophysis-7x/src/Variations/varJuliaScope.pas:
        //   rnd := random(rN);  even rnd → (2π·rnd + θ)/N ; odd rnd → (2π·rnd − θ)/N
        //   r := pow(r2, dist/N/2)
        const N    = Math.max(1, Math.round(params[i * 4]));
        const dist = params[i * 4 + 1];
        const R2   = x * x + y * y;
        const T    = Math.atan2(y, x);
        const rnd  = Math.floor(rng() * N);
        const angle = ((rnd & 1) === 0)
          ? (TWO_PI * rnd + T) / N
          : (TWO_PI * rnd - T) / N;
        const rad = Math.pow(Math.max(R2, 0), dist / (2 * N));
        vx = rad * Math.cos(angle); vy = rad * Math.sin(angle);
        break;
      }

      case V_JULIAN: {
        // flam3 var32_juliaN_generic. power may be negative (inverting branch);
        // 0 is treated as 1. rnd picks one of |power| pre-images.
        let N = Math.round(params[i * 4]);
        if (N === 0) N = 1;
        const dist = params[i * 4 + 1];
        const rN   = Math.abs(N);
        const rnd  = Math.floor(rng() * rN);
        const angle = (Math.atan2(y, x) + TWO_PI * rnd) / N;
        const rad   = Math.pow(x * x + y * y + EPSILON, dist / (2 * N));
        vx = rad * Math.cos(angle); vy = rad * Math.sin(angle);
        break;
      }

      case V_CURL: {
        const c1 = params[i * 4];
        const c2 = params[i * 4 + 1];
        const re = 1 + c1 * x + c2 * (x * x - y * y);
        const im = c1 * y + 2 * c2 * x * y;
        const k  = 1 / (re * re + im * im + EPSILON);
        vx = (x * re + y * im) * k; vy = (y * re - x * im) * k;
        break;
      }

      case V_GAUSSIAN_BLUR: {        // ignores (x, y): gaussian splat at the origin
        const ang = TWO_PI * rng();
        const rad = rng() + rng() + rng() + rng() - 2;
        vx = rad * Math.cos(ang); vy = rad * Math.sin(ang);
        break;
      }

      case V_BLUR: {                 // ignores (x, y): centre-weighted unit disc
        const ang = TWO_PI * rng();
        const rad = rng();
        vx = rad * Math.cos(ang); vy = rad * Math.sin(ang);
        break;
      }

      case V_SQUARE:                 // ignores (x, y): uniform unit square
        vx = rng() - 0.5; vy = rng() - 0.5;
        break;

      case V_CYLINDER:
        vx = Math.sin(x); vy = y;
        break;

      case V_SPIRAL: {
        const R = Math.sqrt(x * x + y * y) + EPSILON;
        const T = Math.atan2(y, x);
        vx = (Math.cos(T) + Math.sin(R)) / R; vy = (Math.sin(T) - Math.cos(R)) / R;
        break;
      }

      case V_DIAMOND: {
        const R = Math.sqrt(x * x + y * y);
        const T = Math.atan2(y, x);
        vx = Math.sin(T) * Math.cos(R); vy = Math.cos(T) * Math.sin(R);
        break;
      }

      case V_HEART: {
        const R = Math.sqrt(x * x + y * y);
        const a = Math.atan2(y, x) * R;
        vx = R * Math.sin(a); vy = -R * Math.cos(a);
        break;
      }

      case V_EX: {
        const R  = Math.sqrt(x * x + y * y);
        const T  = Math.atan2(y, x);
        const n0 = Math.sin(T + R);
        const n1 = Math.cos(T - R);
        const m0 = n0 * n0 * n0 * R;
        const m1 = n1 * n1 * n1 * R;
        vx = m0 + m1; vy = m0 - m1;
        break;
      }

      case V_BENT:
        vx = x < 0 ? 2 * x : x; vy = y < 0 ? y / 2 : y;
        break;

      case V_FISHEYE: {              // eyefish with swapped axes
        const k = 2 / (Math.sqrt(x * x + y * y) + 1);
        vx = k * y; vy = k * x;
        break;
      }

      case V_COSINE:
        vx =  Math.cos(Math.PI * x) * Math.cosh(y);
        vy = -Math.sin(Math.PI * x) * Math.sinh(y);
        break;

      case V_TANGENT:
        vx = Math.sin(x) / Math.cos(y); vy = Math.tan(y);
        break;

      case V_POWER: {
        const R  = Math.sqrt(x * x + y * y) + EPSILON;
        const st = y / R;
        const k  = Math.pow(R, st);
        vx = k * (x / R); vy = k * st;
        break;
      }

      case V_CROSS: {
        const s = x * x - y * y;
        const k = Math.sqrt(1 / (s * s + EPSILON));
        vx = x * k; vy = y * k;
        break;
      }

      case V_PDJ:
        vx = Math.sin(params[i * 4]     * y) - Math.cos(params[i * 4 + 1] * x);
        vy = Math.sin(params[i * 4 + 2] * x) - Math.cos(params[i * 4 + 3] * y);
        break;

      case V_WAVES2:
        vx = x + params[i * 4 + 1] * Math.sin(y * params[i * 4]);
        vy = y + params[i * 4 + 3] * Math.sin(x * params[i * 4 + 2]);
        break;

      case V_ELLIPTIC: {
        const tmp  = y * y + x * x + 1;
        const x2   = 2 * x;
        const xmax = 0.5 * (Math.sqrt(tmp + x2) + Math.sqrt(tmp - x2));
        const a    = x / xmax;
        let   b    = 1 - a * a;
        let   ssx  = xmax - 1;
        b   = b   < 0 ? 0 : Math.sqrt(b);
        ssx = ssx < 0 ? 0 : Math.sqrt(ssx);
        const k = 1 / (Math.PI / 2);
        vx = k * Math.atan2(a, b);
        vy = y > 0 ? k * Math.log(xmax + ssx) : -k * Math.log(xmax + ssx);
        break;
      }

      case V_RADIAL_BLUR: {
        // flam3 radial_blur: `angle` blends zoom blur (0) ↔ spin blur (1);
        // `strength` is the gaussian width (flam3 ties it to the variation weight).
        const ang  = params[i * 4] * (Math.PI / 2);
        const spin = Math.sin(ang);
        const zoom = Math.cos(ang);
        const g    = params[i * 4 + 1] * (rng() + rng() + rng() + rng() - 2);
        const R    = Math.sqrt(x * x + y * y);
        const T    = Math.atan2(y, x) + spin * g;
        const rz   = zoom * g - 1;
        vx = R * Math.cos(T) + rz * x; vy = R * Math.sin(T) + rz * y;
        break;
      }

      case V_HEMISPHERE: {
        const k = 1 / Math.sqrt(x * x + y * y + 1);
        vx = x * k; vy = y * k;
        break;
      }

      case V_FOCI: {
        const ex  = 0.5 * Math.exp(x);
        const enx = 0.25 / ex;
        const k   = 1 / (ex + enx - Math.cos(y) + EPSILON);
        vx = (ex - enx) * k; vy = Math.sin(y) * k;
        break;
      }
    }

    ox += w * vx;
    oy += w * vy;
  }

  VAR_OUT.x = ox;
  VAR_OUT.y = oy;
}

// ---------------------------------------------------------------------------
// Convenience API
// ---------------------------------------------------------------------------

// Apply all weighted variation entries for a single xform to point (x, y).
// Returns the accumulated [x', y'] = sum(entry.amount * variation(x, y)).
export function applyVariations(
  entries: readonly VariationEntry[],
  x: number,
  y: number,
  rng: Rng,
): [number, number] {
  applyCompiled(compileVariations(entries), x, y, rng);
  return [VAR_OUT.x, VAR_OUT.y];
}

// All variation names (schema enum + randomizer pools derive from this).
export const VARIATION_NAMES = Object.keys(VARIATION_IDS) as VariationName[];

// Variations that draw from the rng stream (blur family + julia pre-image pickers).
export const RNG_VARIATIONS: ReadonlySet<VariationName> = new Set<VariationName>([
  'juliascope', 'julian', 'gaussian_blur', 'blur', 'square', 'radial_blur',
]);
