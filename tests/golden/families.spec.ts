// Generator families — end-to-end through the real app.
//
// Not image comparisons. Each Generate button has a family picker. With every
// family enabled a Generate is random across all of them; narrowing the picker
// focuses that button on the chosen families. The selection is a generator
// setting: it survives a reload, and it is never written into a design file.

import { test, expect, type Page, type Locator } from '@playwright/test';
import * as fs from 'node:fs';

const SETTINGS_KEY = 'fractal-generator:generator-settings';

async function appReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await appReady(page);
});

type Design = { name: string; renderer: string } & Record<string, unknown>;

/** The design currently on screen, read back through Save Design. */
async function currentDesign(page: Page): Promise<Design> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save Design' }).click(),
  ]);
  return JSON.parse(fs.readFileSync(await download.path(), 'utf8')) as Design;
}

const storedSettings = (page: Page): Promise<Record<string, unknown> | null> =>
  page.evaluate(key => {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  }, SETTINGS_KEY);

const picker = (page: Page, which: 'flame' | 'fractal'): Locator => page.locator(`#generate-${which} .fg-family-picker`);
const pickerButton = (page: Page, which: 'flame' | 'fractal'): Locator => picker(page, which).locator('> button');

/** Open a picker and leave only the families with these labels enabled. */
async function focusOn(page: Page, which: 'flame' | 'fractal', labels: string[]): Promise<void> {
  await pickerButton(page, which).click();
  const rows = picker(page, which).locator('label');
  // Tick the wanted ones first, so the "last one stays on" rule never interferes.
  for (const label of labels) {
    await rows.filter({ has: page.getByText(label, { exact: true }) }).locator('input').check();
  }
  const count = await rows.count();
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    const name = (await row.locator('span > span').first().textContent()) ?? '';
    if (!labels.includes(name)) await row.locator('input').uncheck();
  }
  await page.keyboard.press('Escape');
  await expect(picker(page, which).getByRole('group')).toBeHidden();
}

