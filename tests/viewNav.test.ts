import { describe, it, expect } from 'vitest';
import type { ViewConfig } from '../src/app/preset.js';
import {
  PAN_STEP, PINCH_ROTATE_THRESHOLD, ROTATE_STEP, ZOOM_STEP,
  applyViewAction, dragView, panView, pinchBegin, pinchMove, rotateView, takesViewKeys,
  viewActionForKey, zoomView, type PinchState, type Point,
} from '../src/app/viewNav.js';
import { MAX_ZOOM, MIN_ZOOM } from '../src/app/zoomMath.js';
import { rotationDegrees } from '../src/ui/viewControls.js';

const TAU = Math.PI * 2;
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

describe('viewActionForKey', () => {
  it('maps the zoom, rotate and pan keys', () => {
    const cases: [string, string, string][] = [
      ['+', 'Equal', 'zoomIn'], ['=', 'Equal', 'zoomIn'], ['+', 'NumpadAdd', 'zoomIn'],
      ['-', 'Minus', 'zoomOut'], ['_', 'Minus', 'zoomOut'], ['-', 'NumpadSubtract', 'zoomOut'],
      ['w', 'KeyW', 'zoomIn'], ['W', 'KeyW', 'zoomIn'], ['s', 'KeyS', 'zoomOut'], ['S', 'KeyS', 'zoomOut'],
      ['d', 'KeyD', 'rotateRight'], ['D', 'KeyD', 'rotateRight'], [']', 'BracketRight', 'rotateRight'],
      ['a', 'KeyA', 'rotateLeft'], ['A', 'KeyA', 'rotateLeft'], ['[', 'BracketLeft', 'rotateLeft'],
      ['ArrowLeft', 'ArrowLeft', 'panLeft'], ['ArrowRight', 'ArrowRight', 'panRight'],
      ['ArrowUp', 'ArrowUp', 'panUp'], ['ArrowDown', 'ArrowDown', 'panDown'],
    ];
    for (const [key, code, action] of cases) {
      expect(viewActionForKey({ key, code }), `${key} / ${code}`).toBe(action);
    }
  });

  it('matches W A S D by position, so they work on a non-QWERTY layout', () => {
    // AZERTY: the keys where W and A sit type "z" and "q".
    expect(viewActionForKey({ key: 'z', code: 'KeyW' })).toBe('zoomIn');
    expect(viewActionForKey({ key: 'q', code: 'KeyA' })).toBe('rotateLeft');
  });

  it('leaves Ctrl / Cmd / Alt combinations to the browser', () => {
    expect(viewActionForKey({ key: '+', code: 'Equal', ctrlKey: true })).toBeNull();
    expect(viewActionForKey({ key: '-', code: 'Minus', metaKey: true })).toBeNull();
    expect(viewActionForKey({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true })).toBeNull();
    expect(viewActionForKey({ key: 's', code: 'KeyS', ctrlKey: true })).toBeNull();
  });

  it('ignores every other key', () => {
    for (const key of ['q', 'e', 'Enter', ' ', 'Escape', 'Tab', '0', 'r']) {
      expect(viewActionForKey({ key, code: '' }), key).toBeNull();
    }
  });
});

describe('takesViewKeys', () => {
  it('accepts the page, the canvas, buttons and links', () => {
    for (const tagName of ['BODY', 'HTML', 'CANVAS', 'BUTTON', 'A', 'button']) {
      expect(takesViewKeys({ tagName }), tagName).toBe(true);
    }
  });

  it('leaves text boxes, dropdowns and slider handles their keys', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'DIV', 'DIALOG']) {
      expect(takesViewKeys({ tagName }), tagName).toBe(false);
    }
    expect(takesViewKeys(null)).toBe(false);
    expect(takesViewKeys({})).toBe(false);
  });
});

