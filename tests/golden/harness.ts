// Golden test harness — capture + diff helpers for Playwright golden tests.
//
// Capture flow (exact, per spec):
//   1. golden.spec.ts navigates to the vite dev server.
//   2. Waits for window.__renderToPng to be available.
//   3. Calls window.__renderToPng(preset) via page.evaluate — returns Uint8Array PNG bytes.
//   4. Diffs against refs/<presetHash>.png using pixelmatch at ≤1% tolerance.
//
// Reference generation: run with UPDATE_REFS=1 to write / overwrite ref PNGs.
// If a ref does not exist and UPDATE_REFS is not set, the test fails with a clear message.

import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Page } from '@playwright/test';
import type { FractalPreset } from '../../src/app/preset.js';

export const GOLDEN_WIDTH  = 400;
export const GOLDEN_HEIGHT = 300;

const REFS_DIR    = path.join(import.meta.dirname, 'refs');
const UPDATE_REFS = process.env['UPDATE_REFS'] === '1' || process.env['UPDATE_REFS'] === 'true';

export async function captureRender(page: Page, preset: FractalPreset): Promise<Uint8Array> {
  // page.evaluate serializes arguments as JSON; we cast on the browser side.
  const bytes = await page.evaluate(
    (p: unknown) => {
      type RenderHook = (preset: unknown) => Promise<Uint8Array>;
      const hook = (window as { __renderToPng?: RenderHook }).__renderToPng;
      if (!hook) throw new Error('window.__renderToPng not found');
      return hook(p).then((a: Uint8Array) => Array.from(a));
    },
    preset as unknown,
  );
  return new Uint8Array(bytes);
}

export function compareToRef(
  actual: Uint8Array,
  hash: string,
  toleranceFraction = 0.01,
): { passed: boolean; mismatchedFraction: number } {
  const refPath = path.join(REFS_DIR, `${hash}.png`);

  if (!fs.existsSync(refPath)) {
    if (UPDATE_REFS) {
      fs.mkdirSync(REFS_DIR, { recursive: true });
      fs.writeFileSync(refPath, Buffer.from(actual));
      return { passed: true, mismatchedFraction: 0 };
    }
    throw new Error(
      `Reference PNG not found: ${refPath}\nRun with UPDATE_REFS=1 to generate references.`,
    );
  }

  const ref = PNG.sync.read(fs.readFileSync(refPath));
  const act = PNG.sync.read(Buffer.from(actual));

  const { width, height } = ref;
  const diffImg  = new PNG({ width, height });
  const mismatched = pixelmatch(ref.data, act.data, diffImg.data, width, height, {
    threshold: 0.1,
  });
  const mismatchedFraction = mismatched / (width * height);

  return { passed: mismatchedFraction <= toleranceFraction, mismatchedFraction };
}
