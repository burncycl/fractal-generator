// Opening the app in a known state, and waiting for its picture to stop changing.
//
// A first visit opens on a freshly generated flame with a random seed. Under
// software GL a flame keeps the page busy for as long as it refines, so a spec
// that is about something else would pay for it in every test, and would start
// from a different image on every run. playwright.config.ts therefore starts every
// test as a returning visitor whose last design is the built-in default image
// (`returningVisitor()`): the app restores it through its real session-resume
// path. Tests about the first visit itself opt out with
// `test.use({ storageState: FIRST_VISIT })`.

import type { Page } from '@playwright/test';
import { DEFAULT_PRESET } from '../../src/app/preset.js';
import type { FractalPreset } from '../../src/app/preset.js';

/** Where the dev server under test listens (baseURL in playwright.config.ts). */
export const APP_ORIGIN = 'http://localhost:5173';

// The keys of the two localStorage adapters (src/app/adapters/).
export const PRESET_KEY   = 'fractal-generator:preset';
export const SETTINGS_KEY = 'fractal-generator:generator-settings';

type StorageState = {
  cookies: never[];
  origins: { origin: string; localStorage: { name: string; value: string }[] }[];
};

/** Browser storage of a visitor whose last session ended on `design`. */
export function returningVisitor(design: FractalPreset = DEFAULT_PRESET): StorageState {
  return {
    cookies: [],
    origins: [{ origin: APP_ORIGIN, localStorage: [{ name: PRESET_KEY, value: JSON.stringify(design) }] }],
  };
}

/**
 * Window size for specs that only call the render hook (`window.__renderToPng`).
 * The hook renders off screen at its own fixed size, and its output does not depend
 * on the window (checked byte for byte at 800×600, 320×240 and 160×120 for every
 * golden fixture, the default image, a generated flame and a generated fractal).
 * The live view does depend on it: under software GL an 800×600 canvas keeps about
 * thirteen cores busy redrawing an image nobody is looking at, and the off-screen
 * render has to share them. Use it as `test.use({ viewport: RENDER_ONLY_VIEWPORT })`.
 */
export const RENDER_ONLY_VIEWPORT = { width: 160, height: 120 };

/** Empty browser storage: the app generates a flame at startup. */
export const FIRST_VISIT: StorageState = { cookies: [], origins: [] };

/** Resolves once `App.init()` has finished (it exposes the render hook last). */
export async function appReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => typeof (window as { __renderToPng?: unknown }).__renderToPng === 'function',
    undefined,
    { timeout: 30_000 },
  );
}

// The picture is read from the canvas itself, inside the page, in an animation-frame
// callback. The app registers its own frame callback first, so by the time ours runs
// the drawing buffer holds the frame the app has just rendered, and `toDataURL`
// waits for the GPU to finish it. A Playwright screenshot shows whatever the
// compositor presented last instead; under software GL on a busy machine that can be
// several frames behind the app, and a fixed wait can expire before any frame at all.
async function grab(page: Page, settle: boolean): Promise<Buffer> {
  const url = await page.evaluate(untilStable => new Promise<string>((resolve, reject) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#fractal-canvas')!;
    let prev = '';
    let frames = 0;
    const tick = (): void => {
      const cur = canvas.toDataURL('image/png');
      if (!untilStable || cur === prev) { resolve(cur); return; }
      if (++frames > 400) { reject(new Error('the picture never settled')); return; }
      prev = cur;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), settle);
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

/** The picture (the canvas's own pixels, no controls over it) in the next frame the app renders. */
export const picture = (page: Page): Promise<Buffer> => grab(page, false);

/**
 * The picture once it has stopped changing: the first frame identical to the one
 * before it. An escape-time image is refined over 16 frames (progressive
 * anti-aliasing) and every one of them differs from the last, so this is the
 * finished image — the only one that can be compared with another finished image.
 * Call it after the change has been made (an edit or a Generate is applied before
 * the click returns; wait for Open Design to show its result first). Not for a
 * flame: a flame refines for minutes.
 */
export const settledPicture = (page: Page): Promise<Buffer> => grab(page, true);
