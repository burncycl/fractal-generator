// Pure preset → uniform mapping (AD-9: no DOM, GL, canvas, localStorage, or Date.now/RAF).
// WebGL upload lives in glUtils.ts; this file is unit-testable in Node.

import type { FractalPreset, FractalType, ColorMode, Tonemap } from '../app/preset.js';
import type { UniformValues } from './glUtils.js';
import { PALETTES } from '../shaders/palettes.js';

export type { UniformValues };

// Integer indices for uFractalType — must match the branches in fractal.frag.
// Typed as Record<FractalType, number> so TypeScript enforces exhaustiveness:
// adding a new FractalType without updating this map is a compile error.
const FRACTAL_TYPE_INT: Record<FractalType, number> = {
  mandelbrot:  0,
  julia:       1,
  burningShip: 2,
};

// uColorMode: 0 = smoothIter, 1 = distanceEstimate.
// orbitTrap is coerced to smoothIter by migrate() before parse; map it defensively.
const COLOR_MODE_INT: Record<ColorMode, number> = {
  smoothIter:       0,
  distanceEstimate: 1,
  orbitTrap:        0,  // coerced away by migration; fallback to smoothIter
};

// uTonemap: 0 = aces, 1 = reinhard, 2 = none — must match grade.frag switch.
const TONEMAP_INT: Record<Tonemap, number> = {
  aces:     0,
  reinhard: 1,
  none:     2,
};

export function presetToUniforms(
  preset: FractalPreset,
  overrides?: { effectiveIter?: number; simTime?: number },
): UniformValues {
  const pal = PALETTES[preset.color.palette];

  return {
    // View
    uZoom:            preset.view.zoom,
    uCenter:          preset.view.center,
    uRotation:        preset.view.rotation,

    // Fractal
    uFractalType:     FRACTAL_TYPE_INT[preset.fractal.type],
    uMaxIter:         overrides?.effectiveIter ?? preset.fractal.iterations,
    uBailout2:        preset.fractal.bailout * preset.fractal.bailout,
    uJuliaConst:      preset.fractal.juliaConstant,

    // Coloring (Phase 3)
    uColorMode:       COLOR_MODE_INT[preset.color.mode],
    uPalA:            pal.a,
    uPalB:            pal.b,
    uPalC:            pal.c,
    uPalD:            pal.d,
    uGradientOffset:  preset.color.gradientOffset,
    uGradientScale:   preset.color.gradientScale,
    // Optional boundary / field-line shading — absent = 0 = off (see coloring.glsl).
    uPaletteDisplay:  preset.color.paletteSpace === 'display' ? 1 : 0,
    uPaletteMirror:   preset.color.paletteWrap === 'mirror' ? 1 : 0,
    uEdgeWidth:       preset.color.edgeWidth ?? 0,
    uHalo:            preset.color.halo ?? 0,
    uStripeDensity:   preset.color.stripeDensity ?? 0,
    uStripeAmount:    preset.color.stripeAmount ?? 0,

    // Animation / effects uniforms (Phase 7)
    uTime:            overrides?.simTime ?? 0,
    uWarp:            preset.effects.warp,
    uWarpFreq:        preset.effects.warpFreq,
    uDrift:           preset.animation.drift,
    uGlow:            preset.effects.glow,

    // Grade uniforms (Phase 4) — GradePass picks these up; fractal.frag ignores them.
    uContrast:        preset.color.contrast,
    uBrightness:      preset.color.brightness,
    uTonemap:         TONEMAP_INT[preset.effects.tonemap],
    uGamma:           preset.color.gamma,
    uHueShift:        ((preset.color.hueShift ?? 0) * Math.PI) / 180,   // radians
    uSaturation:      preset.color.saturation ?? 1,
    uVignette:        preset.effects.vignette,
    uGrain:           preset.effects.grain,
    uSeed:            preset.seed,

    // Bloom uniforms (Phase 4)
    uBloomThreshold:  preset.effects.bloomThreshold,
    uBloomIntensity:  preset.effects.bloomIntensity,
  };
}
