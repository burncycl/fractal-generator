// Download Image feedback — end-to-end through the real app.
//
// Not an image comparison. Rendering a full-size image blocks the page for a few
// seconds; these tests pin that the user is told so *before* the wait begins, and
// told again when the download has started.

import { test, expect, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
});

type StatusEntry = { text: string; busy: boolean; visible: boolean; button: string };

/**
 * Record every state the action bar's status line goes through. The page cannot
 * answer Playwright while it renders, so the history is collected in-page.
 */
async function recordStatus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const status = document.querySelector('#action-bar [role="status"]') as HTMLElement;
    const log: StatusEntry[] = [];
    (window as unknown as { __statusLog: StatusEntry[] }).__statusLog = log;
    const snap = (): void => {
      const button = [...document.querySelectorAll('#export-row button')].pop() as HTMLElement;
      log.push({
        text:    status.textContent ?? '',
        busy:    status.getAttribute('aria-busy') === 'true',
        visible: status.style.display !== 'none',
        button:  button.textContent ?? '',
      });
    };
    new MutationObserver(snap).observe(status, {
      childList: true, characterData: true, subtree: true, attributes: true,
    });
  });
}

const statusLog = (page: Page): Promise<StatusEntry[]> =>
  page.evaluate(() => (window as unknown as { __statusLog: StatusEntry[] }).__statusLog);

test('image download: says it can take a few moments before rendering, then confirms the download', async ({ page }) => {
  test.setTimeout(180_000);
  const status = page.locator('#action-bar [role="status"]');
  await expect(status).toBeHidden();
  await recordStatus(page);

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 150_000 }),
    page.getByRole('button', { name: 'Download Image' }).click(),
  ]);

  const log = await statusLog(page);
  const waiting = log.findIndex(e => e.visible && e.busy && /few moments/i.test(e.text));
  expect(waiting, `no "few moments" notice in ${JSON.stringify(log)}`).toBeGreaterThanOrEqual(0);
  // It names what is being made, so a long wait at 4K is not a surprise.
  expect(log[waiting]!.text).toContain('1920×1080');
  expect(log[waiting]!.text).toContain('PNG');

  // Afterwards: not busy, and the file that was saved is named.
  await expect(status).toHaveAttribute('aria-busy', 'false');
  await expect(status).toContainText(download.suggestedFilename());
  await expect(status).toBeVisible();
  const done = log.findIndex(e => !e.busy && e.text.includes(download.suggestedFilename()));
  expect(done).toBeGreaterThan(waiting);

  // The button is usable again.
  await expect(page.getByRole('button', { name: 'Download Image', exact: true })).toBeEnabled();
});

test('image download: the notice is on screen before the page starts rendering', async ({ page }) => {
  test.setTimeout(180_000);
  // Count animation frames. The render must not begin until two frames have
  // started since the notice was written: the first callback runs before that
  // frame is painted, the second means it has been — the notice is on screen.
  // (Timestamps cannot be used: under software GL every ordinary frame is itself
  // a long task.) The counter is started before the click, so in each frame it
  // runs ahead of the callback the app registers when the button is pressed.
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number; __atNotice?: number; __atRender?: number };
    w.__frames = 0;
    const tick = (): void => { w.__frames++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);

    const status = document.querySelector('#action-bar [role="status"]') as HTMLElement;
    new MutationObserver(() => {
      if (w.__atNotice === undefined && status.getAttribute('aria-busy') === 'true') w.__atNotice = w.__frames;
    }).observe(status, { attributes: true, childList: true, subtree: true });

    // The full-size render ends in a readPixels call; the live view never makes one.
    const proto = WebGL2RenderingContext.prototype;
    const readPixels = proto.readPixels;
    proto.readPixels = function (this: WebGL2RenderingContext, ...args: unknown[]): void {
      if (w.__atNotice !== undefined && w.__atRender === undefined) w.__atRender = w.__frames;
      return (readPixels as (...a: unknown[]) => void).apply(this, args);
    } as typeof proto.readPixels;
  });

  await Promise.all([
    page.waitForEvent('download', { timeout: 150_000 }),
    page.getByRole('button', { name: 'Download Image' }).click(),
  ]);

  const f = await page.evaluate(() => {
    const w = window as unknown as { __atNotice?: number; __atRender?: number };
    return { atNotice: w.__atNotice, atRender: w.__atRender };
  });
  expect(f.atNotice, 'the notice was never shown').toBeDefined();
  expect(f.atRender, 'the render was never observed').toBeDefined();
  expect(f.atRender! - f.atNotice!).toBeGreaterThanOrEqual(2);
});
