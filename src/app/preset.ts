export type FractalType = 'mandelbrot' | 'julia' | 'burningShip';
export type ColorMode  = 'smoothIter' | 'distanceEstimate' | 'orbitTrap';
export type Tonemap    = 'aces' | 'reinhard' | 'none';
export type PaletteName =
  | 'spectral' | 'neon' | 'aurora' | 'fire' | 'ice' | 'monochrome'
  | 'cyberpunk' | 'deep-space' | 'pastel' | 'high-contrast' | 'aurora-fire'
  // Designed gradients (display-referred; see shaders/palettes.ts).
  | 'midnight-gold' | 'ember' | 'lagoon' | 'coral-reef' | 'electric' | 'frost' | 'orchid' | 'rust-sky';

// Apophysis cmap LUT palettes (flame-only). `cmap-<original-index>`; runtime-validated
// against the actual curated set in src/flame/cmapPalettes.ts.
export type CmapName = `cmap-${number}`;
// Hand-designed gradient LUT palettes (flame-only, flame-v3). `grad-<name>`;
// runtime-validated against the set in src/flame/gradientPalettes.ts.
export type GradientName = `grad-${string}`;
// A flame genome may use an IQ-cosine palette, an Apophysis cmap LUT palette, or a
// designed gradient palette.
export type FlamePaletteName = PaletteName | CmapName | GradientName;

export type VariationName =
  | 'linear' | 'sinusoidal' | 'spherical' | 'swirl' | 'horseshoe'
  | 'polar' | 'disc' | 'hyperbolic' | 'eyefish' | 'bubble'
  | 'handkerchief' | 'exponential' | 'juliascope'
  // flame-v3 additions (src/flame/variations.ts)
  | 'julian' | 'curl' | 'gaussian_blur' | 'blur' | 'square'
  | 'cylinder' | 'spiral' | 'diamond' | 'heart' | 'ex'
  | 'bent' | 'fisheye' | 'cosine' | 'tangent' | 'power'
  | 'cross' | 'pdj' | 'waves2' | 'elliptic' | 'radial_blur'
  | 'hemisphere' | 'foci';

export type VariationParams = Record<string, number>;

export type VariationEntry = {
  name: VariationName;
  amount: number;
  params?: VariationParams;
};

export type Xform = {
  weight: number;
  color: number;
  colorSpeed: number;
  coefs: [number, number, number, number, number, number];
  post?: [number, number, number, number, number, number];
  variations: VariationEntry[];
  // flam3 "xaos": relative multipliers on the weights of the xform chosen *next*
  // (index j → xforms[j]; missing entries = 1). Absent → plain weights. Lets a
  // genome hold several independent sub-systems (layers) in one flame.
  chaos?: number[];
};

export type FlameGenome = {
  xforms: Xform[];
  finalXform?: Xform;
  palette: FlamePaletteName;
  brightness: number;
  gamma: number;
  gammaThreshold: number;
  vibrancy: number;
  sampleBudget: number;
  // flam3 highlight_power: how fast over-exposed colours desaturate toward white
  // (hue-preserving clip). Absent → renderer default (FlameTonemapPass).
  highlightPower?: number;
  symmetry?: number;
  // Density-estimation filter (flam3 estimator_radius / estimator_curve /
  // estimator_minimum). Absent → renderer defaults (DE_DEFAULTS in FlameDePass).
  // deRadius = 0 disables the DE pass entirely.
  deRadius?: number;
  deCurve?: number;
  deMinRadius?: number;
};

export type FractalConfig = {
  type: FractalType;
  iterations: number;
  bailout: number;
  juliaConstant: [number, number];
};
export type ViewConfig   = { zoom: number; center: [number, number]; rotation: number };
export type ColorConfig  = {
  palette: PaletteName; mode: ColorMode;
  gradientOffset: number; gradientScale: number;
  contrast: number; brightness: number; gamma: number;
  // Whole-image colour trim applied in GradePass, so it works for both renderers
  // and never restarts flame accumulation. Optional and absent by default: absent
  // = neutral (0° / 1.0), and existing presets keep their hashes.
  hueShift?: number;     // degrees, −180..180
  saturation?: number;   // 0 = greyscale, 1 = unchanged, 2 = double
  // Escape-time boundary and orbit shading (fractal.frag). Optional and absent by
  // default: absent = 0 = off, and the shader then takes its original code path.
  paletteSpace?: 'linear' | 'display'; // absent = 'linear'; 'display' reads the palette as sRGB (what the swatch shows)
  paletteWrap?: 'repeat' | 'mirror';  // absent = 'repeat' (fract); 'mirror' is seamless for every palette
  edgeWidth?: number;     // 0..8  boundary line half-width, in 1/1080ths of the image height
  halo?: number;          // 0..2  brightness lift hugging the boundary
  stripeDensity?: number; // 0..24 field-line frequency (stripe average); 0 = off
  stripeAmount?: number;  // 0..1  strength of the field-line shading
};
export type EffectsConfig = {
  warp: number; warpFreq: number;
  glow: number; bloomThreshold: number; bloomIntensity: number;
  grain: number; vignette: number; tonemap: Tonemap;
};
export type AnimationConfig = { enabled: boolean; speed: number; drift: number };
export type QualityConfig   = { exportSsaa: number };
export type ExportConfig    = { width: number; height: number; format: 'png' | 'jpeg'; timeSample: number };

export type FractalPreset = {
  version: number;
  name: string;
  seed: number;
  renderer: 'shader-fractal' | 'flame';
  flame?: FlameGenome;
  fractal: FractalConfig;
  view: ViewConfig;
  color: ColorConfig;
  effects: EffectsConfig;
  animation: AnimationConfig;
  quality: QualityConfig;
  export: ExportConfig;
};

export const DEFAULT_PRESET: FractalPreset = {
  version: 3,
  name: 'Default',
  seed: 1,
  renderer: 'shader-fractal',
  fractal: { type: 'mandelbrot', iterations: 256, bailout: 256, juliaConstant: [-0.8, 0.156] },
  view:    { zoom: 1.0, center: [-0.5, 0.0], rotation: 0 },
  color: {
    palette: 'spectral', mode: 'smoothIter',
    gradientOffset: 0.0, gradientScale: 1.0,
    contrast:   1.0,
    brightness: 1.0,
    gamma:      1.0,
  },
  effects: {
    warp: 0.0, warpFreq: 3.0, glow: 0.5, bloomThreshold: 0.8, bloomIntensity: 0.5,
    grain: 0.0, vignette: 0.25, tonemap: 'aces',
  },
  animation: { enabled: false, speed: 0.2, drift: 0.05 },
  quality:   { exportSsaa: 2 },
  export:    { width: 1920, height: 1080, format: 'png', timeSample: 0 },
};
