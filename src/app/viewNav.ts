// Pure view navigation: how an input moves a `ViewConfig`. No DOM, no store.
//
// Convention (fractal.frag): plane = center + R(rotation) · screen / zoom, with
// `screen` in units of half the canvas height, y up.

import type { ViewConfig } from './preset.js';

/**
 * Moves the camera by `(dx, dy)` in screen units of half the canvas height, y up:
 * the picture slides the opposite way. Follows the view's rotation, so "right"
 * is always right on screen.
 */
export function panView(view: ViewConfig, dx: number, dy: number): ViewConfig {
  if (dx === 0 && dy === 0) return view;
  const cosR = Math.cos(view.rotation);
  const sinR = Math.sin(view.rotation);
  return {
    ...view,
    center: [
      view.center[0] + (dx * cosR - dy * sinR) / view.zoom,
      view.center[1] + (dx * sinR + dy * cosR) / view.zoom,
    ],
  };
}

/**
 * The view after the picture has been dragged by `(dxPx, dyPx)` CSS pixels
 * (y down) from `view`: the plane point under the pointer stays under it.
 */
export function dragView(view: ViewConfig, dxPx: number, dyPx: number, canvasH: number): ViewConfig {
  const H = Math.max(canvasH, 1);
  return panView(view, (-2 * dxPx) / H, (2 * dyPx) / H);
}
