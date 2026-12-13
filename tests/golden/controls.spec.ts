// Control panel + action bar — end-to-end through the real app.
//
// Not image comparisons: these live beside the golden specs because they need the
// same Playwright harness. They pin the Simple/Advanced split, the palette picker,
// the colour trim reaching the rendered canvas, the resizable panel, and the
// simplified Generate / Design / Image buttons.

import { test, expect, type Page } from '@playwright/test';
import * as fs from 'node:fs';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

const panel = (page: Page) => page.locator('#controls-panel');

/** Mean RGB of the canvas, read back through a screenshot of its centre. */
async function canvasScreenshot(page: Page): Promise<Buffer> {
  return page.locator('#fractal-canvas').screenshot();
}

/**
 * A canvas screenshot taken once the picture has stopped changing: two consecutive
 * shots that match. A fixed wait is not enough under software GL — a generated
 * fractal can take longer than that to draw its first frame when other spec files
 * are rendering beside this one.
 */
async function settledScreenshot(page: Page): Promise<Buffer> {
  let prev = await canvasScreenshot(page);
  for (let i = 0; i < 40; i++) {
    // Wait for real animation frames (not a fixed timer) so software GL under
    // parallel load cannot return the same frame twice before progressive AA finishes.
    await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const next = await canvasScreenshot(page);
    if (next.equals(prev)) return next;
    prev = next;
  }
  return prev;
}

test('controls: Simple and Advanced tabs, with nothing truncated', async ({ page }) => {
  const tabs = panel(page).locator('.tp-tbiv_t');
  await expect(tabs).toHaveText(['Simple', 'Advanced']);

  // Tab titles fit: no title is clipped by its own box.
  const clipped = await tabs.evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth).length);
  expect(clipped).toBe(0);

  // Simple shows colour first; Advanced holds every group as a named folder.
  await expect(panel(page).getByText('Hue shift', { exact: true }).first()).toBeVisible();
  await tabs.nth(1).click();
  for (const title of ['Fractal', 'View', 'Color', 'Effects', 'Animation', 'Quality', 'Export']) {
    // (Simple has its own Color and View folders; they are hidden on this tab.)
    await expect(panel(page).locator('.tp-fldv_t:visible', { hasText: new RegExp(`^${title}$`) })).toHaveCount(1);
  }
});

test('controls: the panel can be enlarged and dragged wider', async ({ page }) => {
  const width = async () => (await panel(page).boundingBox())!.width;
  const fontSize = () => panel(page).locator('.tp-rotv').evaluate(e => parseFloat(getComputedStyle(e).fontSize));

  const w0 = await width();
  const f0 = await fontSize();
  expect(w0).toBeGreaterThan(300);          // wider than Tweakpane's 256px default
  expect(f0).toBeGreaterThanOrEqual(12);    // larger than its 11px default

  await page.getByRole('button', { name: 'Larger panel' }).click();
  expect(await width()).toBeGreaterThan(w0 + 100);
  expect(await fontSize()).toBeGreaterThan(f0);

  await page.getByRole('button', { name: 'Smaller panel' }).click();
  expect(await width()).toBeCloseTo(w0, 0);

  // Drag the left edge 150px further left.
  const box = (await panel(page).boundingBox())!;
  await page.mouse.move(box.x, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x - 150, box.y + 40, { steps: 5 });
  await page.mouse.up();
  expect(await width()).toBeGreaterThan(w0 + 120);
});

test('controls: picking a palette and shifting hue both change the picture', async ({ page }) => {
  // Four full-canvas screenshots, each waiting on rendered frames: under software GL
  // with the other spec files running beside it, the default 30 s is not enough.
  test.setTimeout(120_000);
  // App opens on a generated flame; switch to an escape-time fractal to test its 19 palettes.
  await page.getByRole('button', { name: 'Generate Fractal', exact: true }).click();
  await page.waitForTimeout(300);
  const before = await canvasScreenshot(page);

  // Palette picker: escape-time shows its 19 palettes (11 classic + 8 designed
  // gradients); pick a different one.
  const swatches = panel(page).locator('.fg-palette');
  await expect(swatches).toHaveCount(19);
  const initialPalette = await panel(page).locator('.fg-palette[aria-pressed="true"]').getAttribute('data-palette');
  const nextPalette = initialPalette === 'fire' ? 'spectral' : 'fire';
  await panel(page).locator(`.fg-palette[data-palette="${nextPalette}"]`).click();
  await expect(panel(page).locator('.fg-palette[aria-pressed="true"]')).toHaveAttribute('data-palette', nextPalette);
  await expect(panel(page).getByText(`Palette: ${nextPalette}`)).toBeVisible();
  await page.waitForTimeout(300);
  const afterPalette = await canvasScreenshot(page);
  expect(afterPalette.equals(before)).toBe(false);

  // Hue shift (Simple → Color): type a value into the slider's number box.
  const hue = panel(page).locator('.tp-lblv', { hasText: 'Hue shift' }).first().locator('input');
  await hue.fill('120');
  await hue.press('Enter');
  await page.waitForTimeout(300);
  const afterHue = await canvasScreenshot(page);
  expect(afterHue.equals(afterPalette)).toBe(false);

  // Reset puts the trim back: the picture returns to the palette-only state.
  await page.getByRole('button', { name: 'Reset color adjustments' }).click();
  await page.waitForTimeout(300);
  expect((await canvasScreenshot(page)).equals(afterPalette)).toBe(true);
});

