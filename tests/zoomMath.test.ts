import { describe, it, expect } from 'vitest';
import {
  clampZoom, normalizeRotation, transformAroundAnchor, wrapAngle, zoomAroundAnchor, MIN_ZOOM, MAX_ZOOM,
} from '../src/app/zoomMath.js';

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

describe('normalizeRotation / wrapAngle', () => {
  const TAU = Math.PI * 2;

  it('brings any angle into [0, 2π)', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(1)).toBe(1);
    expect(normalizeRotation(-0.5)).toBeCloseTo(TAU - 0.5, 12);
    expect(normalizeRotation(TAU)).toBe(0);
    expect(normalizeRotation(TAU * 3 + 0.25)).toBeCloseTo(0.25, 10);
    // A hair below zero must not round up to 2π itself (outside the slider's range).
    expect(normalizeRotation(-1e-17)).toBe(0);
    expect(normalizeRotation(Number.NaN)).toBe(0);
    expect(normalizeRotation(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('wrapAngle is the short way round, in [−π, π)', () => {
    expect(wrapAngle(0.2)).toBeCloseTo(0.2, 12);
    expect(wrapAngle(-0.2)).toBeCloseTo(-0.2, 12);
    expect(wrapAngle(TAU - 0.1)).toBeCloseTo(-0.1, 12);
    expect(wrapAngle(-TAU + 0.1)).toBeCloseTo(0.1, 12);
    // atan2 jumping across ±π (left of centre) is a small step, not a full turn.
    expect(wrapAngle(-3.1 - 3.1)).toBeCloseTo(TAU - 6.2, 12);
  });
});

describe('transformAroundAnchor', () => {
  it('keeps the anchored point under the pointer while zooming and rotating at once', () => {
    const canvasW = 800, canvasH = 600;
    const plane = (c: readonly [number, number], z: number, r: number, x: number, y: number): [number, number] => {
      const sx = (2 * (x - canvasW / 2)) / canvasH;
      const sy = -(2 * (y - canvasH / 2)) / canvasH;
      return [c[0] + (sx * Math.cos(r) - sy * Math.sin(r)) / z, c[1] + (sx * Math.sin(r) + sy * Math.cos(r)) / z];
    };
    const center: [number, number] = [-0.75, 0.1];
    const before = plane(center, 3, 0.6, 620, 180);
    const next = transformAroundAnchor({
      center, zoom: 3, rotation: 0.6, targetZoom: 7, targetRotation: 2.1,
      canvasW, canvasH, anchorX: 620, anchorY: 180, currentX: 250, currentY: 410,
    });
    expect(next.zoom).toBe(7);
    expect(next.rotation).toBe(2.1);
    const after = plane(next.center, next.zoom, next.rotation, 250, 410);
    expect(after[0]).toBeCloseTo(before[0], 10);
    expect(after[1]).toBeCloseTo(before[1], 10);
  });

  it('rotating about the canvas centre leaves the centre where it is', () => {
    const next = transformAroundAnchor({
      center: [0.3, -0.2], zoom: 5, rotation: 0, targetZoom: 5, targetRotation: 1.2,
      canvasW: 800, canvasH: 600, anchorX: 400, anchorY: 300,
    });
    expect(next.center[0]).toBeCloseTo(0.3, 12);
    expect(next.center[1]).toBeCloseTo(-0.2, 12);
  });

  it('without a target rotation it is zoomAroundAnchor', () => {
    const params = {
      center: [-0.75, 0.1] as const, zoom: 3, rotation: 0.6, targetZoom: 9,
      canvasW: 800, canvasH: 600, anchorX: 620, anchorY: 180,
    };
    const a = transformAroundAnchor(params);
    const b = zoomAroundAnchor(params);
    expect(a.rotation).toBe(0.6);
    expect(a.zoom).toBe(b.zoom);
    expect(a.center).toEqual(b.center);
  });
});
