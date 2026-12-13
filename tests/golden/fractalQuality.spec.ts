// Generate Fractal — image quality through the real shaders.
//
// Not reference-image comparisons: these measure properties of the render. They pin
// the two artefacts the escape-time generator used to produce — per-pixel speckle in
// the band next to the set, and a hard contour wherever a non-periodic palette
// wrapped — and that every style's output is free of them.

import { test, expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { FractalPreset } from '../../src/app/preset.js';
import { DEFAULT_PRESET } from '../../src/app/preset.js';
import {
  generateFractalPreset, FRACTAL_STYLES, FRACTAL_STYLE_INFO,
} from '../../src/randomizer/generateFractal.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPngSized?: unknown }).__renderToPngSized === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

type Image = { width: number; height: number; luma: Float32Array; png: Buffer };

/** Render a preset at w×h (1 sample per pixel — what the live view shows). */
async function render(page: Page, preset: FractalPreset, w: number, h: number): Promise<Image> {
  const b64 = await page.evaluate(async ({ p, w, h }) => {
    type Hook = (preset: unknown, w: number, h: number, ssaa?: number) => Promise<Uint8Array>;
    const hook = (window as { __renderToPngSized?: Hook }).__renderToPngSized!;
    const bytes = await hook(p, w, h, 1);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
    }
    return btoa(s);
  }, { p: preset as unknown, w, h });
  const png = Buffer.from(b64, 'base64');
  const img = PNG.sync.read(png);
  const luma = new Float32Array(img.width * img.height);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = (0.2126 * img.data[i * 4] + 0.7152 * img.data[i * 4 + 1] + 0.0722 * img.data[i * 4 + 2]) / 255;
  }
  return { width: img.width, height: img.height, luma, png };
}

/**
 * Speckle: the share of pixels that are isolated extrema — brighter than all eight
 * neighbours by more than `t` luma, or darker than all eight by more than `t`.
 * Smooth gradients, anti-aliased edges and thin lines score ~0; salt-and-pepper
 * noise scores high.
 */
function speckle({ width: w, height: h, luma }: Image, t = 0.08): number {
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = luma[y * w + x];
      let mn = 1, mx = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const q = luma[(y + dy) * w + x + dx];
          if (q < mn) mn = q;
          if (q > mx) mx = q;
        }
      }
      if (p > mx + t || p < mn - t) n++;
    }
  }
  return n / ((w - 2) * (h - 2));
}

/** Largest luminance jump between horizontally adjacent pixels. */
function maxStep({ width: w, height: h, luma }: Image): number {
  let m = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x + 1 < w; x++) {
      const d = Math.abs(luma[y * w + x + 1] - luma[y * w + x]);
      if (d > m) m = d;
    }
  }
  return m;
}

function lumaStats({ luma }: Image): { mean: number; std: number } {
  let s = 0, s2 = 0;
  for (const v of luma) { s += v; s2 += v * v; }
  const mean = s / luma.length;
  return { mean, std: Math.sqrt(Math.max(0, s2 / luma.length - mean * mean)) };
}

// A view the old generator produced (seed 12): Mandelbrot at zoom 154 beside a
// decorated bulb, where the boundary's filaments are finer than a pixel. Coloured
// the original way it is the "grainy" picture; with the boundary treatment it is not.
const DENSE_VIEW: FractalPreset = {
  ...DEFAULT_PRESET,
  name: 'dense boundary view',
  seed: 12,
  fractal: { type: 'mandelbrot', iterations: 528, bailout: 256, juliaConstant: [-0.8, 0.156] },
  view: { zoom: 153.91720210878964, center: [-0.10895430363490345, 0.8938362386603219], rotation: 2.4219984647463018 },
  color: {
    palette: 'aurora', mode: 'smoothIter',
    gradientOffset: 0.20638603996485472, gradientScale: 0.019431364642090464,
    contrast: 1.0183783112443052, brightness: 0.9578689411398954, gamma: 1,
  },
  effects: {
    warp: 0, warpFreq: 3, glow: 0.4986195182427764, bloomThreshold: 0.8546722838655114,
    bloomIntensity: 0.33108585042646155, grain: 0, vignette: 0.3103814788977616, tonemap: 'aces',
  },
};

