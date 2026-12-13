import { describe, it, expect } from 'vitest';
import { clampZoom, zoomAroundAnchor, MIN_ZOOM, MAX_ZOOM } from '../src/app/zoomMath.js';

describe('clampZoom', () => {
  it('clamps to [MIN_ZOOM, MAX_ZOOM]', () => {
    expect(clampZoom(1e-6)).toBe(MIN_ZOOM);
    expect(clampZoom(1e9)).toBe(MAX_ZOOM);
    expect(clampZoom(25)).toBe(25);
  });
});

describe('zoomAroundAnchor', () => {
  it('keeps center fixed when zooming at the canvas center', () => {
    const res = zoomAroundAnchor({
      center: [-0.5, 0.25],
      zoom: 2,
      rotation: 0.7,
      targetZoom: 4,
      canvasW: 1000,
      canvasH: 500,
      anchorX: 500,
      anchorY: 250,
    });
    expect(res.zoom).toBe(4);
    expect(res.center[0]).toBeCloseTo(-0.5, 10);
    expect(res.center[1]).toBeCloseTo(0.25, 10);
  });

  it('keeps the world point under an off-center cursor fixed while zooming (including rotation)', () => {
    const center: [number, number] = [-0.75, 0.1];
    const zoom = 3;
    const rotation = 0.6;
    const canvasW = 800;
    const canvasH = 600;
    const anchorX = 620;
    const anchorY = 180;

    const screenToPlane = (c: readonly [number, number], z: number, x: number, y: number): [number, number] => {
      const sx = (2 * (x - canvasW / 2)) / canvasH;
      const sy = -(2 * (y - canvasH / 2)) / canvasH;
      const rx = sx * Math.cos(rotation) - sy * Math.sin(rotation);
      const ry = sx * Math.sin(rotation) + sy * Math.cos(rotation);
      return [c[0] + rx / z, c[1] + ry / z];
    };

    const before = screenToPlane(center, zoom, anchorX, anchorY);
    const next = zoomAroundAnchor({
      center, zoom, rotation, targetZoom: 9,
      canvasW, canvasH, anchorX, anchorY,
    });
    const after = screenToPlane(next.center, next.zoom, anchorX, anchorY);

    expect(after[0]).toBeCloseTo(before[0], 10);
    expect(after[1]).toBeCloseTo(before[1], 10);
  });

  it('supports simultaneous pinch-zoom and two-finger pan', () => {
    const next = zoomAroundAnchor({
      center: [0, 0],
      zoom: 1,
      rotation: 0,
      targetZoom: 2,
      canvasW: 400,
      canvasH: 400,
      anchorX: 200,
      anchorY: 200,
      currentX: 240,
      currentY: 200,
    });
    expect(next.zoom).toBe(2);
    // Moving midpoint right shifts center left so content follows fingers.
    expect(next.center[0]).toBeLessThan(0);
    expect(next.center[1]).toBeCloseTo(0, 10);
  });
});
