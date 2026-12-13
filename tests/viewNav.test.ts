import { describe, it, expect } from 'vitest';
import type { ViewConfig } from '../src/app/preset.js';
import { dragView } from '../src/app/viewNav.js';

const W = 800;
const H = 600;

// The shader's mapping (fractal.frag): plane = center + R(rotation) · screen / zoom,
// screen in units of half the canvas height, y up.
function screenToPlane(v: ViewConfig, x: number, y: number): [number, number] {
  const sx = (2 * (x - W / 2)) / H;
  const sy = -(2 * (y - H / 2)) / H;
  const c = Math.cos(v.rotation), s = Math.sin(v.rotation);
  return [v.center[0] + (sx * c - sy * s) / v.zoom, v.center[1] + (sx * s + sy * c) / v.zoom];
}

/** Where a plane point is drawn, in canvas pixels — the inverse of screenToPlane. */
function planeToScreen(v: ViewConfig, p: readonly [number, number]): [number, number] {
  const dx = (p[0] - v.center[0]) * v.zoom, dy = (p[1] - v.center[1]) * v.zoom;
  const c = Math.cos(v.rotation), s = Math.sin(v.rotation);
  const sx = dx * c + dy * s, sy = -dx * s + dy * c;
  return [W / 2 + (sx * H) / 2, H / 2 - (sy * H) / 2];
}

const VIEW: ViewConfig = { zoom: 3, center: [-0.75, 0.1], rotation: 0.6 };

describe('dragView', () => {
  it('keeps the grabbed point under the pointer in a rotated view', () => {
    // The bug this pins: the drag ignored view.rotation, so on a turned picture
    // (most generated ones) the image slid off at an angle to the pointer.
    for (const rotation of [0, 0.6, Math.PI / 2, Math.PI, 5.7156]) {
      const v0: ViewConfig = { ...VIEW, rotation };
      const from: [number, number] = [310, 420];
      const to: [number, number] = [455, 370];
      const grabbed = screenToPlane(v0, from[0], from[1]);
      const v1 = dragView(v0, to[0] - from[0], to[1] - from[1], H);
      const [x, y] = planeToScreen(v1, grabbed);
      expect(x, `rotation ${rotation}`).toBeCloseTo(to[0], 8);
      expect(y, `rotation ${rotation}`).toBeCloseTo(to[1], 8);
      expect(v1.zoom).toBe(v0.zoom);
      expect(v1.rotation).toBe(v0.rotation);
    }
  });

  it('is the original mapping when the view is upright', () => {
    const v0: ViewConfig = { zoom: 2, center: [0.25, -0.5], rotation: 0 };
    const v1 = dragView(v0, 60, -30, H);
    expect(v1.center[0]).toBe(0.25 - (2 * 60) / (H * 2));
    expect(v1.center[1]).toBe(-0.5 + (2 * -30) / (H * 2));
  });
});
