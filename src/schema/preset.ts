import { z } from 'zod';
import { PALETTES } from '../shaders/palettes.js';
import { CMAP_NAMES } from '../flame/cmapPalettes.js';
import { GRADIENT_NAMES } from '../flame/gradientPalettes.js';
import { VARIATION_NAMES } from '../flame/variations.js';
import type { PaletteName, FlamePaletteName, VariationName } from '../app/preset.js';

export const CURRENT_VERSION = 3;

const FractalTypeSchema = z.enum(['mandelbrot', 'julia', 'burningShip']);
const ColorModeSchema   = z.enum(['smoothIter', 'distanceEstimate', 'orbitTrap']);
const TonemapSchema     = z.enum(['aces', 'reinhard', 'none']);

const paletteKeys = Object.keys(PALETTES) as [PaletteName, ...PaletteName[]];
const PaletteNameSchema = z.enum(paletteKeys);

// Flame palettes: IQ-cosine names PLUS the LUT families (flame-only) — Apophysis
// cmaps (`cmap-<n>`) and designed gradients (`grad-<name>`).
// z.custom so the inferred output is FlamePaletteName (the LUT names are
// template-literal types that a plain z.enum would widen to string).
const flamePaletteSet = new Set<string>([...paletteKeys, ...CMAP_NAMES, ...GRADIENT_NAMES]);
const FlamePaletteNameSchema = z.custom<FlamePaletteName>(
  (v) => typeof v === 'string' && flamePaletteSet.has(v),
  { message: 'invalid flame palette name' },
);

// Derived from the variation library so the schema can never drift from it.
const VariationNameSchema = z.enum(VARIATION_NAMES as [VariationName, ...VariationName[]]);

const VariationParamsSchema = z.record(z.string(), z.number().finite());

const VariationEntrySchema = z.object({
  name:   VariationNameSchema,
  amount: z.number().finite(),
  params: VariationParamsSchema.optional(),
}).superRefine((entry, ctx) => {
  if (!entry.params) return;
  const power = entry.params['power'];
  const dist  = entry.params['dist'];
  if (entry.name === 'juliascope') {
    if (power !== undefined && (!Number.isInteger(power) || power < 1 || power > 8)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'juliascope power must be an integer in [1, 8]' });
    }
    if (dist !== undefined && (dist < -2 || dist > 2)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'juliascope dist must be in [-2, 2]' });
    }
  }
  if (entry.name === 'julian') {
    // Negative powers are the inverting branch; 0 is meaningless.
    if (power !== undefined && (!Number.isInteger(power) || power === 0 || power < -8 || power > 8)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'julian power must be a non-zero integer in [-8, 8]' });
    }
    if (dist !== undefined && (dist < -4 || dist > 4)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'julian dist must be in [-4, 4]' });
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
  // flam3 xaos row: multipliers on the next xform's weight (see chaosGame.ts).
  chaos:      z.array(z.number().finite().min(0)).optional(),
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
  // Up to 50: auto-exposure (flameAnalysis.autoExposure) needs headroom for
  // sparse, sheet-like attractors (flam3 artists routinely use 4–100).
  brightness:     z.number().min(0.1).max(50),
  gamma:          z.number().min(1.0).max(6.0),
  gammaThreshold: z.number().min(0).max(1),
  vibrancy:       z.number().min(0).max(2),
  sampleBudget:   z.number().min(1e4).max(5e7),
  // flam3 highlight_power (hue-preserving highlight roll-off). Optional: absent →
  // renderer default; 0 = clip straight to white at the first overflow.
  highlightPower: z.number().min(0).max(8).optional(),
  symmetry:      z.number().int().min(1).optional(),  // rotational count; chaosGame divides by (symmetry-1)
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
  // Additive, optional (no version bump): absent = neutral.
  hueShift:       z.number().min(-180).max(180).optional(),
  saturation:     z.number().min(0).max(2).optional(),
  paletteSpace:   z.enum(['linear', 'display']).optional(),
  paletteWrap:    z.enum(['repeat', 'mirror']).optional(),
  edgeWidth:      z.number().min(0).max(8).optional(),
  halo:           z.number().min(0).max(2).optional(),
  stripeDensity:  z.number().min(0).max(24).optional(),
  stripeAmount:   z.number().min(0).max(1).optional(),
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
  format:     z.enum(['png', 'jpeg']),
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
