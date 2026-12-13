// Flame palette families: designed gradients (flame-v3), the unified LUT lookup,
// and their plumbing into the schema and the palette-strip sampler.

import { describe, it, expect } from 'vitest';
import { GRADIENT_NAMES, isGradientName, getGradientBytes } from '../src/flame/gradientPalettes.js';
import { getFlamePaletteBytes, isLutPaletteName, LUT_PALETTE_NAMES } from '../src/flame/flamePalettes.js';
import { CMAP_NAMES } from '../src/flame/cmapPalettes.js';
import { flamePaletteRgb } from '../src/flame/colorBias.js';
import { PALETTES } from '../src/shaders/palettes.js';
import type { FlamePaletteName } from '../src/app/preset.js';

// Relative luminance of an sRGB byte triple (display-referred, 0–1).
function luma(r: number, g: number, b: number): number {
  const lin = (v: number): number => Math.pow(v / 255, 2.2);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

describe('gradient palettes', () => {
  it('names are grad-<name> and unique', () => {
    expect(GRADIENT_NAMES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(GRADIENT_NAMES).size).toBe(GRADIENT_NAMES.length);
    for (const name of GRADIENT_NAMES) {
      expect(name.startsWith('grad-')).toBe(true);
      expect(isGradientName(name)).toBe(true);
    }
    expect(isGradientName('spectral')).toBe(false);
    expect(isGradientName('cmap-101')).toBe(false);
  });

  for (const name of GRADIENT_NAMES) {
    it(`${name} is a 256-entry LUT with no near-black entries and no hard steps`, () => {
      const b = getGradientBytes(name);
      expect(b.length).toBe(768);
      let maxStep = 0;
      for (let i = 0; i < 256; i++) {
        // A near-black palette entry makes whatever is coloured by it vanish.
        expect(luma(b[i * 3], b[i * 3 + 1], b[i * 3 + 2])).toBeGreaterThan(0.004);
        if (i > 0) {
          for (let c = 0; c < 3; c++) maxStep = Math.max(maxStep, Math.abs(b[i * 3 + c] - b[(i - 1) * 3 + c]));
        }
      }
      // Smooth ramps: neighbouring entries differ by a few levels at most.
      expect(maxStep).toBeLessThanOrEqual(12);
    });
  }

  it('is cached (same array instance on repeat lookups)', () => {
    expect(getGradientBytes(GRADIENT_NAMES[0])).toBe(getGradientBytes(GRADIENT_NAMES[0]));
  });

  it('throws on an unknown gradient', () => {
    expect(() => getGradientBytes('grad-nope')).toThrow();
  });
});

describe('getFlamePaletteBytes — one lookup for every family', () => {
  it('serves gradient, cmap and IQ-cosine palettes as 768 bytes', () => {
    const names: FlamePaletteName[] = [
      GRADIENT_NAMES[0] as FlamePaletteName, CMAP_NAMES[0] as FlamePaletteName, 'aurora-fire',
    ];
    for (const name of names) expect(getFlamePaletteBytes(name).length).toBe(768);
  });

  it('bakes IQ-cosine palettes from the canonical formula', () => {
    const pal = PALETTES['fire'];
    const b = getFlamePaletteBytes('fire');
    for (const i of [0, 64, 200, 255]) {
      const t = i / 255;
      for (let c = 0; c < 3; c++) {
        const v = pal.a[c] + pal.b[c] * Math.cos(2 * Math.PI * (pal.c[c] * t + pal.d[c]));
        expect(b[i * 3 + c]).toBe(Math.round(Math.min(1, Math.max(0, v)) * 255));
      }
    }
  });

  it('isLutPaletteName covers exactly the LUT families', () => {
    for (const name of LUT_PALETTE_NAMES) expect(isLutPaletteName(name)).toBe(true);
    expect(LUT_PALETTE_NAMES.length).toBe(GRADIENT_NAMES.length + CMAP_NAMES.length);
    expect(isLutPaletteName('neon')).toBe(false);
  });

  it('throws on an unknown palette name', () => {
    expect(() => getFlamePaletteBytes('not-a-palette' as FlamePaletteName)).toThrow();
  });
});

describe('flamePaletteRgb — palette strip sampling', () => {
  it('samples a gradient palette from its LUT bytes', () => {
    const name = GRADIENT_NAMES[2] as FlamePaletteName;
    const b = getGradientBytes(name);
    expect(flamePaletteRgb(name, 0)).toEqual([b[0], b[1], b[2]]);
    expect(flamePaletteRgb(name, 1)).toEqual([b[765], b[766], b[767]]);
  });
});
