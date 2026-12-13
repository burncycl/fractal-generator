// Gallery end-to-end tests: downloading/saving adds to the gallery, multiple saves
// in one Generate run form a series, thumbnails render client-side, and another user
// can load any step from the gallery back into the editor.
//
// The gallery lives in the dev server and is shared by every worker: other specs
// add to it whenever they click Save Design. So this test never assumes its own
// designs are the only ones, or the first ones, in the list — it finds its cards by
// the names of the designs it saved.

import { test, expect, type Download } from '@playwright/test';
import * as fs from 'node:fs';
import { appReady } from './app.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await appReady(page);
});

const designName = async (download: Download): Promise<string> =>
  (JSON.parse(fs.readFileSync(await download.path(), 'utf8')) as { name: string }).name;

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
  const run1 = await designName(dl1);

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
  const [dl3] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().endsWith('/api/gallery') && r.request().method() === 'POST' && r.status() === 201),
    page.getByRole('button', { name: 'Save Design', exact: true }).click(),
  ]);
  const run2 = await designName(dl3);
  expect(run2).not.toBe(run1);

  // Open the Gallery modal.
  await page.getByRole('button', { name: 'Gallery', exact: true }).click();
  const dialog = page.locator('#gallery-dialog');
  await expect(dialog).toBeVisible();
  const card = (name: string) =>
    dialog.locator('.fg-gal-card').filter({ has: page.locator('.fg-gal-title', { hasText: new RegExp(`^${name}$`) }) });

  // The series from Run 1 appears with a "Series · 2" badge; Run 2 is a card of its own, without one.
  await expect(card(run1)).toHaveCount(1);
  await expect(card(run1).getByText('Series · 2')).toBeVisible();
  await expect(card(run2)).toHaveCount(1);
  await expect(card(run2).locator('.fg-gal-badge')).toHaveCount(0);

  // Wait for the newest card's thumbnail canvas to have non-blank rendered pixels.
  await expect.poll(() => card(run2).locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < data.length; i += 40) {
      if (data[i] + data[i + 1] + data[i + 2] > 20) return true;
    }
    return false;
  }), { timeout: 30_000 }).toBe(true);

  // Open the series drill-down and verify both steps are listed.
  await card(run1).getByRole('button', { name: 'View series' }).click();
  await expect(dialog.getByText(`Step 1 — ${run1}`, { exact: true })).toBeVisible();
  await expect(dialog.getByText(`Step 2 — ${run1}`, { exact: true })).toBeVisible();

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
  await expect(card(run1).getByText('Series · 3')).toBeVisible();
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
