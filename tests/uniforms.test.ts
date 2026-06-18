import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { presetToUniforms } from '../src/renderer/uniforms.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { PALETTES } from '../src/shaders/palettes.js';
import type { FractalPreset } from '../src/app/preset.js';

function withType(type: FractalPreset['fractal']['type']): FractalPreset {
  return { ...DEFAULT_PRESET, fractal: { ...DEFAULT_PRESET.fractal, type } };
}

describe('presetToUniforms', () => {
  it('bailout2 equals bailout * bailout', () => {
    const u = presetToUniforms(DEFAULT_PRESET);
    expect(u.uBailout2).toBe(DEFAULT_PRESET.fractal.bailout * DEFAULT_PRESET.fractal.bailout);
  });

  it('bailout2 satisfies the ≥ 256^2 minimum', () => {
    const u = presetToUniforms(DEFAULT_PRESET);
    expect(u.uBailout2 as number).toBeGreaterThanOrEqual(256 * 256);
  });

  it('iterations maps through unchanged when no override', () => {
    const u = presetToUniforms(DEFAULT_PRESET);
    expect(u.uMaxIter).toBe(DEFAULT_PRESET.fractal.iterations);
  });

  it('effectiveIter override replaces fractal.iterations', () => {
    const u = presetToUniforms(DEFAULT_PRESET, { effectiveIter: 99 });
    expect(u.uMaxIter).toBe(99);
  });

  it('type→uFractalType: mandelbrot/julia/burningShip map to distinct integers', () => {
    const m = presetToUniforms(withType('mandelbrot')).uFractalType as number;
    const j = presetToUniforms(withType('julia')).uFractalType as number;
    const b = presetToUniforms(withType('burningShip')).uFractalType as number;

    // All three must be integers.
    expect(Number.isInteger(m)).toBe(true);
    expect(Number.isInteger(j)).toBe(true);
    expect(Number.isInteger(b)).toBe(true);

    // All three must be distinct.
    expect(new Set([m, j, b]).size).toBe(3);
  });
});

describe('presetToUniforms — Phase 3 coloring uniforms', () => {
  it('emits uColorMode = 0 for smoothIter', () => {
    const preset = { ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, mode: 'smoothIter' as const } };
    expect(presetToUniforms(preset).uColorMode).toBe(0);
  });

  it('emits uColorMode = 1 for distanceEstimate', () => {
    const preset = { ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, mode: 'distanceEstimate' as const } };
    expect(presetToUniforms(preset).uColorMode).toBe(1);
  });

  it('emits uColorMode = 0 for orbitTrap (coerced fallback)', () => {
    const preset = { ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, mode: 'orbitTrap' as const } };
    expect(presetToUniforms(preset).uColorMode).toBe(0);
  });

  it('emits uPalA/B/C/D matching the selected palette', () => {
    const u = presetToUniforms(DEFAULT_PRESET);
    const pal = PALETTES[DEFAULT_PRESET.color.palette];
    expect(u.uPalA).toEqual(pal.a);
    expect(u.uPalB).toEqual(pal.b);
    expect(u.uPalC).toEqual(pal.c);
    expect(u.uPalD).toEqual(pal.d);
  });

  it('emits uGradientOffset and uGradientScale from preset', () => {
    const preset = {
      ...DEFAULT_PRESET,
      color: { ...DEFAULT_PRESET.color, gradientOffset: 0.3, gradientScale: 1.7 },
    };
    const u = presetToUniforms(preset);
    expect(u.uGradientOffset).toBe(0.3);
    expect(u.uGradientScale).toBe(1.7);
  });

  it('palette changes update uPalA..uPalD without changing other uniforms', () => {
    const a = presetToUniforms({ ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, palette: 'spectral' } });
    const b = presetToUniforms({ ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, palette: 'fire' } });
    // Palette data must differ
    expect(a.uPalA).not.toEqual(b.uPalA);
    // Non-palette uniforms must stay the same
    expect(a.uZoom).toBe(b.uZoom);
    expect(a.uFractalType).toBe(b.uFractalType);
  });
});

