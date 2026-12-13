// Viewport detection and mobile/desktop export resolution presets.
// Pure module (AD-9): takes dimensions / DPR as arguments so it is trivially testable.

export const EXPORT_LONG_MAX  = 3840;
export const EXPORT_SHORT_MAX = 2160;

export type ResolutionPreset = readonly [label: string, value: string];

export const DESKTOP_RESOLUTION_PRESETS: readonly ResolutionPreset[] = [
  ['1920×1080', '1920x1080'],
  ['2560×1440', '2560x1440'],
  ['3840×2160', '3840x2160'],
];

export const MOBILE_RESOLUTION_PRESETS: readonly ResolutionPreset[] = [
  ['Phone (1080×2400)',      '1080x2400'],
  ['Phone HD (1080×1920)',   '1080x1920'],
  ['iPhone (1170×2532)',     '1170x2532'],
  ['Phone QHD+ (1440×3200)', '1440x3200'],
];

/**
 * True on phone / compact touch viewports.
 * Matches the 640px CSS breakpoint, or any coarse-pointer (touch) screen whose
 * shorter edge is <= 900 CSS px (covers phones in landscape and small tablets).
 */
export function isMobileViewport(
  viewportW: number,
  viewportH: number,
  coarsePointer = false,
): boolean {
  if (viewportW <= 640) return true;
  if (coarsePointer && Math.min(viewportW, viewportH) <= 900) return true;
  return false;
}

/**
 * Computes the device's native physical resolution clamped to the orientation-agnostic
 * 4K export cap (long side <= 3840, short side <= 2160).
 */
export function detectDeviceExportSize(
  screenW: number,
  screenH: number,
  dpr: number,
): { width: number; height: number } {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, 4) : 1;
  let w = Math.max(320, Math.round(screenW * safeDpr));
  let h = Math.max(320, Math.round(screenH * safeDpr));

  const longMax  = w >= h ? EXPORT_LONG_MAX  : EXPORT_SHORT_MAX;
  const shortMax = w >= h ? EXPORT_SHORT_MAX : EXPORT_LONG_MAX;
  if (w > longMax || h > shortMax) {
    const scale = Math.min(longMax / w, shortMax / h);
    w = Math.max(320, Math.round(w * scale));
    h = Math.max(320, Math.round(h * scale));
  }
  return { width: w, height: h };
}

/**
 * Resolution dropdown entries tailored to the current device:
 * - Mobile: "This device (W×H)" first, then portrait phone sizes, then desktop sizes, then Custom.
 * - Desktop: desktop sizes first, then portrait phone sizes, then Custom.
 */
export function resolutionPresetsFor(
  mobile: boolean,
  deviceSize?: { width: number; height: number },
): [string, string][] {
  const out: [string, string][] = [];
  const seen = new Set<string>();
  const add = (label: string, value: string): void => {
    if (seen.has(value)) return;
    seen.add(value);
    out.push([label, value]);
  };

  if (mobile && deviceSize) {
    const key = `${deviceSize.width}x${deviceSize.height}`;
    add(`This device (${deviceSize.width}×${deviceSize.height})`, key);
  }
  if (mobile) {
    for (const [l, v] of MOBILE_RESOLUTION_PRESETS) add(l, v);
    for (const [l, v] of DESKTOP_RESOLUTION_PRESETS) add(l, v);
  } else {
    for (const [l, v] of DESKTOP_RESOLUTION_PRESETS) add(l, v);
    for (const [l, v] of MOBILE_RESOLUTION_PRESETS) add(l, v);
  }
  out.push(['Custom…', 'custom']);
  return out;
}
