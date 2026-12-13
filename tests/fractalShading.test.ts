// Escape-time boundary treatment, seamless palette and field lines: the optional
// colour fields, their uniforms, and the shader contracts that keep older presets
// rendering exactly as before.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { presetToUniforms } from '../src/renderer/uniforms.js';
import { PresetSchema } from '../src/schema/preset.js';
import { loadPreset, serialize } from '../src/schema/migrations.js';
import { hashPreset } from '../src/utils/hash.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import type { FractalPreset, ColorConfig } from '../src/app/preset.js';
import { PALETTES, CLASSIC_PALETTE_NAMES } from '../src/shaders/palettes.js';
import { randomizePreset } from '../src/randomizer/ranges.js';
import { generateFractalPreset } from '../src/randomizer/generateFractal.js';

const shader = (rel: string): string =>
  readFileSync(join(import.meta.dirname, '../src/shaders', rel), 'utf8');

const withColor = (color: Partial<ColorConfig>): FractalPreset =>
  ({ ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, ...color } });

const SHADING_UNIFORMS = [
  'uPaletteDisplay', 'uPaletteMirror', 'uEdgeWidth', 'uHalo', 'uStripeDensity', 'uStripeAmount',
] as const;

describe('optional shading fields → uniforms', () => {
  it('are all 0 (off) for a preset that does not set them', () => {
    const u = presetToUniforms(DEFAULT_PRESET);
    for (const name of SHADING_UNIFORMS) expect(u[name], name).toBe(0);
  });

  it('pass through when set', () => {
    const u = presetToUniforms(withColor({
      paletteSpace: 'display', paletteWrap: 'mirror',
      edgeWidth: 1.6, halo: 0.4, stripeDensity: 6, stripeAmount: 0.7,
    }));
    expect(u['uPaletteDisplay']).toBe(1);
    expect(u['uPaletteMirror']).toBe(1);
    expect(u['uEdgeWidth']).toBe(1.6);
    expect(u['uHalo']).toBe(0.4);
    expect(u['uStripeDensity']).toBe(6);
    expect(u['uStripeAmount']).toBe(0.7);
  });

  it('treat the explicit defaults like absence', () => {
    const u = presetToUniforms(withColor({ paletteSpace: 'linear', paletteWrap: 'repeat' }));
    expect(u['uPaletteDisplay']).toBe(0);
    expect(u['uPaletteMirror']).toBe(0);
  });
});

describe('optional shading fields in the schema', () => {
  const parse = (color: object) =>
    PresetSchema.safeParse({ ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, ...color } });

  it('are optional, and absent by default (existing hashes are unchanged)', () => {
    expect(parse({}).success).toBe(true);
    for (const key of ['paletteSpace', 'paletteWrap', 'edgeWidth', 'halo', 'stripeDensity', 'stripeAmount']) {
      expect(key in DEFAULT_PRESET.color, key).toBe(false);
    }
    expect(DEFAULT_PRESET.version).toBe(3);
  });

  it('validate their ranges', () => {
    expect(parse({ edgeWidth: 0 }).success).toBe(true);
    expect(parse({ edgeWidth: 8 }).success).toBe(true);
    expect(parse({ edgeWidth: 8.1 }).success).toBe(false);
    expect(parse({ edgeWidth: -1 }).success).toBe(false);
    expect(parse({ halo: 2.1 }).success).toBe(false);
    expect(parse({ stripeDensity: 25 }).success).toBe(false);
    expect(parse({ stripeAmount: 1.1 }).success).toBe(false);
    expect(parse({ paletteWrap: 'mirror', paletteSpace: 'display' }).success).toBe(true);
    expect(parse({ paletteWrap: 'bounce' }).success).toBe(false);
    expect(parse({ paletteSpace: 'srgb' }).success).toBe(false);
  });

  it('survive a save / open round trip exactly', () => {
    const p = generateFractalPreset(21);
    expect(p.color.edgeWidth).toBeGreaterThan(0);
    const back = loadPreset(JSON.parse(serialize(p)) as unknown);
    expect(back).toEqual(p);
    expect(hashPreset(back)).toBe(hashPreset(p));
  });

  it('a preset saved before they existed loads without them', () => {
    const back = loadPreset(JSON.parse(serialize(DEFAULT_PRESET)) as unknown);
    expect(back).toEqual(DEFAULT_PRESET);
    expect(hashPreset(back)).toBe(hashPreset(DEFAULT_PRESET));
  });
});