for (const which of ['flame', 'fractal'] as const) {
  const generate = which === 'flame' ? 'Generate Flame' : 'Generate Fractal';

  test(`${which} families: every family is on by default and listed with a description`, async ({ page }) => {
    await expect(pickerButton(page, which)).toHaveText('All families ▾');
    await pickerButton(page, which).click();
    const group = picker(page, which).getByRole('group');
    await expect(group).toBeVisible();

    const boxes = group.locator('input[type="checkbox"]');
    expect(await boxes.count()).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < await boxes.count(); i++) await expect(boxes.nth(i)).toBeChecked();
    // Every family has a name and a one-line description.
    const rows = group.locator('label');
    for (let i = 0; i < await rows.count(); i++) {
      const [name, hint] = await rows.nth(i).locator('span > span').allTextContents();
      expect(name!.trim().length).toBeGreaterThan(0);
      expect(hint!.trim().length).toBeGreaterThan(8);
    }

    // Nothing has been stored for a selection the user never narrowed.
    expect(await storedSettings(page)).toBeNull();

    // Clicking elsewhere closes it.
    await page.mouse.click(200, 200);
    await expect(group).toBeHidden();
  });

  test(`${which} families: narrowing to one family focuses ${generate} on it`, async ({ page }) => {
    test.setTimeout(180_000);
    await pickerButton(page, which).click();
    const names = await picker(page, which).locator('label span > span:first-child').allTextContents();
    const target = names[names.length - 1]!;   // not the first: proves it is not just a default
    await page.keyboard.press('Escape');

    await focusOn(page, which, [target]);
    await expect(pickerButton(page, which)).toHaveText(`${target} ▾`);

    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: generate, exact: true }).click();
      const design = await currentDesign(page);
      expect(design.name).toMatch(new RegExp(`^${target} #\\d+$`));
      // The selection is a generator setting, not part of the image.
      expect(JSON.stringify(design)).not.toContain('Families');
    }
  });

  test(`${which} families: a caption at the bottom names the family the image landed on`, async ({ page }) => {
    test.setTimeout(180_000);
    const caption = page.locator('#image-family');
    const kind = which === 'flame' ? 'Flame' : 'Fractal';
    // Nothing to say about the default image.
    await expect(caption).toBeHidden();

    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: generate, exact: true }).click();
      const family = (await currentDesign(page)).name.replace(/ #\d+$/, '');
      await expect(caption).toBeVisible();
      await expect(caption).toHaveText(`${kind} · ${family}`);
    }

    // Small, at the bottom-left, and clear of the buttons.
    const box = (await caption.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.height).toBeLessThan(28);
    expect(viewport.height - (box.y + box.height)).toBeLessThan(16);
    expect(box.x).toBeLessThan(16);
    const bar = (await page.locator('#action-bar').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x);

    // It is read from the design, so it is still right after a reload.
    const shown = await caption.textContent();
    await page.reload();
    await appReady(page);
    await expect(caption).toHaveText(shown!);
  });

  test(`${which} families: with every family on, ${generate} ranges across families`, async ({ page }) => {
    test.setTimeout(240_000);
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      await page.getByRole('button', { name: generate, exact: true }).click();
      seen.add((await currentDesign(page)).name.replace(/ #\d+$/, ''));
    }
    expect(seen.size, `families seen: ${[...seen].join(', ')}`).toBeGreaterThanOrEqual(2);
  });

  test(`${which} families: the selection survives a reload, and "All" clears it`, async ({ page }) => {
    await pickerButton(page, which).click();
    const names = await picker(page, which).locator('label span > span:first-child').allTextContents();
    await page.keyboard.press('Escape');
    const chosen = [names[0]!, names[names.length - 1]!];

    await focusOn(page, which, chosen);
    await expect(pickerButton(page, which)).toHaveText('2 families ▾');
    const stored = await storedSettings(page);
    expect((stored![`${which}Families`] as string[]).length).toBe(2);

    await page.reload();
    await appReady(page);
    await expect(pickerButton(page, which)).toHaveText('2 families ▾');
    await pickerButton(page, which).click();
    const rows = picker(page, which).locator('label');
    for (let i = 0; i < await rows.count(); i++) {
      const name = (await rows.nth(i).locator('span > span').first().textContent()) ?? '';
      if (chosen.includes(name)) await expect(rows.nth(i).locator('input')).toBeChecked();
      else await expect(rows.nth(i).locator('input')).not.toBeChecked();
    }

    // "All" puts every family back and stores "every family" (null), so families
    // added in a later version are included automatically.
    await picker(page, which).getByRole('button', { name: 'All', exact: true }).click();
    await expect(pickerButton(page, which)).toHaveText('All families ▾');
    expect((await storedSettings(page))![`${which}Families`]).toBeNull();
    await page.reload();
    await appReady(page);
    await expect(pickerButton(page, which)).toHaveText('All families ▾');
  });

  test(`${which} families: every family can be switched off, and ${generate} greys out until one is chosen`, async ({ page }) => {
    // Switch to a fast-settling escape-time fractal so we can verify the canvas stays identical.
    await page.getByRole('button', { name: 'Generate Fractal', exact: true }).click();
    const button = page.getByRole('button', { name: generate, exact: true });
    await expect(button).toBeEnabled();
    const clip = { x: 0, y: 0, width: 420, height: 480 };
    // Let progressive escape-time AA settle before snapshotting the untouched canvas.
    let before = await page.screenshot({ clip });
    for (let i = 0; i < 40; i++) {
      await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const next = await page.screenshot({ clip });
      if (next.equals(before)) break;
      before = next;
    }

    // "None" clears the whole list in one click.
    await pickerButton(page, which).click();
    const group = picker(page, which).getByRole('group');
    await group.getByRole('button', { name: 'None', exact: true }).click();
    const boxes = group.locator('input[type="checkbox"]');
    for (let i = 0; i < await boxes.count(); i++) await expect(boxes.nth(i)).not.toBeChecked();
    await expect(pickerButton(page, which)).toHaveText('No families ▾');
    await expect(group).toContainText('Choose at least one family');

    // Nothing to draw from: the Generate button is greyed out and says why.
    await expect(button).toBeDisabled();
    expect(Number(await button.evaluate(b => getComputedStyle(b).opacity))).toBeLessThan(0.6);
    await expect(button).toHaveAttribute('title', /at least one/i);
    await button.click({ force: true });
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    expect((await page.screenshot({ clip: { x: 0, y: 0, width: 420, height: 480 } })).equals(before)).toBe(true);

    // The last family can also be unticked by hand (no more "one must stay on").
    await pickerButton(page, which).click();
    await boxes.first().check();
    await expect(button).toBeEnabled();
    await boxes.first().uncheck();
    await expect(boxes.first()).not.toBeChecked();
    await expect(button).toBeDisabled();

    // Choosing a family brings the button back, focused on that family.
    const name = (await group.locator('label span > span:first-child').nth(1).textContent())!;
    await boxes.nth(1).check();
    await page.keyboard.press('Escape');
    await expect(button).toBeEnabled();
    expect(Number(await button.evaluate(b => getComputedStyle(b).opacity))).toBe(1);
    await expect(pickerButton(page, which)).toHaveText(`${name} ▾`);
    await button.click();
    expect((await currentDesign(page)).name).toMatch(new RegExp(`^${name} #\\d+$`));
  });

  test(`${which} families: an empty selection is not remembered — a reload never opens on a dead button`, async ({ page }) => {
    await pickerButton(page, which).click();
    const names = await picker(page, which).locator('label span > span:first-child').allTextContents();
    await page.keyboard.press('Escape');
    await focusOn(page, which, [names[0]!]);

    await pickerButton(page, which).click();
    await picker(page, which).getByRole('button', { name: 'None', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: generate, exact: true })).toBeDisabled();

    await page.reload();
    await appReady(page);
    // Back to the last usable selection, with a working button.
    await expect(pickerButton(page, which)).toHaveText(`${names[0]!} ▾`);
    await expect(page.getByRole('button', { name: generate, exact: true })).toBeEnabled();
  });
}

test('families: unreadable stored settings fall back to every family', async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, '{not json'), SETTINGS_KEY);
  await page.reload();
  await appReady(page);
  await expect(pickerButton(page, 'flame')).toHaveText('All families ▾');
  await expect(pickerButton(page, 'fractal')).toHaveText('All families ▾');
});

test('families: a stored family that no longer exists is ignored', async ({ page }) => {
  await page.addInitScript(
    key => localStorage.setItem(key, JSON.stringify({ flameFamilies: ['retired-style'], fractalFamilies: ['gone'] })),
    SETTINGS_KEY,
  );
  await page.reload();
  await appReady(page);
  await expect(pickerButton(page, 'flame')).toHaveText('All families ▾');
  await expect(pickerButton(page, 'fractal')).toHaveText('All families ▾');
});
