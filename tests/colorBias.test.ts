import { describe, it, expect } from 'vitest';
import { biasFlameColors, flamePaletteRgb, FLAME_SWATCH_COUNT } from '../src/flame/colorBias.js';

const N = FLAME_SWATCH_COUNT;

describe('biasFlameColors', () => {
  it('no selection → base colors returned unchanged', () => {
    const base = [0.1, 0.5, 0.93];
    expect(biasFlameColors(base, new Array(N).fill(false))).toEqual(base);
  });

  it('all swatches selected → identity map', () => {
    const base = [0, 0.25, 0.5, 0.75, 1];
    const out = biasFlameColors(base, new Array(N).fill(true));
    out.forEach((v, i) => expect(v).toBeCloseTo(base[i], 10));
  });

  it('single swatch → every color lands inside that swatch interval', () => {
    const sel = new Array(N).fill(false);
    sel[3] = true;                       // interval [3/12, 4/12]
    const out = biasFlameColors([0, 0.2, 0.5, 0.8, 1], sel);
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(3 / N);
      expect(v).toBeLessThanOrEqual(4 / N);
    }
  });

  it('remap is order-preserving and keeps distinct colors distinct', () => {
    const sel = new Array(N).fill(false);
    sel[1] = sel[6] = sel[10] = true;
    const base = [0.05, 0.3, 0.31, 0.7, 0.99];
    const out = biasFlameColors(base, sel);
    for (let i = 1; i < out.length; i++) expect(out[i]).toBeGreaterThan(out[i - 1]);
  });

  it('output always lands inside the union of selected intervals', () => {
    const sel = new Array(N).fill(false);
    sel[0] = sel[11] = true;
    const inUnion = (v: number): boolean =>
      (v >= 0 && v <= 1 / N) || (v >= 11 / N && v <= 1);
    const base = Array.from({ length: 21 }, (_, i) => i / 20);
    for (const v of biasFlameColors(base, sel)) expect(inUnion(v)).toBe(true);
  });

  it('deterministic and non-cumulative: same (base, selection) → same output', () => {
    const sel = new Array(N).fill(false);
    sel[2] = sel[7] = true;
    const base = [0.12, 0.44, 0.88];
    expect(biasFlameColors(base, sel)).toEqual(biasFlameColors(base, sel));
  });

  it('handles out-of-range base colors by clamping into [0,1]', () => {
    const sel = new Array(N).fill(false);
    sel[5] = true;
    const out = biasFlameColors([-0.5, 1.5], sel);
    expect(out[0]).toBeCloseTo(5 / N, 10);
    expect(out[1]).toBeCloseTo(6 / N, 10);
  });
});

describe('flamePaletteRgb', () => {
  it('samples a cmap palette from its LUT bytes', () => {
    const rgb = flamePaletteRgb('cmap-101', 0.5);
    expect(rgb).toHaveLength(3);
    for (const c of rgb) {
      expect(Number.isInteger(c)).toBe(true);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(255);
    }
  });

  it('samples an IQ-cosine palette via the canonical formula', () => {
    // monochrome: a=b=0.5, c=1, d=0 → t=0 gives cos(0)=1 → 1.0 → 255 on all channels
    expect(flamePaletteRgb('monochrome', 0)).toEqual([255, 255, 255]);
    // t=0.5 → cos(π) = -1 → 0.0 → black
    expect(flamePaletteRgb('monochrome', 0.5)).toEqual([0, 0, 0]);
  });

  it('clamps t outside [0,1]', () => {
    expect(flamePaletteRgb('cmap-101', -1)).toEqual(flamePaletteRgb('cmap-101', 0));
    expect(flamePaletteRgb('cmap-101', 2)).toEqual(flamePaletteRgb('cmap-101', 1));
  });
});
