// "About" panel — the app's description as real page text.
//
// Not an image comparison. The app is one <canvas>, so its description lives in
// the static HTML, inside a <dialog> that the About button opens as a modal:
// readable by search engines and screen readers, and a proper explanation of the
// site for a visitor. These tests pin that it is there, stays out of the way,
// opens, and closes every way a modal should.

import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

const dialog = (page: import('@playwright/test').Page) => page.locator('#about-dialog');
const aboutButton = (page: import('@playwright/test').Page) => page.getByRole('button', { name: 'About', exact: true });

test('about: closed by default; the button is small and clear of the controls and buttons', async ({ page }) => {
  await expect(dialog(page)).toBeHidden();
  await expect(aboutButton(page)).toBeVisible();

  const box = (await aboutButton(page).boundingBox())!;
  expect(box.width).toBeLessThan(90);
  expect(box.height).toBeLessThan(40);
  for (const other of ['#controls-panel', '#action-bar']) {
    const o = (await page.locator(other).boundingBox())!;
    const overlaps = box.x < o.x + o.width && o.x < box.x + box.width && box.y < o.y + o.height && o.y < box.y + box.height;
    expect(overlaps, `About overlaps ${other}`).toBe(false);
  }
});

test('about: the button opens a modal that explains the site', async ({ page }) => {
  await aboutButton(page).click();
  await expect(dialog(page)).toBeVisible();
  // A true modal: the rest of the page is inert behind it.
  expect(await dialog(page).evaluate(d => d.matches(':modal'))).toBe(true);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fractal Background Generator');
  for (const section of ['How to use it', 'Flame families', 'Mandelbrot and Julia fractals', 'Tips', 'Privacy and requirements']) {
    await expect(dialog(page).getByRole('heading', { level: 2, name: section })).toBeAttached();
  }
  await expect(dialog(page)).toContainText('Generate Flame');
  await expect(dialog(page)).toContainText('Download Image');

  // It is centred, fits the window, and scrolls inside itself.
  const b = (await dialog(page).boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(viewport.width);
  expect(b.y + b.height).toBeLessThanOrEqual(viewport.height);
  expect(Math.abs(b.x + b.width / 2 - viewport.width / 2)).toBeLessThan(2);
  const scrolls = await page.locator('#about-body').evaluate(e => e.scrollHeight > e.clientHeight);
  expect(scrolls).toBe(true);   // at the 800×600 test window the text is taller than the dialog
  // The header (title + close) and the footer stay in view while the body scrolls.
  await page.locator('#about-body').evaluate(e => { e.scrollTop = e.scrollHeight; });
  await expect(page.locator('#about-close')).toBeInViewport();
  await expect(dialog(page).getByRole('button', { name: 'Start creating' })).toBeInViewport();
  await expect(dialog(page).getByText('Needs a current version of Chrome')).toBeInViewport();
});

test('about: closes with ×, with Escape, with the footer button, and by clicking outside', async ({ page }) => {
  const closers: Array<[string, () => Promise<void>]> = [
    ['×',            () => page.locator('#about-close').click()],
    ['Escape',       () => page.keyboard.press('Escape')],
    ['footer',       () => dialog(page).getByRole('button', { name: 'Start creating' }).click()],
    ['click outside', () => page.mouse.click(5, 300)],
  ];
  for (const [how, close] of closers) {
    await aboutButton(page).click();
    await expect(dialog(page), `did not open before "${how}"`).toBeVisible();
    await close();
    await expect(dialog(page), `"${how}" did not close it`).toBeHidden();
    // Focus goes back to the button that opened it.
    await expect(aboutButton(page)).toBeFocused();
  }

  // A click inside the dialog does not close it.
  await aboutButton(page).click();
  await dialog(page).getByText('How to use it').click();
  await expect(dialog(page)).toBeVisible();
});

test('about: the app behind is untouched by opening and closing it', async ({ page }) => {
  // Switch to an escape-time fractal so the canvas settles quickly (flames refine for ~20s).
  await page.getByRole('button', { name: 'Generate Fractal', exact: true }).click();
  const picture = (): Promise<Buffer> => page.screenshot({ clip: { x: 120, y: 60, width: 300, height: 300 } });
  // Let progressive escape-time AA finish its 16 frames before snapshotting.
  let before = await picture();
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const next = await picture();
    if (next.equals(before)) break;
    before = next;
  }
  await aboutButton(page).click();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  expect((await picture()).equals(before)).toBe(true);
  await page.getByRole('button', { name: 'Generate Fractal' }).click();
  await page.waitForTimeout(500);
  expect((await picture()).equals(before)).toBe(false);
});

test('mobile layout: About and Gallery buttons stay clear of Controls and canvas locks touch scrolling', async ({ browser }) => {
  // Fresh mobile browser context (no prior desktop session in localStorage).
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto('/');
    await page.waitForFunction(
      () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
      undefined,
      { timeout: 30_000 },
    );

    const aboutBox   = (await aboutButton(page).boundingBox())!;
    const galleryBox = (await page.locator('#gallery-button').boundingBox())!;
    const panelBox   = (await page.locator('#controls-panel').boundingBox())!;

    // Controls must sit below the top-left About / Gallery row, never overlapping them.
    expect(panelBox.y).toBeGreaterThanOrEqual(aboutBox.y + aboutBox.height);
    expect(panelBox.y).toBeGreaterThanOrEqual(galleryBox.y + galleryBox.height);

    // Canvas and body lock out page scrolling / rubber-banding on touch devices.
    const styles = await page.evaluate(() => ({
      canvasTouch: getComputedStyle(document.querySelector('#fractal-canvas')!).touchAction,
      bodyOverscroll: getComputedStyle(document.body).overscrollBehavior,
      bodyOverflow: getComputedStyle(document.body).overflow,
    }));
    expect(styles.canvasTouch).toBe('none');
    expect(styles.bodyOverscroll).toBe('none');
    expect(styles.bodyOverflow).toBe('hidden');

    // Mobile visit defaults Image size to the device's portrait resolution and offers phone presets.
    const selRes = page.locator('select[aria-label="Image size"]');
    await expect(selRes).toHaveValue('390x844');
    await expect(selRes.locator('option[value="1080x2400"]')).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test('about: the page head carries the title, description and canonical address', async ({ page }) => {
  await expect(page).toHaveTitle(/Fractal Background Generator/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /fractal flame/i);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://fractal.burncycl.net/');
  // The structured-data block is present and valid JSON in the live document.
  const ld = await page.locator('script[type="application/ld+json"]').textContent();
  expect((JSON.parse(ld!) as { '@type': string })['@type']).toBe('WebApplication');
});

test('about: the crawler files are served', async ({ page, request }) => {
  for (const [file, expected] of [
    ['/robots.txt', 'Sitemap: https://fractal.burncycl.net/sitemap.xml'],
    ['/sitemap.xml', '<loc>https://fractal.burncycl.net/</loc>'],
    ['/site.webmanifest', '"name": "Fractal Background Generator"'],
    ['/favicon.svg', '<svg'],
  ] as const) {
    const res = await request.get(file);
    expect(res.status(), file).toBe(200);
    expect(await res.text(), file).toContain(expected);
  }
  const image = await request.get('/og-image.jpg');
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toContain('image/jpeg');
  void page;
});
