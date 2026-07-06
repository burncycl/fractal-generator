import { z } from 'zod';
import { PALETTES } from '../shaders/palettes.js';
import { CMAP_NAMES } from '../flame/cmapPalettes.js';
import type { PaletteName, FlamePaletteName } from '../app/preset.js';

export const CURRENT_VERSION = 3;

const FractalTypeSchema = z.enum(['mandelbrot', 'julia', 'burningShip']);
const ColorModeSchema   = z.enum(['smoothIter', 'distanceEstimate', 'orbitTrap']);
const TonemapSchema     = z.enum(['aces', 'reinhard', 'none']);

const paletteKeys = Object.keys(PALETTES) as [PaletteName, ...PaletteName[]];
const PaletteNameSchema = z.enum(paletteKeys);

// Flame palettes: IQ-cosine names PLUS the Apophysis cmap LUT names (flame-only).
// z.custom so the inferred output is FlamePaletteName (the cmap names are a
// `cmap-${number}` template-literal type that a plain z.enum would widen to string).
const flamePaletteSet = new Set<string>([...paletteKeys, ...CMAP_NAMES]);
const FlamePaletteNameSchema = z.custom<FlamePaletteName>(
  (v) => typeof v === 'string' && flamePaletteSet.has(v),
  { message: 'invalid flame palette name' },
);

const VariationNameSchema = z.enum([
  'linear', 'sinusoidal', 'spherical', 'swirl', 'horseshoe',
  'polar', 'disc', 'hyperbolic', 'eyefish', 'bubble',
  'handkerchief', 'exponential', 'juliascope',
]);

const VariationParamsSchema = z.record(z.string(), z.number().finite());

const VariationEntrySchema = z.object({
  name:   VariationNameSchema,
  amount: z.number(),
  params: VariationParamsSchema.optional(),
}).superRefine((entry, ctx) => {
  if (entry.name === 'juliascope' && entry.params) {
    const power = entry.params['power'];
    const dist  = entry.params['dist'];
    if (power !== undefined && (!Number.isInteger(power) || power < 1 || power > 8)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'juliascope power must be an integer in [1, 8]' });
    }
    if (dist !== undefined && (dist < -2 || dist > 2)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'juliascope dist must be in [-2, 2]' });
    }
  }
});

const AffineCoefsSchema = z.tuple([
  z.number(), z.number(), z.number(), z.number(), z.number(), z.number(),
]);

const XformSchema = z.object({
  weight:     z.number().min(0),
  color:      z.number().min(0).max(1),
  colorSpeed: z.number().min(0).max(1),
  coefs:      AffineCoefsSchema,
  post:       AffineCoefsSchema.optional(),
  variations: z.array(VariationEntrySchema),
});

const FlameGenomeSchema = z.object({
  xforms: z.array(XformSchema).superRefine((xforms, ctx) => {
    const totalWeight = xforms.reduce((s, x) => s + x.weight, 0);
    if (totalWeight <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'at least one xform must have weight > 0' });
    }
  }),
  finalXform:     XformSchema.optional(),
  palette:        FlamePaletteNameSchema,
  brightness:     z.number().min(0.1).max(4),
  gamma:          z.number().min(1.0).max(6.0),
  gammaThreshold: z.number().min(0).max(1),
  vibrancy:       z.number().min(0).max(2),
  sampleBudget:   z.number().min(1e4).max(5e7),
  symmetry:       z.number().int().min(1).optional(),  // rotational count; chaosGame divides by (symmetry-1)
  // flam3 density-estimation params (estimator_radius/curve/minimum).
  // Optional: absent → renderer defaults; deRadius = 0 disables the DE pass.
  deRadius:       z.number().min(0).max(20).optional(),
  deCurve:        z.number().min(0).max(1).optional(),
  deMinRadius:    z.number().min(0).max(20).optional(),
});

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
  renderer:  z.enum(['shader-fractal', 'flame']),
  flame:     FlameGenomeSchema.optional(),
  fractal:   FractalConfigSchema,
  view:      ViewConfigSchema,
  color:     ColorConfigSchema,
  effects:   EffectsConfigSchema,
  animation: AnimationConfigSchema,
  quality:   QualityConfigSchema,
  export:    ExportConfigSchema,
}).superRefine((preset, ctx) => {
  // A flame preset MUST carry a genome — otherwise the renderer would silently fall
  // through to the escape-time path (Phase 1 contract; Acceptance 3). Reject instead.
  if (preset.renderer === 'flame' && preset.flame === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['flame'],
      message: "renderer 'flame' requires a flame genome",
    });
  }
});
