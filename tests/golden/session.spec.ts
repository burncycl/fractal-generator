// Session resume — end-to-end through the real app and the localStorage adapter.
//
// Not image comparisons against references: these live beside the golden specs
// because they need the same Playwright harness. There is no "save to browser"
// button; `App` saves the open design through the PresetStore port when the page
// is hidden or closed and restores it at startup. These tests pin that the design
// that comes back is exactly the one that was on screen, and that bad saved data
// cannot keep the app from starting.

import { test, expect, type Page } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const STORAGE_KEY = 'fractal-generator:preset';

async function appReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
}

// The picture only: the left part of the canvas, clear of the control panel and the
// action bar. (A slider knob can sit one pixel differently after a panel refresh
// than after a fresh page load for the same value — not what is being pinned here.)
const snap = (page: Page): Promise<Buffer> =>
  page.screenshot({ clip: { x: 0, y: 40, width: 420, height: 440 } });

/**
 * The picture once it has stopped changing: under software GL (and a busy machine)
 * a new image can take well over a fixed wait to reach the screen, so poll until
 * two consecutive screenshots agree instead of sleeping a guessed amount.
 */
async function canvasScreenshot(page: Page): Promise<Buffer> {
  let prev = await snap(page);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(250);
    const next = await snap(page);
    if (next.equals(prev)) return next;
    prev = next;
  }
  throw new Error('the canvas never settled');
}

const savedDesign = (page: Page): Promise<string | null> =>
  page.evaluate(key => localStorage.getItem(key), STORAGE_KEY);

test('session resume: a reload brings back the generated fractal', async ({ page }) => {
  await page.goto('/');
  await appReady(page);
  // Initial page opens on a progressively-refining flame; grab a single snapshot
  // without waiting for full flame refinement.
  const initial = await page.locator('#fractal-canvas').screenshot();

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
