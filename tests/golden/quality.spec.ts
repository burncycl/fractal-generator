// Quality evaluation tests — paste-nexus reference images 706-708.
//
// Purpose: assess perceptual quality of randomly generated fractal renders without
// requiring exact pixel matches. Catches degenerate output (black screen, solid color,
// loss of detail / color / contrast) using metrics derived from human-curated reference
// images saved in tests/quality-refs/.
//
// Reference images (ref-706.png, ref-707.png, ref-708.png) are all FRACTAL
// FLAMES (Apophysis family) — see tests/quality-refs/README.md for provenance
// and what each image pins:
//   706 — earth-toned membranes with circular apertures and rim light
//   707 — deep-blue flowing silk strands over black
//   708 — intricate gold-and-blue clockwork lace rings
//
// For each of QUALITY_SEEDS, the test:
//   1. Generates a FractalPreset via randomizePreset(seed) (deterministic).
//   2. Renders it at 400×300 via window.__renderToPng.
//   3. Computes colorfulness, luminanceContrast, edgeDensity, meanLuminance.
//   4. Asserts luminanceContrast, edgeDensity, and meanLuminance >= reference-derived floors.
//      Colorfulness is logged but not gated (monochromatic palettes are valid output).
//
// Seeds 100, 200, 300, 400, 500 are used (distinct from the unit-test non-degeneracy
// batch that covers seeds 0–99).

import { test, expect } from '@playwright/test';
import * as path from 'node:path';
import { computeMetrics, computeMetricsFromFile, type ImageMetrics } from './imageMetrics.js';
import { captureRender } from './harness.js';
import { RENDER_ONLY_VIEWPORT } from './app.js';
import { randomizePreset } from '../../src/randomizer/ranges.js';
import { randomizeFlamePreset } from '../../src/flame/randomizeFlame.js';
import type { FractalPreset } from '../../src/app/preset.js';

// Only the render hook is used here, so the live view is kept tiny — see app.ts.
test.use({ viewport: RENDER_ONLY_VIEWPORT });

const REFS_DIR     = path.join(import.meta.dirname, '..', 'quality-refs');
const REF_FILES    = ['ref-706.png', 'ref-707.png', 'ref-708.png'];

// Generated images must reach this fraction of the weakest reference for each metric.
// 0.35 is intentionally conservative: reference images are colorful/bright while valid
// fractal renders can be dark and monochromatic — we want to catch degenerate output
// (black screens, featureless blobs) without penalising legitimately dark renders.
const TOLERANCE    = 0.35;

// Hard minimums guarantee the floor is never trivially low.
const HARD_FLOOR: ImageMetrics = {
  colorfulness:      0,     // not a gated metric
  luminanceContrast: 0.02,
  edgeDensity:       0.005,
  meanLuminance:     0.03,  // fixed: dark fractals are valid; just not black
};

// Evaluate all three reference images once at module load (Node.js context, not browser).
const refMetrics: ImageMetrics[] = REF_FILES.map(f =>
  computeMetricsFromFile(path.join(REFS_DIR, f)),
);

function buildFloor(): ImageMetrics {
  const minOf = (key: keyof ImageMetrics): number =>
    Math.max(
      HARD_FLOOR[key],
      Math.min(...refMetrics.map(r => r[key])) * TOLERANCE,
    );
  return {
    // Colorfulness: logged but not gated (monochromatic palettes are valid).
    colorfulness:      0,
    luminanceContrast: minOf('luminanceContrast'),
    edgeDensity:       minOf('edgeDensity'),
    // meanLuminance uses only the hard floor: dark fractals are legitimate output;
    // we just want to catch a pure-black screen.
    meanLuminance:     HARD_FLOOR.meanLuminance,
  };
}

const floor = buildFloor();

// Seeds chosen to exercise a variety of fractal types and palette combinations.
const QUALITY_SEEDS = [100, 200, 300, 400, 500];

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

// Shared gate assertions for one rendered preset.
async function assertQuality(
  page:   Parameters<typeof captureRender>[0],
  label:  string,
  preset: FractalPreset,
): Promise<void> {
  const pngBytes = await captureRender(page, preset);
  const m        = computeMetrics(pngBytes);

  // Informational: log colorfulness alongside the gate metrics.
  // Colorfulness is NOT a gated metric because the randomizer intentionally
  // includes monochromatic palettes that produce near-zero colorfulness by design.
  console.log(
    `${label} metrics — colorfulness: ${m.colorfulness.toFixed(4)}, ` +
    `contrast: ${m.luminanceContrast.toFixed(4)}, ` +
    `edgeDensity: ${m.edgeDensity.toFixed(4)}, ` +
    `meanLum: ${m.meanLuminance.toFixed(4)}`,
  );

  // Structural quality gates: catch blank, solid-color, and featureless renders.

  expect(
    m.luminanceContrast,
    `${label}: luminanceContrast ${m.luminanceContrast.toFixed(4)} < floor ${floor.luminanceContrast.toFixed(4)} ` +
    `(refs: ${refMetrics.map(r => r.luminanceContrast.toFixed(4)).join(', ')})`,
  ).toBeGreaterThanOrEqual(floor.luminanceContrast);

  expect(
    m.edgeDensity,
    `${label}: edgeDensity ${m.edgeDensity.toFixed(4)} < floor ${floor.edgeDensity.toFixed(4)} ` +
    `(refs: ${refMetrics.map(r => r.edgeDensity.toFixed(4)).join(', ')})`,
  ).toBeGreaterThanOrEqual(floor.edgeDensity);

  expect(
    m.meanLuminance,
    `${label}: meanLuminance ${m.meanLuminance.toFixed(4)} < ${floor.meanLuminance.toFixed(4)} — image is too dark`,
  ).toBeGreaterThanOrEqual(floor.meanLuminance);

  // Upper bound: catch blown-out / pure-white output.
  expect(
    m.meanLuminance,
    `${label}: meanLuminance ${m.meanLuminance.toFixed(4)} > 0.90 — image is overexposed`,
  ).toBeLessThanOrEqual(0.90);
}

for (const seed of QUALITY_SEEDS) {
  test(`quality: seed ${seed} meets reference quality floor`, async ({ page }) => {
    await assertQuality(page, `seed ${seed}`, randomizePreset(seed));
  });
}

// ---------------------------------------------------------------------------
// Flame quality gates — the reference images ARE flames, so the flame renderer
// must be exercised across seeds too (adversarial-review fix: previously only
// two fixed golden fixtures covered this codepath).
// ---------------------------------------------------------------------------

// Reduced budget for CI speed: 1M samples at the 400×300 harness size ≈ 8
// samples/pixel — representative of the live density regime (50M at 1080p
// ≈ 24/px) while keeping each SwiftShader render a few seconds.
const FLAME_TEST_BUDGET  = 1_000_000;
const FLAME_QUALITY_SEEDS = [100, 200, 300, 400, 500];

for (const seed of FLAME_QUALITY_SEEDS) {
  test(`quality: flame seed ${seed} meets reference quality floor`, async ({ page }) => {
    const preset = randomizeFlamePreset(seed);
    preset.flame!.sampleBudget = FLAME_TEST_BUDGET;
    await assertQuality(page, `flame seed ${seed}`, preset);
  });
}