describe('shader contracts', () => {
  const frag = shader('fractal.frag');
  const coloring = shader('core/coloring.glsl');
  const orbit = shader('core/stripes.glsl');

  it('declares every shading uniform before the includes that use it', () => {
    const firstInclude = frag.search(/^#include/m);
    for (const name of SHADING_UNIFORMS) {
      const decl = frag.indexOf(`uniform float ${name};`);
      expect(decl, `${name} declared`).toBeGreaterThan(-1);
      expect(decl, `${name} declared before the includes`).toBeLessThan(firstInclude);
    }
    // stripes.glsl needs complex/escape; coloring.glsl needs the palette function.
    const inc = (file: string): number => frag.indexOf(`#include "${file}"`);
    expect(inc('core/escape.glsl')).toBeGreaterThan(-1);
    expect(inc('core/escape.glsl')).toBeLessThan(inc('core/stripes.glsl'));
    expect(inc('palettes.glsl')).toBeLessThan(inc('core/coloring.glsl'));
  });

  it('runs the original loops unless a shading field is on', () => {
    // Older presets must take the code path they always did (golden references).
    expect(frag).toMatch(/bool edged\s*=\s*uEdgeWidth > 0\.0 \|\| uHalo > 0\.0;/);
    expect(frag).toMatch(/bool striped\s*=\s*uStripeDensity > 0\.0 && uStripeAmount > 0\.0;/);
    expect(frag).toMatch(/bool shaded\s*=\s*\(edged \|\| striped\) && uFractalType != 2;/);
    expect(frag).toMatch(/if \(shaded\) \{\s*res = shadedOrbit\(/);
    expect(frag).toContain('res = mandelbrot(c, uMaxIter, uBailout2);');
    expect(frag).toContain('res = julia(c, uJuliaConst, uMaxIter, uBailout2);');
  });

  it('keeps fract() as the palette index unless mirroring is on', () => {
    expect(coloring).toMatch(/if \(uPaletteMirror > 0\.5\) return 0\.5 - 0\.5 \* cos\(3\.14159265359 \* x\);\s*return fract\(x\);/);
    expect(coloring).toMatch(/if \(uPaletteDisplay > 0\.5\) c = pow\(clamp\(c, 0\.0, 1\.0\), vec3\(2\.2\)\);/);
  });

  it('freezes the derivative before it can overflow a 32-bit float', () => {
    // |dz| grows exponentially with the escape count; past ~3.4e38 it is inf and the
    // next step inf − inf = NaN, which GPUs resolve differently. The generator's
    // CPU twin (escapeDe) uses the same limit.
    expect(orbit).toContain('const float DZ_LIMIT = 1e18;');
    expect(orbit).toMatch(/if \(abs\(dz\.x\) \+ abs\(dz\.y\) > DZ_LIMIT\) dzBig = true;/);
    expect(orbit).toMatch(/de = dzBig \? 0\.0 :/);
    const gen = readFileSync(join(import.meta.dirname, '../src/randomizer/generateFractal.ts'), 'utf8');
    expect(gen).toContain('> 1e18) big = true;');
  });

  it('measures the boundary line against a 1080-line image, with a floor in render pixels', () => {
    expect(coloring).toContain('float refPx = viewHeight / 1080.0;');
    expect(coloring).toContain('float w = max(uEdgeWidth * refPx, 1.5 * devPx);');
    expect(frag).toContain('boundaryShade(col, res, 2.0 / uZoom, uResolution.y)');
  });
});

describe('palettes', () => {
  it('the classic list is the first eleven, in their original order', () => {
    expect(Object.keys(PALETTES).slice(0, 11)).toEqual([...CLASSIC_PALETTE_NAMES]);
    expect(CLASSIC_PALETTE_NAMES).toHaveLength(11);
  });

  it('randomizePreset still draws only from the classic eleven', () => {
    // Its palette draw is `list[floor(rng() * list.length)]`: a longer list would
    // change what every old seed produces.
    for (let seed = 0; seed < 300; seed++) {
      expect(CLASSIC_PALETTE_NAMES).toContain(randomizePreset(seed).color.palette);
    }
  });

  it('the designed gradients stay inside displayable range (small overshoot only)', () => {
    const designed = Object.keys(PALETTES).slice(11) as (keyof typeof PALETTES)[];
    expect(designed.length).toBeGreaterThanOrEqual(6);
    for (const name of designed) {
      const { a, b, c, d } = PALETTES[name];
      let lo = Infinity, hi = -Infinity, lumMin = Infinity, lumMax = -Infinity;
      for (let i = 0; i <= 64; i++) {
        const t = i / 64;
        const rgb = [0, 1, 2].map(k => a[k] + b[k] * Math.cos(2 * Math.PI * (c[k] * t + d[k])));
        lo = Math.min(lo, ...rgb); hi = Math.max(hi, ...rgb);
        const [r, g, bl] = rgb.map(v => Math.min(1, Math.max(0, v)));
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
        lumMin = Math.min(lumMin, lum); lumMax = Math.max(lumMax, lum);
      }
      expect(lo, `${name} min`).toBeGreaterThan(-0.3);
      expect(hi, `${name} max`).toBeLessThan(1.3);
      // Each runs from a dark end to a bright one: that is what gives the
      // generator's exposure search something to work with.
      expect(lumMin, `${name} darkest`).toBeLessThan(0.15);
      expect(lumMax, `${name} brightest`).toBeGreaterThan(0.6);
    }
  });
});
