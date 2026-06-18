export type FractalType = 'mandelbrot' | 'julia' | 'burningShip';
export type ColorMode  = 'smoothIter' | 'distanceEstimate' | 'orbitTrap';
export type Tonemap    = 'aces' | 'reinhard' | 'none';
export type PaletteName =
  | 'spectral' | 'neon' | 'aurora' | 'fire' | 'ice' | 'monochrome'
  | 'cyberpunk' | 'deep-space' | 'pastel' | 'high-contrast' | 'aurora-fire';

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
};
export type EffectsConfig = {
  warp: number; warpFreq: number;
  glow: number; bloomThreshold: number; bloomIntensity: number;
  grain: number; vignette: number; tonemap: Tonemap;
};
export type AnimationConfig = { enabled: boolean; speed: number; drift: number };
export type QualityConfig   = { exportSsaa: number };
export type ExportConfig    = { width: number; height: number; format: 'png' | 'webp'; timeSample: number };

export type FractalPreset = {
  version: number;
  name: string;
  seed: number;
  renderer: 'shader-fractal';
  fractal: FractalConfig;
  view: ViewConfig;
  color: ColorConfig;
  effects: EffectsConfig;
  animation: AnimationConfig;
  quality: QualityConfig;
  export: ExportConfig;
};

export const DEFAULT_PRESET: FractalPreset = {
  version: 2,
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
