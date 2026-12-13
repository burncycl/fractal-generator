// Rotating and zooming the picture — end-to-end through the real app.
//
// Not image comparisons against references: these live beside the golden specs
// because they need the same Playwright harness. They pin the three ways of turning
// and zooming that do not go through the Controls panel — the keyboard, the view
// dial in the lower-left corner, and a two-finger touch gesture — and that a drag
// follows the pointer on a picture that has been turned.
//
// The view is read the way a visitor's next session would get it: the app saves the
// open design when the page is hidden, so `pagehide` + localStorage is the design
// as the app itself holds it.

import { test, expect, type Page, type Locator } from '@playwright/test';
import { PRESET_KEY, appReady, settledPicture } from './app.js';
import { DEFAULT_PRESET, type ViewConfig } from '../../src/app/preset.js';
import { PAN_STEP, PINCH_ROTATE_THRESHOLD, ROTATE_STEP, ZOOM_STEP } from '../../src/app/viewNav.js';

const START = DEFAULT_PRESET.view;   // upright, zoom 1, centre (−0.5, 0)
const TAU = Math.PI * 2;

// Every test starts on the built-in default image (an escape-time fractal), restored
// as a returning visitor's last design — see app.ts.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await appReady(page);
});

async function view(page: Page): Promise<ViewConfig> {
  const json = await page.evaluate(key => {
    window.dispatchEvent(new Event('pagehide'));
    return localStorage.getItem(key);
  }, PRESET_KEY);
  return (JSON.parse(json!) as { view: ViewConfig }).view;
}

const dial = (page: Page): Locator => page.getByRole('slider', { name: 'Rotation' });

async function centreOf(target: Locator): Promise<{ x: number; y: number; r: number }> {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, r: box.width / 2 };
}

test('keyboard: + and − zoom, A and D rotate, W and S zoom, the arrow keys pan', async ({ page }) => {
  expect(await view(page)).toEqual(START);

  await page.keyboard.press('+');
  await page.keyboard.press('=');
  let v = await view(page);
  expect(v.zoom).toBeCloseTo(START.zoom * ZOOM_STEP ** 2, 10);
  expect(v.center).toEqual(START.center);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  expect((await view(page)).zoom).toBeCloseTo(START.zoom, 10);
  await page.keyboard.press('w');
  expect((await view(page)).zoom).toBeCloseTo(START.zoom * ZOOM_STEP, 10);
  await page.keyboard.press('s');
  expect((await view(page)).zoom).toBeCloseTo(START.zoom, 10);

  await page.keyboard.press('d');
  await page.keyboard.press(']');
  v = await view(page);
  expect(v.rotation).toBeCloseTo(2 * ROTATE_STEP, 10);
  expect(v.center).toEqual(START.center);
  // The dial shows it.
  await expect(dial(page)).toHaveAttribute('aria-valuenow', '10');
  await page.keyboard.press('a');
  await page.keyboard.press('[');
  await page.keyboard.press('a');
  expect((await view(page)).rotation).toBeCloseTo(TAU - ROTATE_STEP, 10);   // kept inside the slider's 0–2π
  await page.keyboard.press('d');
  expect((await view(page)).rotation).toBeCloseTo(0, 10);

  // Arrow keys move the camera a tenth of the canvas height (0.2 plane units at zoom 1).
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  v = await view(page);
  expect(v.center[0]).toBeCloseTo(START.center[0] + 2 * PAN_STEP, 10);
  expect(v.center[1]).toBeCloseTo(START.center[1] + 2 * PAN_STEP, 10);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  v = await view(page);
  expect(v.center[0]).toBeCloseTo(START.center[0], 10);
  expect(v.center[1]).toBeCloseTo(START.center[1], 10);
});

