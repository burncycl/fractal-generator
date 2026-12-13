// Render progress indicator — end-to-end through the real app and Pipeline.render().
//
// Not an image comparison: it lives beside the golden specs because it needs the
// same Playwright + SwiftShader harness. It pins that the indicator stays hidden
// for escape-time fractals, appears when a flame starts accumulating, advances,
// and moves from "Rendering" to "Refining" once the base sample target is reached.

import { test, expect, type Locator } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

async function shownPercent(indicator: Locator): Promise<number> {
  return Number(await indicator.getAttribute('aria-valuenow'));
}

test('progress indicator: hidden for an escape-time fractal', async ({ page }) => {
  await page.getByRole('button', { name: 'Generate Fractal', exact: true }).click();
  const indicator = page.locator('#render-progress');
  await expect(indicator).toHaveAttribute('role', 'progressbar');
  // Let a few frames render: an escape-time image is complete every frame.
  await page.waitForTimeout(500);
  await expect(indicator).toHaveAttribute('data-phase', 'done');
  await expect(indicator).toHaveCSS('opacity', '0');
});

test('progress indicator: a generated flame shows Rendering, advances, then Refining', async ({ page }) => {
  test.setTimeout(180_000);   // SwiftShader accumulates slowly
  const indicator = page.locator('#render-progress');

  await page.getByRole('button', { name: 'Generate Flame' }).click();

  await expect(indicator).toHaveAttribute('data-phase', 'converging', { timeout: 30_000 });
  await expect(indicator).toHaveCSS('opacity', '1');
  await expect(indicator).toHaveText(/^Rendering \d{1,2}%$/);

  // It advances as samples accumulate.
  const first = await shownPercent(indicator);
  await expect.poll(() => shownPercent(indicator), { timeout: 60_000 }).toBeGreaterThan(first);

  // Base target reached → the second phase, with its own 0–99% scale.
  await expect(indicator).toHaveAttribute('data-phase', 'refining', { timeout: 120_000 });
  await expect(indicator).toHaveText(/^Refining \d{1,2}%$/);
  await expect(indicator).toHaveCSS('opacity', '1');
});
