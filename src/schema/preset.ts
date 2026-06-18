import { z } from 'zod';
import { PALETTES } from '../shaders/palettes.js';
import type { PaletteName } from '../app/preset.js';

export const CURRENT_VERSION = 2;

const FractalTypeSchema = z.enum(['mandelbrot', 'julia', 'burningShip']);
const ColorModeSchema   = z.enum(['smoothIter', 'distanceEstimate', 'orbitTrap']);
const TonemapSchema     = z.enum(['aces', 'reinhard', 'none']);

const paletteKeys = Object.keys(PALETTES) as [PaletteName, ...PaletteName[]];
const PaletteNameSchema = z.enum(paletteKeys);

const FractalConfigSchema = z.object({
  type:          FractalTypeSchema,
  iterations:    z.number().int().positive(),
  bailout:       z.number().min(256),   // G1/AD-7: bailout ≥ 256 keeps smooth-iter math valid
  juliaConstant: z.tuple([z.number(), z.number()]),
});

const ViewConfigSchema = z.object({
  zoom:     z.number().positive(),
  center:   z.tuple([z.number(), z.number()]),
  rotation: z.number(),
});

const ColorConfigSchema = z.object({
  palette:        PaletteNameSchema,
  mode:           ColorModeSchema,
  gradientOffset: z.number(),
  gradientScale:  z.number(),
  contrast:       z.number(),
  brightness:     z.number(),
  gamma:          z.number(),
});

const EffectsConfigSchema = z.object({
  warp:           z.number(),
  warpFreq:       z.number(),
  glow:           z.number(),
  bloomThreshold: z.number(),
  bloomIntensity: z.number(),
  grain:          z.number(),
  vignette:       z.number(),
  tonemap:        TonemapSchema,
});

const AnimationConfigSchema = z.object({
  enabled: z.boolean(),
  speed:   z.number(),
  drift:   z.number(),
});

const QualityConfigSchema = z.object({
  exportSsaa: z.number().int().positive(),
});

const ExportConfigSchema = z.object({
  width:      z.number().int().positive(),
  height:     z.number().int().positive(),
  format:     z.enum(['png', 'webp']),
  timeSample: z.number(),
});

export const PresetSchema = z.object({
  version:   z.number(),
  name:      z.string(),
  seed:      z.number(),
  renderer:  z.literal('shader-fractal'),
  fractal:   FractalConfigSchema,
  view:      ViewConfigSchema,
  color:     ColorConfigSchema,
  effects:   EffectsConfigSchema,
  animation: AnimationConfigSchema,
  quality:   QualityConfigSchema,
  export:    ExportConfigSchema,
});
