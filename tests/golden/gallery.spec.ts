// Gallery end-to-end tests: downloading/saving adds to the gallery, multiple saves
// in one Generate run form a series, thumbnails render client-side, and another user
// can load any step from the gallery back into the editor.

import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

test('gallery: saves in one Generate run group into a series, render thumbnails, and load back', async ({ page }) => {
  test.setTimeout(120_000);

  // Run 1: Generate a fractal and Save Design twice with a tweak between them.
  await page.getByRole('button', { name: 'Generate Fractal', exact: true }).click();
  await page.waitForTimeout(300);

  const [dl1] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().endsWith('/api/gallery') && r.request().method() === 'POST' && r.status() === 201),
    page.getByRole('button', { name: 'Save Design', exact: true }).click(),
  ]);
  expect(dl1.suggestedFilename()).toMatch(/\.json$/);

  // Tweak Hue shift in Simple -> Color, then Save Design again (same Generate run -> same series).
  const hueInput = page.locator('#controls-panel').getByText('Hue shift').first().locator('..').locator('input[type="text"]');
  await hueInput.fill('60');
  await hueInput.press('Enter');
  await page.waitForTimeout(200);

  await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().endsWith('/api/gallery') && r.request().method() === 'POST' && r.status() === 201),
    page.getByRole('button', { name: 'Save Design', exact: true }).click(),
  ]);

  // Run 2: Generate a new fractal and Save Design once -> must create a separate gallery entry.
  await page.getByRole('button', { name: 'Generate Fractal', exact: true }).click();
  await page.waitForTimeout(300);
  await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().endsWith('/api/gallery') && r.request().method() === 'POST' && r.status() === 201),
    page.getByRole('button', { name: 'Save Design', exact: true }).click(),
  ]);

  // Open the Gallery modal.
  await page.getByRole('button', { name: 'Gallery', exact: true }).click();
  const dialog = page.locator('#gallery-dialog');
  await expect(dialog).toBeVisible();

  // The series from Run 1 appears with a "Series · 2" badge.
  const seriesBadge = dialog.getByText('Series · 2').first();
  await expect(seriesBadge).toBeVisible();

  // Wait for at least the first thumbnail canvas to have non-blank rendered pixels.
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>('#gallery-dialog canvas');
    if (!c) return false;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < data.length; i += 40) {
      if (data[i] + data[i + 1] + data[i + 2] > 20) return true;
    }
    return false;
  }, undefined, { timeout: 30_000 });

  // Open the series drill-down and verify both steps are listed.
  await dialog.getByRole('button', { name: 'View series' }).first().click();
  await expect(dialog.getByText(/Step 1 —/)).toBeVisible();
  await expect(dialog.getByText(/Step 2 —/)).toBeVisible();

  // Load Step 1 back into the editor and confirm the dialog closes.
  await dialog.getByRole('button', { name: 'Load' }).first().click();
  await expect(dialog).toBeHidden();

  // Tweak the loaded gallery design and Save Design -> continues the SAME series (Series · 3).
  await hueInput.fill('-90');
  await hueInput.press('Enter');
  await page.waitForTimeout(200);
  await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().endsWith('/api/gallery') && r.request().method() === 'POST' && r.status() === 201),
    page.getByRole('button', { name: 'Save Design', exact: true }).click(),
  ]);

  await page.getByRole('button', { name: 'Gallery', exact: true }).click();
  await expect(dialog.getByText('Series · 3').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close gallery' }).click();
  await expect(dialog).toBeHidden();

  // Verify /metrics recorded visits, generates, downloads, and gallery actions.
  const metricsRes = await page.request.get('/metrics');
  expect(metricsRes.status()).toBe(200);
  const metrics = await metricsRes.json() as {
    visits: { total: number };
    generates: { total: number; fractal: number };
    downloads: { total: number; design: number };
    gallery: { seriesCount: number; itemCount: number; opens: number; loads: number; submissions: number };
  };
  expect(metrics.visits.total).toBeGreaterThanOrEqual(1);
  expect(metrics.generates.fractal).toBeGreaterThanOrEqual(2);
  expect(metrics.downloads.design).toBeGreaterThanOrEqual(3);
  expect(metrics.gallery.opens).toBeGreaterThanOrEqual(1);
  expect(metrics.gallery.loads).toBeGreaterThanOrEqual(1);
  expect(metrics.gallery.submissions).toBeGreaterThanOrEqual(3);
  expect(metrics.gallery.seriesCount).toBeGreaterThanOrEqual(2);
  expect(metrics.gallery.itemCount).toBeGreaterThanOrEqual(3);
});