test('action bar: Generate Fractal makes a new image; the old button names are gone', async ({ page }) => {
  for (const name of ['Generate Fractal', 'Generate Flame', 'Open Design', 'Save Design', 'Download Image']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  for (const name of ['Save', 'Load', 'Import', 'Export Preset', 'Randomize', 'Export Image']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByLabel('Image format').locator('option')).toHaveText(['PNG', 'JPEG']);

  const before = await canvasScreenshot(page);
  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(400);
  expect((await canvasScreenshot(page)).equals(before)).toBe(false);
});

test('action bar: a flame switches the picker to flame palettes and shows the colour strip', async ({ page }) => {
  await expect(panel(page).locator('#flame-color-strip')).toBeHidden();
  await page.getByRole('button', { name: 'Generate Flame' }).click();
  await expect(panel(page).locator('#flame-color-strip')).toBeVisible({ timeout: 30_000 });
  expect(await panel(page).locator('.fg-palette').count()).toBeGreaterThan(19);
  await expect(panel(page).locator('.fg-palette[aria-pressed="true"]')).toHaveCount(1);
  // Escape-time-only sliders are hidden for flames.
  await expect(panel(page).getByText('Color shift', { exact: true }).first()).toBeHidden();

  // Choosing another flame palette restarts the render with it.
  await panel(page).locator('.fg-palette[data-palette="grad-ember"]').click();
  await expect(panel(page).getByText('Palette: grad-ember')).toBeVisible();
  await expect(page.locator('#render-progress')).toHaveAttribute('data-phase', 'converging', { timeout: 30_000 });
});

test('colour trim on a flame recolours it without restarting the render', async ({ page }) => {
  test.setTimeout(180_000);   // SwiftShader accumulates slowly
  const progress = page.locator('#render-progress');
  await page.getByRole('button', { name: 'Generate Flame' }).click();
  await expect(progress).toHaveAttribute('data-phase', 'refining', { timeout: 150_000 });

  const before = await canvasScreenshot(page);
  const hue = panel(page).locator('.tp-lblv', { hasText: 'Hue shift' }).first().locator('input');
  await hue.fill('90');
  await hue.press('Enter');

  // A restart would drop back to "converging"; the trim is a grade-pass uniform.
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(150);
    await expect(progress).not.toHaveAttribute('data-phase', 'converging');
  }
  expect((await canvasScreenshot(page)).equals(before)).toBe(false);
});

/** The current design, read back through a Save Design download. */
async function savedDesign(page: Page): Promise<{ name: string; color: Record<string, unknown> }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save Design' }).click(),
  ]);
  return JSON.parse(fs.readFileSync(await download.path(), 'utf8')) as { name: string; color: Record<string, unknown> };
}

