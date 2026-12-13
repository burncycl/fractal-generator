// Schema coverage for the flame-v3 additions: new variation names, julian
// parameter bounds, gradient palettes, xaos rows, highlightPower and the wider
// brightness range. Existing flame schema behaviour is in tests/schema.test.ts.

import { describe, it, expect } from 'vitest';
import { PresetSchema } from '../src/schema/preset.js';
import { loadPreset, serialize } from '../src/schema/migrations.js';
import { randomizeFlamePreset } from '../src/flame/randomizeFlame.js';
import { VARIATION_NAMES } from '../src/flame/variations.js';
import { GRADIENT_NAMES } from '../src/flame/gradientPalettes.js';
import type { FractalPreset, FlameGenome, Xform } from '../src/app/preset.js';

const BASE: FractalPreset = randomizeFlamePreset(42);

function withFlame(patch: Partial<FlameGenome>): FractalPreset {
  return { ...BASE, flame: { ...BASE.flame!, ...patch } };
}

function withFirstXform(patch: Partial<Xform>): FractalPreset {
  const [first, ...rest] = BASE.flame!.xforms;
  return withFlame({ xforms: [{ ...first, ...patch }, ...rest] });
}

const ok  = (p: unknown): boolean => PresetSchema.safeParse(p).success;

describe('flame-v3 schema — variations', () => {
  it('accepts every variation the library implements', () => {
    for (const name of VARIATION_NAMES) {
      expect(ok(withFirstXform({ variations: [{ name, amount: 1 }] })), name).toBe(true);
    }
  });

  it('rejects an unknown variation name', () => {
    expect(ok(withFirstXform({ variations: [{ name: 'not_a_variation' as never, amount: 1 }] }))).toBe(false);
  });

  it('accepts julian with negative power; rejects 0, fractional and out-of-range', () => {
    const julian = (power: number, dist = 1) =>
      withFirstXform({ variations: [{ name: 'julian', amount: 1, params: { power, dist } }] });
    expect(ok(julian(-3))).toBe(true);
    expect(ok(julian(4))).toBe(true);
    expect(ok(julian(0))).toBe(false);
    expect(ok(julian(2.5))).toBe(false);
    expect(ok(julian(9))).toBe(false);
    expect(ok(julian(2, 5))).toBe(false);
  });

  it('rejects non-finite variation amounts and params', () => {
    expect(ok(withFirstXform({ variations: [{ name: 'linear', amount: Infinity }] }))).toBe(false);
    expect(ok(withFirstXform({ variations: [{ name: 'curl', amount: 1, params: { c1: NaN } }] }))).toBe(false);
  });
});

describe('flame-v3 schema — palettes', () => {
  it('accepts every gradient palette name', () => {
    for (const name of GRADIENT_NAMES) expect(ok(withFlame({ palette: name as FlameGenome['palette'] })), name).toBe(true);
  });

  it('still accepts IQ-cosine and cmap palettes', () => {
    expect(ok(withFlame({ palette: 'aurora' }))).toBe(true);
    expect(ok(withFlame({ palette: 'cmap-101' }))).toBe(true);
  });

  it('rejects an unknown gradient name', () => {
    expect(ok(withFlame({ palette: 'grad-does-not-exist' as FlameGenome['palette'] }))).toBe(false);
  });
});

describe('flame-v3 schema — xaos, highlightPower, brightness', () => {
  it('accepts a chaos row of non-negative numbers', () => {
    expect(ok(withFirstXform({ chaos: [1, 0, 0.5] }))).toBe(true);
  });

  it('rejects negative or non-finite chaos entries', () => {
    expect(ok(withFirstXform({ chaos: [1, -1] }))).toBe(false);
    expect(ok(withFirstXform({ chaos: [Infinity] }))).toBe(false);
  });

  it('highlightPower is optional and bounded', () => {
    const { highlightPower: _drop, ...rest } = BASE.flame!;
    void _drop;
    expect(ok({ ...BASE, flame: rest })).toBe(true);
    expect(ok(withFlame({ highlightPower: 0 }))).toBe(true);
    expect(ok(withFlame({ highlightPower: -0.1 }))).toBe(false);
    expect(ok(withFlame({ highlightPower: 9 }))).toBe(false);
  });

  it('brightness accepts the auto-exposure range (up to 50)', () => {
    expect(ok(withFlame({ brightness: 37.5 }))).toBe(true);
    expect(ok(withFlame({ brightness: 51 }))).toBe(false);
    expect(ok(withFlame({ brightness: 0.05 }))).toBe(false);
  });
});

describe('flame-v3 schema — round trip', () => {
  it('a generated layered flame survives serialize → loadPreset unchanged', () => {
    // Forced silk: multi-layer flows carry xaos rows and (often) a finalXform.
    const preset = randomizeFlamePreset(5, { style: 'silk' });
    const loaded = loadPreset(JSON.parse(serialize(preset)));
    expect(loaded).toEqual(preset);
  });
});
