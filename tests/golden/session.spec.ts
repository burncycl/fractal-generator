// Session resume — end-to-end through the real app and the localStorage adapter.
//
// Not image comparisons against references: these live beside the golden specs
// because they need the same Playwright harness. There is no "save to browser"
// button; `App` saves the open design through the PresetStore port when the page
// is hidden or closed and restores it at startup. These tests pin that the design
// that comes back is exactly the one that was on screen, and that bad saved data
// cannot keep the app from starting.

import { test, expect, type Page } from '@playwright/test';
import { FIRST_VISIT, PRESET_KEY as STORAGE_KEY, appReady, picture, settledPicture } from './app.js';

test.describe.configure({ timeout: 180_000 });

// These tests are about what is and is not in storage, so they start with none: a
// first visit, which opens on a freshly generated flame. (Every other spec starts
// as a returning visitor on the default image — see app.ts.)
test.use({ storageState: FIRST_VISIT });

// The picture only — the canvas's own pixels, without the control panel over it (a
// slider knob can sit one pixel differently after a panel refresh than after a fresh
// page load for the same value; not what is being pinned here) — once it has stopped
// changing.
const canvasScreenshot = settledPicture;

const savedDesign = (page: Page): Promise<string | null> =>
  page.evaluate(key => localStorage.getItem(key), STORAGE_KEY);

test('first visit: opens on a freshly generated flame, and nothing is stored while the page is in use', async ({ page }) => {
  await page.goto('/');
  await appReady(page);
  // A flame, with the flame controls, and it is rendering.
  await expect(page.locator('#flame-color-strip')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#render-progress')).not.toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
  expect(await savedDesign(page)).toBeNull();

  // Leaving the page saves that flame; the next visit resumes it instead of generating another.
  await page.reload();
  await appReady(page);
  const saved = JSON.parse((await savedDesign(page))!) as { renderer: string; name: string };
  expect(saved.renderer).toBe('flame');
  await expect(page.locator('#flame-color-strip')).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await appReady(page);
  expect((JSON.parse((await savedDesign(page))!) as { name: string }).name).toBe(saved.name);
});

test('session resume: a reload brings back the generated fractal', async ({ page }) => {
  await page.goto('/');
  await appReady(page);
  // Initial page opens on a progressively-refining flame; grab a single snapshot
  // without waiting for full flame refinement.
  const initial = await picture(page);

  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(500);
  const generated = await canvasScreenshot(page);
  expect(generated.equals(initial)).toBe(false);

  // Nothing is written while the page is in use — only when it is left.
  expect(await savedDesign(page)).toBeNull();

  await page.reload();
  await appReady(page);
  expect((await canvasScreenshot(page)).equals(generated)).toBe(true);

  // The restored design is the saved one, field for field: leaving the page again
  // writes the same design back.
  const first = await savedDesign(page);
  expect(first).not.toBeNull();
  await page.reload();
  await appReady(page);
  expect(JSON.parse((await savedDesign(page))!)).toEqual(JSON.parse(first!));
});

test('session resume: hiding the tab saves the design for the next visit', async ({ page, context }) => {
  await page.goto('/');
  await appReady(page);
  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(500);
  const generated = await canvasScreenshot(page);

  const setVisibility = (state: 'hidden' | 'visible') =>
    page.evaluate(s => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);

  // Coming back to the tab is not a save point…
  await setVisibility('visible');
  expect(await savedDesign(page)).toBeNull();
  // …leaving it is. (Mobile browsers and tab discards never fire `pagehide`.)
  await setVisibility('hidden');
  expect(await savedDesign(page)).not.toBeNull();

  // A second tab in the same browser profile opens on that design.
  const second = await context.newPage();
  await second.goto('/');
  await appReady(second);
  expect((await canvasScreenshot(second)).equals(generated)).toBe(true);
});

test('session resume: a flame comes back as the same flame', async ({ page }) => {
  test.setTimeout(180_000);   // generating and restarting a flame under software GL
  await page.goto('/');
  await appReady(page);
  await page.getByRole('button', { name: 'Generate Flame' }).click();
  await expect(page.locator('#flame-color-strip')).toBeVisible({ timeout: 30_000 });

  await page.reload();
  await appReady(page);
  const first = await savedDesign(page);
  expect(first).not.toBeNull();
  expect((JSON.parse(first!) as { renderer: string }).renderer).toBe('flame');

  // It restarts as a flame (controls and renderer agree)…
  await expect(page.locator('#flame-color-strip')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#render-progress')).not.toHaveAttribute('data-phase', 'done', { timeout: 30_000 });

  // …and the genome survives the trip through storage unchanged, so the chaos game
  // replays the same image.
  await page.reload();
  await appReady(page);
  expect(JSON.parse((await savedDesign(page))!)).toEqual(JSON.parse(first!));
});

const UNUSABLE: ReadonlyArray<readonly [string, string]> = [
  ['text that is not JSON', '{not json'],
  ['JSON that is not a design', JSON.stringify({ version: 3, fractal: { type: 'no-such-fractal' } })],
  ['a design with a broken flame', JSON.stringify({ version: 3, renderer: 'flame', flame: { xforms: 'none' } })],
];

for (const [what, stored] of UNUSABLE) {
  test(`session resume: ${what} in storage falls back cleanly to a fresh generated flame`, async ({ page }) => {
    await page.goto('/');
    await appReady(page);

    // Planted by an init script: it runs after the old page's `pagehide` save and
    // before the app reads storage on the new page.
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [STORAGE_KEY, stored] as const,
    );
    await page.reload();
    await appReady(page);
    await expect(page.locator('#flame-color-strip')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Generate Fractal' })).toBeVisible();
  });
}