describe('zoomView / rotateView / applyViewAction', () => {
  it('zooms about the canvas centre: only the zoom changes', () => {
    const v = applyViewAction(VIEW, 'zoomIn');
    expect(v.zoom).toBeCloseTo(VIEW.zoom * ZOOM_STEP, 12);
    expect(v.center).toEqual(VIEW.center);
    expect(v.rotation).toBe(VIEW.rotation);
    expect(applyViewAction(v, 'zoomOut').zoom).toBeCloseTo(VIEW.zoom, 12);
  });

  it('returns the same view at a zoom limit, so nothing is redrawn', () => {
    const top: ViewConfig = { ...VIEW, zoom: MAX_ZOOM };
    const bottom: ViewConfig = { ...VIEW, zoom: MIN_ZOOM };
    expect(zoomView(top, ZOOM_STEP)).toBe(top);
    expect(zoomView(bottom, 1 / ZOOM_STEP)).toBe(bottom);
    expect(zoomView(top, 1 / ZOOM_STEP).zoom).toBeLessThan(MAX_ZOOM);
  });

  it('rotates in 5° steps, clockwise for "right", about the canvas centre', () => {
    const v = applyViewAction(VIEW, 'rotateRight');
    expect(v.rotation).toBeCloseTo(VIEW.rotation + ROTATE_STEP, 12);
    expect(ROTATE_STEP).toBeCloseTo((5 * Math.PI) / 180, 12);
    expect(v.center).toEqual(VIEW.center);
    expect(v.zoom).toBe(VIEW.zoom);
    expect(applyViewAction(v, 'rotateLeft').rotation).toBeCloseTo(VIEW.rotation, 12);

    // Clockwise on screen: a point drawn right of centre moves down (y grows).
    const p = screenToPlane(VIEW, W / 2 + 100, H / 2);
    const [x, y] = planeToScreen(v, p);
    expect(x).toBeLessThan(W / 2 + 100);
    expect(y).toBeGreaterThan(H / 2);
  });

  it('keeps the rotation inside the slider range [0, 2π)', () => {
    const left = rotateView({ ...VIEW, rotation: 0 }, -ROTATE_STEP);
    expect(left.rotation).toBeCloseTo(TAU - ROTATE_STEP, 12);
    const round = rotateView({ ...VIEW, rotation: TAU - 0.01 }, 0.02);
    expect(round.rotation).toBeCloseTo(0.01, 12);
    // Setting upright (the dial's double-click) lands on exactly 0.
    expect(rotateView({ ...VIEW, rotation: 5.7156 }, -5.7156).rotation).toBe(0);
    expect(rotateView({ ...VIEW, rotation: -0.4 }, 0.4).rotation).toBe(0);
  });

  it('pans the camera by a tenth of the canvas height, along the screen axes of a turned view', () => {
    // After "pan right" the point that was a step to the right of centre is at the centre.
    const right = applyViewAction(VIEW, 'panRight');
    const target = screenToPlane(VIEW, W / 2 + PAN_STEP * H, H / 2);
    expect(right.center[0]).toBeCloseTo(target[0], 12);
    expect(right.center[1]).toBeCloseTo(target[1], 12);

    const up = applyViewAction(VIEW, 'panUp');
    const above = screenToPlane(VIEW, W / 2, H / 2 - PAN_STEP * H);
    expect(up.center[0]).toBeCloseTo(above[0], 12);
    expect(up.center[1]).toBeCloseTo(above[1], 12);

    // Opposite keys cancel.
    const back = applyViewAction(applyViewAction(VIEW, 'panLeft'), 'panRight');
    expect(back.center[0]).toBeCloseTo(VIEW.center[0], 12);
    expect(back.center[1]).toBeCloseTo(VIEW.center[1], 12);
    const back2 = applyViewAction(applyViewAction(VIEW, 'panDown'), 'panUp');
    expect(back2.center[1]).toBeCloseTo(VIEW.center[1], 12);

    expect(panView(VIEW, 0, 0)).toBe(VIEW);
  });
});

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

