import type { FractalPreset } from '../app/preset.js';

// Golden profile used for stable golden fixtures:
// warp=0, grain=0, animation off, tonemap=aces, exportSsaa=1.

export const BUILTIN_PRESETS: FractalPreset[] = [
  {
    version:  2,
    name:     'Classic Mandelbrot',
    seed:     1,
    renderer: 'shader-fractal',
    fractal:  { type: 'mandelbrot', iterations: 256, bailout: 256, juliaConstant: [-0.8, 0.156] },
    view:     { zoom: 1.0, center: [-0.5, 0.0], rotation: 0 },
    color: {
      palette: 'spectral', mode: 'smoothIter',
      gradientOffset: 0.0, gradientScale: 1.0,
      contrast: 1.0, brightness: 1.0, gamma: 1.0,
    },
    effects: {
      warp: 0, warpFreq: 3.0, glow: 0.5,
      bloomThreshold: 0.8, bloomIntensity: 0.5,
      grain: 0, vignette: 0.25, tonemap: 'aces',
    },
    animation: { enabled: false, speed: 0.2, drift: 0.05 },
    quality:   { exportSsaa: 1 },
    export:    { width: 1920, height: 1080, format: 'png', timeSample: 0 },
  },
  {
    version:  2,
    name:     'Classic Julia',
    seed:     2,
    renderer: 'shader-fractal',
    fractal:  { type: 'julia', iterations: 256, bailout: 256, juliaConstant: [-0.8, 0.156] },
    view:     { zoom: 1.2, center: [0.0, 0.0], rotation: 0 },
    color: {
      palette: 'neon', mode: 'smoothIter',
      gradientOffset: 0.0, gradientScale: 1.0,
      contrast: 1.0, brightness: 1.0, gamma: 1.0,
    },
    effects: {
      warp: 0, warpFreq: 3.0, glow: 0.5,
      bloomThreshold: 0.8, bloomIntensity: 0.5,
      grain: 0, vignette: 0.25, tonemap: 'aces',
    },
    animation: { enabled: false, speed: 0.2, drift: 0.05 },
    quality:   { exportSsaa: 1 },
    export:    { width: 1920, height: 1080, format: 'png', timeSample: 0 },
  },
  {
    version:  2,
    name:     'Molten Aurora',
    seed:     3,
    renderer: 'shader-fractal',
    fractal:  { type: 'mandelbrot', iterations: 300, bailout: 256, juliaConstant: [-0.8, 0.156] },
    view:     { zoom: 0.5, center: [-0.7, 0.0], rotation: 0 },
    color: {
      palette: 'aurora-fire', mode: 'smoothIter',
      gradientOffset: 0.1, gradientScale: 1.2,
      contrast: 1.1, brightness: 1.0, gamma: 1.0,
    },
    effects: {
      warp: 0, warpFreq: 3.0, glow: 0.6,
      bloomThreshold: 0.7, bloomIntensity: 0.6,
      grain: 0, vignette: 0.3, tonemap: 'aces',
    },
    animation: { enabled: false, speed: 0.2, drift: 0.05 },
    quality:   { exportSsaa: 1 },
    export:    { width: 1920, height: 1080, format: 'png', timeSample: 0 },
  },
];
