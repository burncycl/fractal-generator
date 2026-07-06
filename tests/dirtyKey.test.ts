// Phase 6 unit tests — flame dirty-key and AD-4 guards.
// All tests are pure (no GL context required).

import { describe, it, expect } from 'vitest';
import { computeFlameKey } from '../src/utils/hash.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { DEFAULT_RUNTIME } from '../src/app/runtime.js';
import { serialize } from '../src/schema/migrations.js';
import type { FractalPreset } from '../src/app/preset.js';

// A minimal valid flame preset used as the baseline throughout.
const BASE: FractalPreset = {
  ...DEFAULT_PRESET,
  renderer: 'flame',
  seed: 42,
  view: { zoom: 1.0, center: [0, 0], rotation: 0 },
  flame: {
    xforms: [
      {
        weight: 1,
        color: 0,
        colorSpeed: 0.5,
        coefs: [0.5, 0, 0, 0, 0.5, 0],
        variations: [{ name: 'linear', amount: 1 }],
      },
    ],
    palette: 'spectral',
    brightness: 2.3,
    gamma: 2.2,
    gammaThreshold: 0.01,
    vibrancy: 1.0,
    sampleBudget: 200_000,
  },
};

// ---------------------------------------------------------------------------
// computeFlameKey sensitivity — must change when flame-relevant fields change
// ---------------------------------------------------------------------------
describe('computeFlameKey: changes on flame-relevant edits', () => {
  it('same preset → same key (deterministic)', () => {
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(BASE));
  });

  it('different seed → different key', () => {
    const p: FractalPreset = { ...BASE, seed: 99 };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different view zoom → different key', () => {
    const p: FractalPreset = { ...BASE, view: { ...BASE.view, zoom: 2.5 } };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different view center → different key', () => {
    const p: FractalPreset = { ...BASE, view: { ...BASE.view, center: [0.1, 0.2] as [number, number] } };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different view rotation → different key', () => {
    const p: FractalPreset = { ...BASE, view: { ...BASE.view, rotation: 1.5 } };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different flame brightness → different key', () => {
    const p: FractalPreset = { ...BASE, flame: { ...BASE.flame!, brightness: 3.0 } };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different flame palette → different key', () => {
    const p: FractalPreset = { ...BASE, flame: { ...BASE.flame!, palette: 'neon' } };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different flame sampleBudget → different key', () => {
    const p: FractalPreset = { ...BASE, flame: { ...BASE.flame!, sampleBudget: 500_000 } };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });

  it('different renderer → different key', () => {
    const p: FractalPreset = { ...BASE, renderer: 'shader-fractal', flame: undefined };
    expect(computeFlameKey(BASE)).not.toBe(computeFlameKey(p));
  });
});

// ---------------------------------------------------------------------------
// computeFlameKey stability — must NOT change on non-flame fields
// ---------------------------------------------------------------------------
describe('computeFlameKey: stable on non-flame field changes', () => {
  it('changing color brightness does NOT change the key', () => {
    const p: FractalPreset = { ...BASE, color: { ...BASE.color, brightness: 2.0 } };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });

  it('changing effects grain does NOT change the key', () => {
    const p: FractalPreset = { ...BASE, effects: { ...BASE.effects, grain: 0.5 } };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });

  it('changing animation speed does NOT change the key', () => {
    const p: FractalPreset = { ...BASE, animation: { ...BASE.animation, speed: 0.9 } };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });

  it('changing quality exportSsaa does NOT change the key', () => {
    const p: FractalPreset = { ...BASE, quality: { ...BASE.quality, exportSsaa: 4 } };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });

  it('changing export width does NOT change the key', () => {
    const p: FractalPreset = { ...BASE, export: { ...BASE.export, width: 3840 } };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });

  it('changing preset name does NOT change the key', () => {
    const p: FractalPreset = { ...BASE, name: 'My Custom Flame' };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });

  it('changing fractal params does NOT change the key (renderer=flame ignores fractal)', () => {
    const p: FractalPreset = { ...BASE, fractal: { ...BASE.fractal, iterations: 512 } };
    expect(computeFlameKey(BASE)).toBe(computeFlameKey(p));
  });
});

// ---------------------------------------------------------------------------
// AD-4 — serialize(preset) must never contain renderer-private accumulation fields
// ---------------------------------------------------------------------------
describe('AD-4: serialize(preset) has no accumulation fields', () => {
  it('serialized flame preset contains no renderer-private fields', () => {
    const json = serialize(BASE);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const forbidden = [
      'accum', 'rtAccum', 'flameIterator', 'flameAccumCount',
      'flameDirtyKey', 'flameSeed', 'iterator', 'accumCount',
    ];
    for (const key of forbidden) {
      expect(Object.keys(parsed), `key "${key}" must not appear in serialized preset`).not.toContain(key);
    }
  });

  it('serialized preset has exactly the documented top-level keys', () => {
    const json = serialize(BASE);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const expected = [
      'version', 'name', 'seed', 'renderer', 'flame',
      'fractal', 'view', 'color', 'effects', 'animation', 'quality', 'export',
    ].sort();
    expect(Object.keys(parsed).sort()).toEqual(expected);
  });
});

// ---------------------------------------------------------------------------
// RuntimeState structural guard — no new fields added by Phase 6 (AD-4 / spec)
// ---------------------------------------------------------------------------
describe('RuntimeState structural guard', () => {
  it('DEFAULT_RUNTIME has exactly the expected fields (no accumulation fields leaked)', () => {
    const expected = [
      'backend', 'isDragging', 'previewScale', 'previewSsaa',
      'previewMaxIterations', 'bloomEnabled', 'panelOpen', 'selectedTab', 'fps',
    ].sort();
    expect(Object.keys(DEFAULT_RUNTIME).sort()).toEqual(expected);
  });
});
