// Canonical palette definitions — the SINGLE source of truth (decision #1).
// GLSL receives (a,b,c,d) as vec3 uniforms; there is NO hardcoded palette table in GLSL.
// The Zod schema enum and Tweakpane dropdown both derive from Object.keys(PALETTES).
// Formula: color = a + b * cos(2π * (c * t + d))   (IQ cosine palette)

import type { PaletteName } from '../app/preset.js';

export type PaletteCoeffs = {
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
  d: [number, number, number];
};

export const PALETTES: Record<PaletteName, PaletteCoeffs> = {
  spectral: {
    a: [0.5, 0.5, 0.5],
    b: [0.5, 0.5, 0.5],
    c: [1.0, 1.0, 1.0],
    d: [0.00, 0.33, 0.67],
  },
  neon: {
    a: [0.5, 0.5, 0.5],
    b: [0.5, 0.5, 0.5],
    c: [2.0, 1.0, 1.0],
    d: [0.50, 0.20, 0.25],
  },
  aurora: {
    a: [0.5, 0.5, 0.5],
    b: [0.5, 0.5, 0.5],
    c: [1.0, 1.0, 0.5],
    d: [0.80, 0.90, 0.30],
  },
  fire: {
    a: [0.5, 0.25, 0.05],
    b: [0.5, 0.25, 0.10],
    c: [1.0, 0.80, 0.80],
    d: [0.00, 0.15, 0.20],
  },
  ice: {
    a: [0.40, 0.55, 0.70],
    b: [0.35, 0.30, 0.30],
    c: [0.80, 0.80, 0.80],
    d: [0.30, 0.40, 0.50],
  },
  monochrome: {
    a: [0.5, 0.5, 0.5],
    b: [0.5, 0.5, 0.5],
    c: [1.0, 1.0, 1.0],
    d: [0.00, 0.00, 0.00],
  },
  cyberpunk: {
    a: [0.50, 0.20, 0.50],
    b: [0.50, 0.40, 0.50],
    c: [1.00, 0.80, 1.00],
    d: [0.00, 0.33, 0.67],
  },
  'deep-space': {
    a: [0.10, 0.10, 0.30],
    b: [0.30, 0.20, 0.50],
    c: [0.50, 0.50, 0.50],
    d: [0.00, 0.10, 0.30],
  },
  pastel: {
    a: [0.70, 0.60, 0.65],
    b: [0.30, 0.30, 0.30],
    c: [0.80, 0.80, 0.80],
    d: [0.00, 0.25, 0.50],
  },
  'high-contrast': {
    a: [0.5, 0.5, 0.5],
    b: [0.5, 0.5, 0.5],
    c: [1.0, 0.7, 0.4],
    d: [0.00, 0.15, 0.20],
  },
  'aurora-fire': {
    a: [0.50, 0.35, 0.10],
    b: [0.50, 0.40, 0.30],
    c: [0.80, 0.70, 0.60],
    d: [0.00, 0.25, 0.65],
  },
};
