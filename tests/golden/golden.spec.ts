// Golden image regression tests (Playwright + SwiftShader).
//
// Launch flags used for deterministic software GL:
//   --use-gl=angle --use-angle=swiftshader-webgl --hide-scrollbars
// (set in playwright.config.ts → use.launchOptions)
//
// If SwiftShader is unavailable on a machine, substitute with:
//   --use-gl=swiftshader
// and document the substitution here. Do not silently skip the gate.
//
// Run once with UPDATE_REFS=1 to generate reference PNGs into tests/golden/refs/.
// Subsequent runs compare against those committed references (≤1% mismatch tolerance).

import { test, expect } from '@playwright/test';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { hashPreset } from '../../src/utils/hash.js';
import { captureRender, compareToRef } from './harness.js';
import { RENDER_ONLY_VIEWPORT } from './app.js';
import { DEFAULT_PRESET } from '../../src/app/preset.js';
import type { FractalPreset } from '../../src/app/preset.js';
import { randomizeFlamePreset } from '../../src/flame/randomizeFlame.js';

const FIXTURES_DIR = path.join(import.meta.dirname, 'fixtures');

// Only the render hook is used here, so the live view is kept tiny — see app.ts.
test.use({ viewport: RENDER_ONLY_VIEWPORT });

interface FixtureEntry { name: string; preset: FractalPreset }

function loadFixtures(): FixtureEntry[] {
  return fs.readdirSync(FIXTURES_DIR)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => ({
      name:   f.replace(/\.json$/, ''),
      preset: JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, f), 'utf8')) as FractalPreset,
    }));
}

const fixtures = loadFixtures();

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // Wait until the test hook is ready (App.init() exposes it).
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

for (const { name, preset } of fixtures) {
  test(`golden: ${name}`, async ({ page }) => {
    const hash     = hashPreset(preset);
    const pngBytes = await captureRender(page, preset);
    const { passed, mismatchedFraction } = compareToRef(pngBytes, hash);
    expect(
      passed,
      `Golden mismatch for "${name}" (hash=${hash}): ${(mismatchedFraction * 100).toFixed(2)}% pixels differ (tolerance 1%)`,
    ).toBe(true);
  });
}

// ---------------------------------------------------------------------------
// Phase 7 — Determinism render tests (spec test (a))
// Source-level assertions (spec test (b)) live in tests/uniforms.test.ts.
// ---------------------------------------------------------------------------

// Base preset: grain>0, warp=0, drift=0 so only seed+fragCoord can vary output.
const GRAIN_BASE: FractalPreset = {
  ...DEFAULT_PRESET,
  seed:      1,
  effects:   { ...DEFAULT_PRESET.effects, grain: 0.05, warp: 0, warpFreq: 3, bloomIntensity: 0 },
  animation: { ...DEFAULT_PRESET.animation, enabled: false, drift: 0 },
  export:    { ...DEFAULT_PRESET.export, width: 200, height: 150, timeSample: 0 },
};

test('Phase 7(a): same preset renders byte-identically (grain determinism)', async ({ page }) => {
  const bytes1 = await captureRender(page, GRAIN_BASE);
  const bytes2 = await captureRender(page, GRAIN_BASE);
  expect(Array.from(bytes1)).toEqual(Array.from(bytes2));
});

test('Phase 7(a): different seed produces different grain output', async ({ page }) => {
  const bytes1 = await captureRender(page, { ...GRAIN_BASE, seed: 1 });
  const bytes2 = await captureRender(page, { ...GRAIN_BASE, seed: 42 });
  const different = Array.from(bytes1).some((b, i) => b !== bytes2[i]);
  expect(different, 'Different seeds must produce different grain').toBe(true);
});

test('Phase 7(a): grain does NOT change with timeSample when warp=0 drift=0 (G4)', async ({ page }) => {
  // warp=0 and drift=0 → only seed+fragCoord affects output → timeSample change = no-op.
  const bytes1 = await captureRender(page, { ...GRAIN_BASE, export: { ...GRAIN_BASE.export, timeSample: 0 } });
  const bytes2 = await captureRender(page, { ...GRAIN_BASE, export: { ...GRAIN_BASE.export, timeSample: 10 } });
  expect(Array.from(bytes1)).toEqual(Array.from(bytes2));
});

// ---------------------------------------------------------------------------
// Phase 7 — Frozen-time & palette drift tests (spec test (c))
// ---------------------------------------------------------------------------