test('editing one control right after generating changes only that control', async ({ page }) => {
  // Tweakpane writes each binding's *constrained* value (clamped to the slider's
  // range, snapped to its step) back into the bound object whenever a refresh
  // changes it. Those snapped values used to sit in the panel's state until the
  // next store notification (the once-a-second fps sample, if the rate changed),
  // so an edit made before then rewrote every slider-bound field: the view jumped
  // by up to half a step of Real/Imag, and a flame restarted.
  // Generate and edit inside one task, so nothing can run in between.
  const generateThenSetHue = (button: string) => page.evaluate((name) => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent === name)!;
    btn.click();
    const row = [...document.querySelectorAll('#controls-panel .tp-lblv')]
      .find(el => el.querySelector('.tp-lblv_l')?.textContent === 'Hue shift')!;
    const input = row.querySelector('input')!;
    input.value = '25';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, button);
  const onGrid = (v: number, step: number): boolean => Math.abs(v / step - Math.round(v / step)) < 1e-6;

  await generateThenSetHue('Generate Fractal');
  const fractal = await savedDesign(page) as unknown as {
    color: Record<string, number | string>; view: { center: [number, number]; rotation: number };
  };
  expect(fractal.color['hueShift']).toBe(25);
  // Generated values are continuous; landing on the sliders' steps means they were rewritten.
  expect(onGrid(fractal.color['brightness'] as number, 0.01), 'brightness snapped to its slider step').toBe(false);
  expect(onGrid(fractal.color['contrast'] as number, 0.01), 'contrast snapped').toBe(false);
  expect(onGrid(fractal.view.center[0], 0.0001), 'view centre snapped').toBe(false);
  expect(onGrid(fractal.view.rotation, 0.01), 'rotation snapped').toBe(false);
  // And the boundary treatment is still there.
  expect(fractal.color['edgeWidth']).toBeGreaterThan(0);
  expect(fractal.color['paletteWrap']).toBe('mirror');
  expect(fractal.color['paletteSpace']).toBe('display');
});

test('editing a control changes only that control (after the panel has settled)', async ({ page }) => {
  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(400);
  const before = await savedDesign(page);
  const hue = panel(page).locator('.tp-lblv', { hasText: 'Hue shift' }).first().locator('input');
  await hue.fill('25');
  await hue.press('Enter');
  const after = await savedDesign(page);
  expect(after.color).toEqual({ ...before.color, hueShift: 25 });
  expect({ ...after, color: null }).toEqual({ ...before, color: null });
});

test('picking a designed palette reads it as its swatch shows it', async ({ page }) => {
  // The default image predates the designed gradients: no display/mirror fields.
  expect((await savedDesign(page)).color['paletteSpace']).toBeUndefined();

  await panel(page).locator('.fg-palette[data-palette="midnight-gold"]').click();
  await expect(panel(page).getByText('Palette: midnight-gold')).toBeVisible();
  const designed = (await savedDesign(page)).color;
  expect(designed['palette']).toBe('midnight-gold');
  expect(designed['paletteSpace']).toBe('display');
  expect(designed['paletteWrap']).toBe('mirror');
});

test('boundary and field-line controls live in Advanced → Color and reach the picture', async ({ page }) => {
  await panel(page).locator('.tp-tbiv_t').nth(1).click();
  await panel(page).locator('.tp-fldv_t:visible', { hasText: /^Color$/ }).click();
  for (const label of ['Edge line', 'Edge glow', 'Field lines', 'Line strength']) {
    await expect(panel(page).getByText(label, { exact: true }).first()).toBeVisible();
  }
  const before = await canvasScreenshot(page);
  const edge = panel(page).locator('.tp-lblv:visible', { hasText: 'Edge line' }).locator('input');
  await edge.fill('3');
  await edge.press('Enter');
  await page.waitForTimeout(300);
  expect((await canvasScreenshot(page)).equals(before)).toBe(false);
  expect((await savedDesign(page)).color['edgeWidth']).toBe(3);

  // Back to 0 removes the field again: an untouched design keeps its exact shape.
  await edge.fill('0');
  await edge.press('Enter');
  await page.waitForTimeout(200);
  expect('edgeWidth' in (await savedDesign(page)).color).toBe(false);
});

test('design file: Save Design then Open Design reproduces the exact image', async ({ page }) => {
  test.setTimeout(120_000);
  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(500);
  const original = await settledScreenshot(page);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save Design' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const file = await download.path();
  const design = JSON.parse(fs.readFileSync(file, 'utf8')) as { renderer: string; seed: number };
  expect(design.renderer).toBe('shader-fractal');

  // Move away to a different image, then open the saved design.
  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(500);
  expect((await settledScreenshot(page)).equals(original)).toBe(false);

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open Design' }).click(),
  ]);
  await chooser.setFiles(file);
  await page.waitForTimeout(500);
  expect((await settledScreenshot(page)).equals(original)).toBe(true);
});

test('image download: JPEG is offered and downloads a .jpg', async ({ page }) => {
  await page.getByLabel('Image format').selectOption('jpeg');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.getByRole('button', { name: 'Download Image' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.jpg$/);
  const bytes = fs.readFileSync(await download.path());
  // JPEG files start with the SOI marker FF D8 FF.
  expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xff, 0xd8, 0xff]);
});
