// Curated per-type ranges for the seeded randomizer (Phase 8).
// Draw order is fixed: type → type-specific → shared. Reproducible from seed alone.
// Pure module — no DOM/GL/localStorage (AD-9).

import type { FractalPreset } from '../app/preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';
import { CLASSIC_PALETTE_NAMES } from '../shaders/palettes.js';
import { mulberry32 } from './seededRandom.js';

// 7 known-good Julia seed points (spec Phase 8).
export const JULIA_SEED_POINTS: ReadonlyArray<[number, number]> = [
  [-0.8,      0.156  ],
  [-0.7269,   0.1889 ],
  [-0.74543,  0.11301],
  [-0.1,      0.651  ],
  [ 0.285,    0.01   ],
  [-0.835,   -0.2321 ],
  [-0.70176, -0.3842 ],
];

function pickInt(rng: () => number, n: number): number {
  return Math.floor(rng() * n);
}

function pickFloat(rng: () => number, lo: number, hi: number): number {
  return lo + rng() * (hi - lo);
}

// Produce a deterministic FractalPreset from `seed`.
// Changing draw order is a breaking change (regenerates all random presets).
export function randomizePreset(seed: number): FractalPreset {
  const rng = mulberry32(seed);

  // Draw 1 — fractal type: uniform over {mandelbrot, julia}; never burningShip (decision #7).
  const type = rng() < 0.5 ? 'mandelbrot' : 'julia' as const;

  // Draws 2-N — type-specific view + Julia constant.
  let juliaConstant: [number, number];
  let zoom: number;
  let center: [number, number];

  if (type === 'julia') {
    const base = JULIA_SEED_POINTS[pickInt(rng, JULIA_SEED_POINTS.length)];
    juliaConstant = [
      base[0] + pickFloat(rng, -0.02, 0.02),
      base[1] + pickFloat(rng, -0.02, 0.02),
    ];
    zoom   = pickFloat(rng, 0.6, 4.0);
    center = [pickFloat(rng, -0.3, 0.3), pickFloat(rng, -0.3, 0.3)];
  } else {
    juliaConstant = [...DEFAULT_PRESET.fractal.juliaConstant];
    zoom   = pickFloat(rng, 1.0, 50.0);
    center = [pickFloat(rng, -0.9, 0.35), pickFloat(rng, -0.25, 0.25)];
  }

  // Shared draws (always in this order, after type-specific draws).
  const rotation       = pickFloat(rng, 0, 2 * Math.PI);
  const iterations     = Math.round(pickFloat(rng, 120, 400));

  // The original eleven only: this list is part of the seed contract (adding a
  // palette to PALETTES must not change what an old seed draws).
  const paletteKeys    = CLASSIC_PALETTE_NAMES;
  const palette        = paletteKeys[pickInt(rng, paletteKeys.length)];

  const mode           = rng() < 0.5 ? 'smoothIter' : 'distanceEstimate' as const;
  const gradientScale  = pickFloat(rng, 0.8, 2.0);
  const gradientOffset = pickFloat(rng, 0, 1);

  const contrast       = pickFloat(rng, 0.9, 1.4);
  const brightness     = pickFloat(rng, 0.85, 1.15);
  // gamma fixed at 1.0: artistic neutral; sRGB encode is PresentPass-only (G5).

  const warp           = pickFloat(rng, 0, 0.25);
  const glow           = pickFloat(rng, 0.3, 0.9);
  const bloomThreshold = pickFloat(rng, 0.6, 0.95);
  const bloomIntensity = pickFloat(rng, 0.3, 0.9);
  const vignette       = pickFloat(rng, 0.1, 0.5);
  const grain          = pickFloat(rng, 0, 0.06);

  return {
    ...DEFAULT_PRESET,
    seed,
    name: `Random #${seed}`,
    fractal: {
      type,
      iterations,
      bailout: DEFAULT_PRESET.fractal.bailout,
      juliaConstant,
    },
    view: { zoom, center, rotation },
    color: {
      palette,
      mode,
      gradientOffset,
      gradientScale,
      contrast,
      brightness,
      gamma: 1.0,
    },
    effects: {
      ...DEFAULT_PRESET.effects,
      warp,
      glow,
      bloomThreshold,
      bloomIntensity,
      vignette,
      grain,
      tonemap: 'aces',
    },
    animation: {
      enabled: false,
      speed: DEFAULT_PRESET.animation.speed,
      drift: DEFAULT_PRESET.animation.drift,
    },
  };
}