test('Phase 7(c): uTime drives palette drift — different timeSample → different output', async ({ page }) => {
  // drift=1.0 makes goff advance with time; warp=0, grain=0 isolate to drift only.
  const base: FractalPreset = {
    ...DEFAULT_PRESET,
    effects:   { ...DEFAULT_PRESET.effects, grain: 0, warp: 0, bloomIntensity: 0 },
    animation: { ...DEFAULT_PRESET.animation, enabled: true, drift: 1.0, speed: 1.0 },
    color:     { ...DEFAULT_PRESET.color, gradientScale: 1.0 },
    export:    { ...DEFAULT_PRESET.export, width: 200, height: 150 },
  };
  const bytes0 = await captureRender(page, { ...base, export: { ...base.export, timeSample: 0 } });
  const bytes5 = await captureRender(page, { ...base, export: { ...base.export, timeSample: 5 } });
  const different = Array.from(bytes0).some((b, i) => b !== bytes5[i]);
  expect(different, 'drift>0 with different timeSample must produce different output (uTime drives drift)').toBe(true);
});

// ---------------------------------------------------------------------------
// Flame determinism tests (spec Phase 9)
// ---------------------------------------------------------------------------

// Flame golden coverage has two halves:
//   • fixtures/flame-seed7-membrane.json, flame-seed13-lace.json — *flame-v2*
//     genomes frozen as JSON (random-soup xforms, cmap palettes, no xaos, no
//     highlightPower). They pin that presets saved before flame-v3 still load
//     and render through the current pipeline (run by the fixtures loop above).
//   • the generated presets below — flame-v3 genomes straight from the
//     generator, with styles forced so both the layered-flow path (xaos rows,
//     finalXform lens, gradient palette) and the classic nonlinear path are
//     rendered regardless of which style a seed happens to draw.
//
// Base flame preset: fixed seed, small sampleBudget for fast golden renders.
const FLAME_BASE = (() => {
  const p = randomizeFlamePreset(7, { style: 'silk' });
  p.flame!.sampleBudget = 200_000;
  p.name = 'flame-v3-silk';
  return p;
})();

test('flame: same (genome, seed) renders byte-identically across two calls (G4)', async ({ page }) => {
  const bytes1 = await captureRender(page, FLAME_BASE);
  const bytes2 = await captureRender(page, FLAME_BASE);
  expect(Array.from(bytes1)).toEqual(Array.from(bytes2));
});

test('flame: different seed produces different render output', async ({ page }) => {
  const p1 = { ...FLAME_BASE, seed: 7 };
  // Build a second flame genome from a different seed so the genome is different too.
  const p2 = (() => { const p = randomizeFlamePreset(13, { style: 'foam' }); p.flame!.sampleBudget = 200_000; return p; })();
  const bytes1 = await captureRender(page, p1);
  const bytes2 = await captureRender(page, p2);
  const different = Array.from(bytes1).some((b, i) => b !== bytes2[i]);
  expect(different, 'Different flame seeds must produce different render output').toBe(true);
});

test('flame: generated flame-v3 silk preset matches its golden reference', async ({ page }) => {
  const hash     = hashPreset(FLAME_BASE);
  const pngBytes = await captureRender(page, FLAME_BASE);
  const { passed, mismatchedFraction } = compareToRef(pngBytes, hash);
  expect(
    passed,
    `Flame golden mismatch (hash=${hash}): ${(mismatchedFraction * 100).toFixed(2)}% pixels differ`,
  ).toBe(true);
});

test('flame: generated flame-v3 foam preset matches its golden reference', async ({ page }) => {
  const lacePreset = (() => {
    const p = randomizeFlamePreset(13, { style: 'foam' });
    p.flame!.sampleBudget = 200_000;
    p.name = 'flame-v3-foam';
    return p;
  })();
  const hash     = hashPreset(lacePreset);
  const pngBytes = await captureRender(page, lacePreset);
  const { passed, mismatchedFraction } = compareToRef(pngBytes, hash);
  expect(
    passed,
    `Flame golden mismatch (hash=${hash}): ${(mismatchedFraction * 100).toFixed(2)}% pixels differ`,
  ).toBe(true);
});

test('Phase 7(c): same preset + same timeSample always byte-identical (renderToBuffer is time-deterministic)', async ({ page }) => {
  // renderToBuffer uses export.timeSample (not wall-clock), so two calls with the same
  // preset and timeSample must be byte-identical regardless of elapsed real time.
  const p: FractalPreset = {
    ...DEFAULT_PRESET,
    effects:   { ...DEFAULT_PRESET.effects, grain: 0, warp: 0 },
    animation: { ...DEFAULT_PRESET.animation, enabled: false, drift: 1.0 },
    export:    { ...DEFAULT_PRESET.export, width: 200, height: 150, timeSample: 0 },
  };
  const bytes1 = await captureRender(page, p);
  const bytes2 = await captureRender(page, p);
  expect(Array.from(bytes1)).toEqual(Array.from(bytes2));
});
