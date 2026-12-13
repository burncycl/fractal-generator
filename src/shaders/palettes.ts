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
  // ---- Designed gradients (escape-time references). Fitted in DISPLAY space to
  // hand-picked colour stops, so they are meant for `color.paletteSpace: 'display'`
  // and `paletteWrap: 'mirror'` (they are not periodic). Generate Fractal uses them.
  'midnight-gold': {
    a: [0.425, 0.427, 0.447],
    b: [-0.456, -0.389, -0.383],
    c: [0.85, 0.95, 0.9],
    d: [0.84, 0.86, 0.04],
  },
  'ember': {
    a: [0.545, 0.775, 1.235],
    b: [-0.477, -0.775, 1.285],
    c: [0.6, 0.35, 0.25],
    d: [0.96, 0.94, 0.42],
  },
  'lagoon': {
    a: [0.36, 0.465, 0.37],
    b: [0.424, 0.331, -0.253],
    c: [0.8, 0.85, 0.9],
    d: [0.33, 0.44, 0],
  },
  'coral-reef': {
    a: [0.445, 0.482, 0.318],
    b: [0.453, -0.338, 0.457],
    c: [0.85, 0.95, 0.6],
    d: [0.34, 0.94, 0.71],
  },
  'electric': {
    a: [1.504, 1.352, 0.526],
    b: [1.544, -1.331, 0.497],
    c: [0.25, 0.25, 0.45],
    d: [0.43, 0.96, 0.56],
  },
  'frost': {
    a: [0.419, 0.435, 0.507],
    b: [-0.344, 0.346, 0.386],
    c: [0.65, 0.75, 0.55],
    d: [0.94, 0.42, 0.55],
  },
  'orchid': {
    a: [1.149, 0.503, 0.388],
    b: [0.932, 0.478, 0.533],
    c: [0.25, 0.55, 0.25],
    d: [0.46, 0.46, 0.68],
  },
  'rust-sky': {
    a: [0.508, 0.466, 0.449],
    b: [0.444, -0.42, 0.425],
    c: [0.75, 0.95, 0.8],
    d: [0.62, 0.91, 0.41],
  },
};

// The original eleven, in their original order. `randomizePreset` draws from this
// list so its seeds keep producing the same presets as palettes are added.
export const CLASSIC_PALETTE_NAMES = [
  'spectral', 'neon', 'aurora', 'fire', 'ice', 'monochrome',
  'cyberpunk', 'deep-space', 'pastel', 'high-contrast', 'aurora-fire',
] as const satisfies readonly PaletteName[];