test('keyboard: keys that belong to a text box, a slider or an open dialog do not move the picture', async ({ page }) => {
  // Typing into a number box of the Controls panel.
  const hue = page.locator('#controls-panel .tp-lblv', { hasText: 'Hue shift' }).first().locator('input');
  await hue.click();
  for (const key of ['-', '+', 'w', 's', 'a', 'd', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(key);
  await page.keyboard.press('Escape');
  expect(await view(page)).toEqual(START);

  // The size dropdown of the action bar: arrow keys choose an option.
  await page.locator('#action-bar select').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('d');
  expect(await view(page)).toEqual(START);

  // While About is open.
  await page.locator('#about-button').click();
  await expect(page.locator('#about-dialog')).toBeVisible();
  for (const key of ['+', 'w', 'd', 'ArrowRight']) await page.keyboard.press(key);
  expect(await view(page)).toEqual(START);
  await page.keyboard.press('Escape');
  await expect(page.locator('#about-dialog')).toBeHidden();

  // Back on the page (focus returned to the About button) the keys work again.
  await page.keyboard.press('+');
  expect((await view(page)).zoom).toBeCloseTo(START.zoom * ZOOM_STEP, 10);
});

test('view dial: dragging round it turns the picture with it; double-click sets it upright', async ({ page }) => {
  const before = await settledPicture(page);
  await expect(dial(page)).toBeVisible();
  await expect(dial(page)).toHaveAttribute('aria-valuenow', '0');

  // A quarter turn clockwise: from the top of the dial round to its right side.
  const c = await centreOf(dial(page));
  const r = c.r - 8;
  await page.mouse.move(c.x, c.y - r);
  await page.mouse.down();
  for (let i = 1; i <= 9; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 18;
    await page.mouse.move(c.x + r * Math.cos(a), c.y + r * Math.sin(a));
  }
  await page.mouse.up();

  let v = await view(page);
  expect(v.rotation).toBeCloseTo(Math.PI / 2, 6);
  expect(v.zoom).toBe(START.zoom);
  expect(v.center).toEqual(START.center);
  await expect(dial(page)).toHaveAttribute('aria-valuenow', '90');
  await expect(dial(page)).toHaveAttribute('aria-valuetext', '90°');
  // The Controls panel's Rotation slider follows (π/2 ≈ 1.57).
  await expect(page.locator('#controls-panel .tp-lblv', { hasText: 'Rotation' }).first().locator('input')).toHaveValue('1.57');
  const turned = await settledPicture(page);
  expect(turned.equals(before)).toBe(false);

  // Back the other way past the start: counter-clockwise works, and it does not stick at 0.
  await page.mouse.move(c.x + r, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    const a = -(i * Math.PI) / 18;
    await page.mouse.move(c.x + r * Math.cos(a), c.y + r * Math.sin(a));
  }
  await page.mouse.up();
  v = await view(page);
  expect(v.rotation).toBeCloseTo(TAU - Math.PI / 6, 6);
  await expect(dial(page)).toHaveAttribute('aria-valuenow', '330');

  // Double-click: upright again, and the picture is exactly the one we started with.
  // (Polled: for a moment after any view step the app shows its reduced preview,
  // which is also a picture that has stopped changing.)
  await dial(page).dblclick({ position: { x: 8, y: c.r } });
  expect((await view(page)).rotation).toBe(0);
  await expect.poll(async () => (await settledPicture(page)).equals(before), { timeout: 60_000 }).toBe(true);
});

test('view dial: focused, its arrow keys turn it instead of panning, and Home sets it upright', async ({ page }) => {
  await dial(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  let v = await view(page);
  expect(v.rotation).toBeCloseTo(2 * ROTATE_STEP, 10);
  expect(v.center).toEqual(START.center);
  await page.keyboard.press('ArrowLeft');
  expect((await view(page)).rotation).toBeCloseTo(ROTATE_STEP, 10);
  // The other view keys still work from here.
  await page.keyboard.press('+');
  await page.keyboard.press('d');
  v = await view(page);
  expect(v.zoom).toBeCloseTo(START.zoom * ZOOM_STEP, 10);
  expect(v.rotation).toBeCloseTo(2 * ROTATE_STEP, 10);
  await page.keyboard.press('Home');
  expect((await view(page)).rotation).toBe(0);
});

test('view dial: the zoom buttons step once per press and glide while held', async ({ page }) => {
  const zoomIn = page.getByRole('button', { name: 'Zoom in' });
  const zoomOut = page.getByRole('button', { name: 'Zoom out' });

  // Activated from the keyboard: exactly one step each.
  await zoomIn.focus();
  await page.keyboard.press('Enter');
  expect((await view(page)).zoom).toBeCloseTo(START.zoom * ZOOM_STEP, 10);
  await zoomOut.focus();
  await page.keyboard.press('Enter');
  expect((await view(page)).zoom).toBeCloseTo(START.zoom, 10);

  // A click zooms about the centre of the canvas: only the zoom changes.
  await zoomIn.click();
  const clicked = await view(page);
  expect(clicked.zoom).toBeGreaterThan(START.zoom);
  expect(clicked.center).toEqual(START.center);
  expect(clicked.rotation).toBe(START.rotation);

  // Held, it keeps going; released, it stops.
  const c = await centreOf(zoomIn);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await expect.poll(async () => (await view(page)).zoom, { timeout: 30_000 })
    .toBeGreaterThan(clicked.zoom * ZOOM_STEP * 1.2);
  await page.mouse.up();
  const released = (await view(page)).zoom;
  await page.waitForTimeout(400);
  expect((await view(page)).zoom).toBe(released);

  await zoomOut.click();
  expect((await view(page)).zoom).toBeLessThan(released);
});

test('dragging a turned picture moves it with the pointer', async ({ page }) => {
  // Turn it a quarter (18 × 5°), then drag 120 px to the right. The picture must
  // follow the pointer: in the plane that is now a move along y, not along x.
  for (let i = 0; i < 18; i++) await page.keyboard.press('d');
  const turned = await view(page);
  expect(turned.rotation).toBeCloseTo(Math.PI / 2, 10);

  const canvas = (await page.locator('#fractal-canvas').boundingBox())!;
  const y = canvas.y + canvas.height / 2;
  await page.mouse.move(canvas.x + 300, y);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 420, y, { steps: 4 });
  await page.mouse.up();

  const v = await view(page);
  const moved = (2 * 120) / canvas.height / turned.zoom;
  expect(v.center[0]).toBeCloseTo(turned.center[0], 6);
  expect(v.center[1]).toBeCloseTo(turned.center[1] - moved, 6);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  // Fingers are pointer events dispatched on the canvas. (Chromium's touch emulation
  // delivers only the first of several simultaneous touch points when headless, so a
  // real two-finger gesture cannot be injected from outside the page.)
  type Finger = { x: number; y: number };
  type Kind = 'pointerdown' | 'pointermove' | 'pointerup';
  const finger = (page: Page, kind: Kind, id: 1 | 2, at: Finger): Promise<void> =>
    page.evaluate(([type, pointerId, x, y]) => {
      document.querySelector('#fractal-canvas')!.dispatchEvent(new PointerEvent(type, {
        pointerId, pointerType: 'touch', isPrimary: pointerId === 1, clientX: x, clientY: y,
        button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true,
      }));
    }, [kind, id, at.x, at.y] as const);
  const both = async (page: Page, kind: Kind, fingers: Finger[]): Promise<void> => {
    await finger(page, kind, 1, fingers[0]!);
    await finger(page, kind, 2, fingers[1]!);
  };

  /** Two fingers `dist` apart around the canvas centre, turned by `angle` (clockwise, radians). */
  const pair = (mid: Finger, dist: number, angle: number): Finger[] => {
    const dx = (Math.cos(angle) * dist) / 2, dy = (Math.sin(angle) * dist) / 2;
    return [{ x: mid.x - dx, y: mid.y - dy }, { x: mid.x + dx, y: mid.y + dy }];
  };

  test('two fingers: spreading zooms, a small twist is ignored, a real twist turns the picture', async ({ page }) => {
    const canvas = (await page.locator('#fractal-canvas').boundingBox())!;
    const mid = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };

    // Spread from 160 px to 320 px apart, with the few degrees of twist a real pinch has.
    await both(page, 'pointerdown', pair(mid, 160, 0));
    let last = pair(mid, 160, 0);
    for (const [dist, deg] of [[200, 1], [240, 3], [280, 4], [320, 5]] as const) {
      last = pair(mid, dist, (deg * Math.PI) / 180);
      await both(page, 'pointermove', last);
    }
    await both(page, 'pointerup', last);
    let v = await view(page);
    expect(v.zoom).toBeCloseTo(START.zoom * 2, 6);
    expect(v.rotation).toBe(0);
    expect(v.center[0]).toBeCloseTo(START.center[0], 6);
    expect(v.center[1]).toBeCloseTo(START.center[1], 6);

    // Twist a quarter turn clockwise about the centre, fingers the same distance apart.
    await both(page, 'pointerdown', pair(mid, 240, 0));
    for (let deg = 10; deg <= 90; deg += 10) {
      last = pair(mid, 240, (deg * Math.PI) / 180);
      await both(page, 'pointermove', last);
    }
    await both(page, 'pointerup', last);
    v = await view(page);
    expect(v.rotation).toBeCloseTo(Math.PI / 2 - PINCH_ROTATE_THRESHOLD, 4);
    expect(v.zoom).toBeCloseTo(START.zoom * 2, 4);
    expect(v.center[0]).toBeCloseTo(START.center[0], 4);
    expect(v.center[1]).toBeCloseTo(START.center[1], 4);
    await expect(dial(page)).toHaveAttribute('aria-valuenow', String(Math.round(90 - (PINCH_ROTATE_THRESHOLD * 180) / Math.PI)));

    // Lifting one finger carries on as a one-finger drag: no jump, and the picture
    // (now turned) still follows the finger that is left.
    const start = pair(mid, 240, 0);
    await both(page, 'pointerdown', start);
    await finger(page, 'pointerup', 2, start[1]!);
    const lifted = await view(page);
    expect(lifted).toEqual(v);
    await finger(page, 'pointermove', 1, { x: start[0]!.x + 90, y: start[0]!.y });
    await finger(page, 'pointerup', 1, { x: start[0]!.x + 90, y: start[0]!.y });
    const dragged = await view(page);
    const moved = (2 * 90) / canvas.height / v.zoom;
    expect(dragged.center[0]).toBeCloseTo(v.center[0] - moved * Math.cos(v.rotation), 6);
    expect(dragged.center[1]).toBeCloseTo(v.center[1] - moved * Math.sin(v.rotation), 6);
    expect(dragged.rotation).toBe(v.rotation);
  });

  for (const [name, viewport] of [
    ['a phone held upright', { width: 390, height: 844 }],
    ['a small phone', { width: 320, height: 640 }],
    ['a phone on its side', { width: 844, height: 390 }],
    ['a desktop window', { width: 1280, height: 800 }],
  ] as const) {
    test.describe(name, () => {
      test.use({ viewport });

      test('the view dial is small, in the lower-left corner, clear of the other controls, and works by touch', async ({ page }) => {
        const root = page.locator('#view-controls');
        await expect(root).toBeVisible();
        const box = (await root.boundingBox())!;

        // Small (it covers the picture all the time) and in the far lower-left corner.
        expect(box.width).toBeLessThanOrEqual(60);
        expect(box.height).toBeLessThanOrEqual(150);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x).toBeLessThanOrEqual(16);
        expect(box.y).toBeGreaterThan(38);   // below the About and Gallery buttons
        expect(viewport.height - (box.y + box.height)).toBeLessThanOrEqual(90);
        expect(viewport.height - (box.y + box.height)).toBeGreaterThanOrEqual(0);

        // No other control that is always on screen overlaps it: the buttons, the
        // panel, the caption and progress pill below it, and everything in the action
        // bar (whose own box spans a phone's screen, with its contents right-aligned).
        const others = await page.evaluate(() => {
          const sel = '#about-button, #gallery-button, #controls-panel, #image-family, #render-progress, '
                    + '#action-bar button, #action-bar select, #action-bar input';
          return [...document.querySelectorAll<HTMLElement>(sel)]
            .map(e => ({ name: e.id || e.textContent?.trim().slice(0, 24) || e.tagName, r: e.getBoundingClientRect() }))
            .filter(o => o.r.width > 0 && o.r.height > 0)
            .map(o => ({ name: o.name, x: o.r.left, y: o.r.top, w: o.r.width, h: o.r.height }));
        });
        expect(others.length).toBeGreaterThan(8);
        for (const o of others) {
          const apart = o.x >= box.x + box.width || o.x + o.w <= box.x
                     || o.y >= box.y + box.height || o.y + o.h <= box.y;
          expect(apart, `"${o.name}" overlaps the view dial`).toBe(true);
        }

        // …and nothing invisible lies on top of it: a touch on each part reaches it.
        const reached = await page.evaluate(() =>
          ['.fg-view_dial', '[data-action="zoomIn"]', '[data-action="zoomOut"]'].map(sel => {
            const r = document.querySelector(`#view-controls ${sel}`)!.getBoundingClientRect();
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return top?.closest('#view-controls') !== null && top !== null;
          }));
        expect(reached).toEqual([true, true, true]);

        // Touch targets: each zoom button is at least 36 px tall on a touch screen.
        const zoomIn = page.getByRole('button', { name: 'Zoom in' });
        expect((await zoomIn.boundingBox())!.height).toBeGreaterThanOrEqual(36);

        await zoomIn.tap();
        const v = await view(page);
        expect(v.zoom).toBeGreaterThan(START.zoom);
        expect(v.center).toEqual(START.center);
      });
    });
  }
});