describe('two-finger gesture', () => {
  /** Two fingers `dist` apart around `mid`, the second at `angle` (screen radians, y down) from the first. */
  const fingers = (mid: Point, dist: number, angle: number): [Point, Point] => {
    const dx = (Math.cos(angle) * dist) / 2, dy = (Math.sin(angle) * dist) / 2;
    return [{ x: mid.x - dx, y: mid.y - dy }, { x: mid.x + dx, y: mid.y + dy }];
  };
  const MID: Point = { x: 520, y: 210 };
  const begin = (view: ViewConfig = VIEW): PinchState => pinchBegin(view, ...fingers(MID, 200, 0.3));
  const move = (s: PinchState, mid: Point, dist: number, angle: number) =>
    pinchMove(s, ...fingers(mid, dist, angle), W, H);

  it('spreading the fingers zooms about their midpoint and does not rotate', () => {
    const { view } = move(begin(), MID, 400, 0.3);
    expect(view.zoom).toBeCloseTo(VIEW.zoom * 2, 12);
    expect(view.rotation).toBe(VIEW.rotation);
    const before = screenToPlane(VIEW, MID.x, MID.y);
    const after = screenToPlane(view, MID.x, MID.y);
    expect(after[0]).toBeCloseTo(before[0], 10);
    expect(after[1]).toBeCloseTo(before[1], 10);
  });

  it('a twist smaller than the threshold leaves the rotation exactly as it was', () => {
    // Also for a rotation outside [0, 2π), as generated flames have.
    for (const rotation of [0, 0.6, -0.45]) {
      const s = begin({ ...VIEW, rotation });
      const { view, state } = move(s, MID, 260, 0.3 + PINCH_ROTATE_THRESHOLD * 0.9);
      expect(view.rotation).toBe(rotation);
      expect(state.rotating).toBe(false);
      const back = move(state, MID, 260, 0.3 - PINCH_ROTATE_THRESHOLD * 0.9);
      expect(back.view.rotation).toBe(rotation);
    }
  });

  it('past the threshold the picture turns with the fingers, without a jump', () => {
    let s = begin();
    const eps = 0.001;
    const first = move(s, MID, 200, 0.3 + PINCH_ROTATE_THRESHOLD + eps);
    expect(first.state.rotating).toBe(true);
    // Crossing the threshold starts from zero turn, not from the threshold.
    expect(first.view.rotation).toBeCloseTo(VIEW.rotation + eps, 10);
    s = first.state;
    // From here on it follows one to one — clockwise fingers (screen angle grows) turn it clockwise.
    const more = move(s, MID, 200, 0.3 + PINCH_ROTATE_THRESHOLD + 0.5);
    expect(more.view.rotation).toBeCloseTo(VIEW.rotation + 0.5, 10);
    // …and back through the start, with no second dead zone.
    const back = move(more.state, MID, 200, 0.3 - 0.2);
    expect(back.view.rotation).toBeCloseTo(VIEW.rotation - 0.2 - PINCH_ROTATE_THRESHOLD, 10);
    expect(back.state.rotating).toBe(true);
  });

  it('counter-clockwise works the same way', () => {
    const { view } = move(begin(), MID, 200, 0.3 - PINCH_ROTATE_THRESHOLD - 0.25);
    expect(view.rotation).toBeCloseTo(VIEW.rotation - 0.25, 10);
  });

  it('follows the fingers through more than half a turn', () => {
    let s = begin();
    let view = VIEW;
    for (let deg = 20; deg <= 300; deg += 20) {
      ({ state: s, view } = move(s, MID, 200, 0.3 + (deg * Math.PI) / 180));
    }
    const expected = VIEW.rotation + (300 * Math.PI) / 180 - PINCH_ROTATE_THRESHOLD;
    expect(view.rotation).toBeCloseTo(expected % TAU, 10);
    expect(view.rotation).toBeGreaterThanOrEqual(0);
    expect(view.rotation).toBeLessThan(TAU);
  });

  it('pan, zoom and twist together: the point under the midpoint stays under it', () => {
    const s = begin();
    const grabbed = screenToPlane(VIEW, MID.x, MID.y);
    const mid2: Point = { x: 300, y: 380 };
    const { view } = move(s, mid2, 340, 0.3 + 1.1);
    expect(view.zoom).toBeCloseTo(VIEW.zoom * 1.7, 12);
    expect(view.rotation).toBeCloseTo(VIEW.rotation + 1.1 - PINCH_ROTATE_THRESHOLD, 10);
    const [x, y] = planeToScreen(view, grabbed);
    expect(x).toBeCloseTo(mid2.x, 8);
    expect(y).toBeCloseTo(mid2.y, 8);
  });

  it('with the slack taken up, the points under both fingers follow them', () => {
    // Exactly a similarity transform once rotating: check the second finger too,
    // measured from the moment the threshold was crossed.
    const crossed = move(begin(), MID, 200, 0.3 + PINCH_ROTATE_THRESHOLD + 1e-9);
    const [, b0] = fingers(MID, 200, 0.3 + PINCH_ROTATE_THRESHOLD + 1e-9);
    const underB = screenToPlane(crossed.view, b0.x, b0.y);
    const mid2: Point = { x: 420, y: 300 };
    const angle2 = 0.3 + PINCH_ROTATE_THRESHOLD + 0.8;
    const { view } = move(crossed.state, mid2, 320, angle2);
    const [, b1] = fingers(mid2, 320, angle2);
    const [x, y] = planeToScreen(view, underB);
    expect(x).toBeCloseTo(b1.x, 5);
    expect(y).toBeCloseTo(b1.y, 5);
  });

  it('clamps the zoom and keeps the fingers from dividing by zero', () => {
    const s = pinchBegin({ ...VIEW, zoom: MAX_ZOOM / 2 }, { x: 100, y: 100 }, { x: 100, y: 100 });
    expect(s.dist).toBe(1);
    const { view } = pinchMove(s, { x: 0, y: 100 }, { x: 400, y: 100 }, W, H);
    expect(view.zoom).toBe(MAX_ZOOM);
    expect(Number.isFinite(view.center[0]) && Number.isFinite(view.center[1])).toBe(true);
  });
});

describe('rotationDegrees (the dial\'s readout)', () => {
  it('gives whole degrees in 0–359', () => {
    expect(rotationDegrees(0)).toBe(0);
    expect(rotationDegrees(Math.PI / 2)).toBe(90);
    expect(rotationDegrees(-Math.PI / 2)).toBe(270);
    expect(rotationDegrees(TAU - 0.001)).toBe(0);
    expect(rotationDegrees(TAU + Math.PI)).toBe(180);
    expect(rotationDegrees(Number.NaN)).toBe(0);
  });
});