test('grain: a dense boundary view is speckled the old way and clean with the boundary treatment', async ({ page }) => {
  test.setTimeout(120_000);
  const before = speckle(await render(page, DENSE_VIEW, 960, 540));
  const after  = speckle(await render(page, {
    ...DENSE_VIEW,
    color: { ...DENSE_VIEW.color, edgeWidth: 1.6 },
  }, 960, 540));
  console.log(`dense view speckle — original colouring: ${(before * 100).toFixed(3)}%, with edgeWidth: ${(after * 100).toFixed(3)}%`);

  expect(before, 'the fixture must actually show the defect').toBeGreaterThan(0.005);
  expect(after).toBeLessThan(0.0005);
});

test('palette seam: a non-periodic palette steps at every wrap unless it is mirrored', async ({ page }) => {
  // A smooth field far from the set (no boundary in frame), several palette passes
  // across it, no bloom/vignette/tonemap: any jump between neighbours is the palette.
  const field: FractalPreset = {
    ...DEFAULT_PRESET,
    name: 'smooth field',
    fractal: { type: 'mandelbrot', iterations: 200, bailout: 256, juliaConstant: [-0.8, 0.156] },
    view: { zoom: 1.0, center: [3.0, 2.5], rotation: 0 },
    color: { ...DEFAULT_PRESET.color, palette: 'ice', gradientOffset: 0.1, gradientScale: 2.0 },
    effects: { ...DEFAULT_PRESET.effects, glow: 0, bloomIntensity: 0, vignette: 0, grain: 0, tonemap: 'none' },
  };
  const wrapped  = maxStep(await render(page, field, 640, 360));
  const mirrored = maxStep(await render(page, {
    ...field, color: { ...field.color, paletteWrap: 'mirror' },
  }, 640, 360));
  console.log(`largest neighbour step — fract wrap: ${wrapped.toFixed(3)}, mirrored: ${mirrored.toFixed(3)}`);

  expect(wrapped, 'the fixture must actually show the seam').toBeGreaterThan(0.1);
  expect(mirrored).toBeLessThan(0.04);
});

test('neutral: switching the optional shading fields off explicitly renders the same bytes as leaving them out', async ({ page }) => {
  const plain = await render(page, DEFAULT_PRESET, 400, 300);
  const explicit = await render(page, {
    ...DEFAULT_PRESET,
    color: {
      ...DEFAULT_PRESET.color,
      paletteSpace: 'linear', paletteWrap: 'repeat',
      edgeWidth: 0, halo: 0, stripeDensity: 0, stripeAmount: 0,
    },
  }, 400, 300);
  expect(explicit.png.equals(plain.png)).toBe(true);
});

test('field lines without a boundary line still render (and differ from none)', async ({ page }) => {
  const base: FractalPreset = { ...DEFAULT_PRESET, view: { zoom: 1.2, center: [-0.6, 0.4], rotation: 0 } };
  const plain   = await render(page, base, 400, 300);
  const striped = await render(page, {
    ...base, color: { ...base.color, stripeDensity: 6, stripeAmount: 0.7 },
  }, 400, 300);
  expect(striped.png.equals(plain.png)).toBe(false);
  expect(lumaStats(striped).std).toBeGreaterThan(0.05);
});

// Two seeds per style, at the live view's one sample per pixel. (Kept small: every
// spec file runs in its own worker under software GL, and a heavy file here slows
// the time-sensitive UI tests beside it.)
for (const style of FRACTAL_STYLES) {
  test(`style ${FRACTAL_STYLE_INFO[style].label}: generated images are free of speckle and not flat`, async ({ page }) => {
    test.setTimeout(180_000);
    for (const seed of [1, 3]) {
      const preset = generateFractalPreset(seed, { style });
      const img = await render(page, preset, 800, 450);
      const sp = speckle(img);
      const { mean, std } = lumaStats(img);
      console.log(`${preset.name}: speckle ${(sp * 100).toFixed(3)}%, mean luma ${mean.toFixed(3)}, contrast ${std.toFixed(3)}`);

      expect(sp, `${preset.name} speckle`).toBeLessThan(0.001);
      expect(std, `${preset.name} contrast`).toBeGreaterThan(0.04);
      expect(mean, `${preset.name} too dark`).toBeGreaterThan(0.03);
      expect(mean, `${preset.name} washed out`).toBeLessThan(0.8);
    }
  });
}