// ---------------------------------------------------------------------------
// Phase 7 — Animation / effects uniforms
// ---------------------------------------------------------------------------
describe('presetToUniforms — Phase 7 animation & effects', () => {
  it('uTime defaults to 0 when no simTime override given', () => {
    expect(presetToUniforms(DEFAULT_PRESET).uTime).toBe(0);
  });

  it('uTime equals the simTime override when provided', () => {
    expect(presetToUniforms(DEFAULT_PRESET, { simTime: 3.14 }).uTime).toBe(3.14);
  });

  it('uWarp maps to effects.warp', () => {
    const p = { ...DEFAULT_PRESET, effects: { ...DEFAULT_PRESET.effects, warp: 0.15 } };
    expect(presetToUniforms(p).uWarp).toBe(0.15);
  });

  it('uWarpFreq maps to effects.warpFreq', () => {
    const p = { ...DEFAULT_PRESET, effects: { ...DEFAULT_PRESET.effects, warpFreq: 5.0 } };
    expect(presetToUniforms(p).uWarpFreq).toBe(5.0);
  });

  it('uDrift maps to animation.drift', () => {
    const p = { ...DEFAULT_PRESET, animation: { ...DEFAULT_PRESET.animation, drift: 0.08 } };
    expect(presetToUniforms(p).uDrift).toBe(0.08);
  });

  it('uGlow maps to effects.glow', () => {
    const p = { ...DEFAULT_PRESET, effects: { ...DEFAULT_PRESET.effects, glow: 0.7 } };
    expect(presetToUniforms(p).uGlow).toBe(0.7);
  });

  it('uSeed maps to preset.seed (deterministic grain, G4)', () => {
    const p = { ...DEFAULT_PRESET, seed: 42 };
    expect(presetToUniforms(p).uSeed).toBe(42);
  });
});

// ---------------------------------------------------------------------------
// Phase 7 — Source-level assertions (spec test (b))
// ---------------------------------------------------------------------------
describe('Phase 7 source-level assertions', () => {
  const SHADERS = join(import.meta.dirname, '..', 'src', 'shaders');

  it('grade.frag grain path references uSeed and gl_FragCoord', () => {
    const src = readFileSync(join(SHADERS, 'grade.frag'), 'utf8');
    expect(src).toContain('uSeed');
    expect(src).toContain('gl_FragCoord');
  });

  it('grade.frag grain path does NOT reference uTime (G4: grain is time-independent)', () => {
    const src = readFileSync(join(SHADERS, 'grade.frag'), 'utf8');
    // uTime must not appear anywhere in grade.frag — grain must be time-independent.
    expect(src).not.toContain('uTime');
  });

  it('uniforms.ts grain-related uniforms include seed and exclude Date.now/wall-clock', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'src', 'renderer', 'uniforms.ts'), 'utf8');
    expect(src).toContain('uSeed');
    expect(src).not.toContain('Date.now()');     // wall-clock must never appear as a call
    expect(src).not.toContain('performance.now()');
  });

  it('fractal.frag declares uTime but grade.frag does not', () => {
    const fractal = readFileSync(join(SHADERS, 'fractal.frag'), 'utf8');
    const grade   = readFileSync(join(SHADERS, 'grade.frag'), 'utf8');
    expect(fractal).toContain('uTime');
    expect(grade).not.toContain('uTime');
  });

  it('App.ts guards simTime accumulation on animation.enabled (B2: frozen-time)', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'src', 'app', 'App.ts'), 'utf8');
    // simTime must only advance when animation.enabled is true.
    expect(src).toContain('animation.enabled');
    expect(src).toContain('_simTime');
    // dt clamp must be present to prevent stalled-tab jumps.
    expect(src).toContain('1 / 30');
  });
});
