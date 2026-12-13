// Pure view navigation: what the keyboard, the on-canvas view dial and a
// two-finger touch gesture do to a `ViewConfig`. No DOM, no store — `App` turns
// events into these calls and writes the result back.
//
// Conventions (see zoomMath.ts): raising `view.rotation` turns the picture
// clockwise on screen, and rotations written here are kept in [0, 2π) so they
// stay inside the panel's Rotation slider.

import type { ViewConfig } from './preset.js';
import { clampZoom, normalizeRotation, transformAroundAnchor, wrapAngle } from './zoomMath.js';

/** One press of a zoom key or a tap on a zoom button. */
export const ZOOM_STEP = 1.1;
/** The finer step a held zoom button repeats with, for a smooth glide. */
export const ZOOM_HOLD_STEP = 1.04;
/** One press of a rotate key: 5°. */
export const ROTATE_STEP = Math.PI / 36;
/** One press of an arrow key, as a fraction of the canvas height. */
export const PAN_STEP = 0.1;

/**
 * How far two fingers must twist (radians, ~7°) before a pinch starts turning
 * the picture. Nobody pinches perfectly straight; without this every zoom would
 * also nudge a rotation the user set on purpose.
 */
export const PINCH_ROTATE_THRESHOLD = 0.12;

export type ViewAction =
  | 'zoomIn' | 'zoomOut'
  | 'rotateLeft' | 'rotateRight'
  | 'panLeft' | 'panRight' | 'panUp' | 'panDown';

/** Zooms about the centre of the canvas. Returns `view` itself when the zoom is already at its limit. */
export function zoomView(view: ViewConfig, factor: number): ViewConfig {
  const zoom = clampZoom(view.zoom * factor);
  return zoom === view.zoom ? view : { ...view, zoom };
}

/** Turns the picture clockwise by `delta` radians about the centre of the canvas. */
export function rotateView(view: ViewConfig, delta: number): ViewConfig {
  const rotation = normalizeRotation(view.rotation + delta);
  return rotation === view.rotation ? view : { ...view, rotation };
}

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

export function applyViewAction(view: ViewConfig, action: ViewAction): ViewConfig {
  switch (action) {
    case 'zoomIn':      return zoomView(view, ZOOM_STEP);
    case 'zoomOut':     return zoomView(view, 1 / ZOOM_STEP);
    case 'rotateLeft':  return rotateView(view, -ROTATE_STEP);
    case 'rotateRight': return rotateView(view, ROTATE_STEP);
    // Arrow keys move the camera, as on a map: Right shows what lies to the right.
    case 'panLeft':     return panView(view, -2 * PAN_STEP, 0);
    case 'panRight':    return panView(view, 2 * PAN_STEP, 0);
    case 'panUp':       return panView(view, 0, 2 * PAN_STEP);
    case 'panDown':     return panView(view, 0, -2 * PAN_STEP);
  }
}

/**
 * The view action a key press stands for, or null.
 *
 *   +  =          zoom in          −  _         zoom out
 *   W             zoom in          S             zoom out
 *   D  ]          rotate clockwise A  [         rotate counter-clockwise
 *   arrow keys    pan
 *
 * Nothing with Ctrl / Cmd / Alt held: those are the browser's (Ctrl + is page zoom).
 * Shift is allowed because "+" is Shift+"=" on most layouts. W A S D are matched by
 * physical position (`code`) so they form the same left-hand cluster on any layout,
 * opposite the right hand's + − [ ] and arrow keys.
 */
export function viewActionForKey(e: {
  key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean;
}): ViewAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    case '+': case '=': return 'zoomIn';
    case '-': case '_': return 'zoomOut';
    case ']':           return 'rotateRight';
    case '[':           return 'rotateLeft';
    case 'ArrowLeft':   return 'panLeft';
    case 'ArrowRight':  return 'panRight';
    case 'ArrowUp':     return 'panUp';
    case 'ArrowDown':   return 'panDown';
  }
  switch (e.code) {
    case 'KeyW': return 'zoomIn';
    case 'KeyS': return 'zoomOut';
    case 'KeyD': return 'rotateRight';
    case 'KeyA': return 'rotateLeft';
  }
  return null;
}

/**
 * Whether a key pressed on `target` may drive the view. Only where the key has no
 * job of its own: the page itself, the canvas, a button or a link. Text boxes,
 * dropdowns and slider handles (Tweakpane's are focusable `div`s that use the
 * arrow keys) keep their keys.
 */
export function takesViewKeys(target: { tagName?: string } | null | undefined): boolean {
  const tag = target?.tagName?.toUpperCase();
  return tag === 'BODY' || tag === 'HTML' || tag === 'CANVAS' || tag === 'BUTTON' || tag === 'A';
}

// ---------------------------------------------------------------------------
// Two-finger gesture: pan + pinch-zoom + twist-rotate in one.
// ---------------------------------------------------------------------------

export type Point = { x: number; y: number };

export type PinchState = {
  /** The view when the second finger landed. */
  readonly view: ViewConfig;
  /** Midpoint of the two fingers then, canvas-local CSS pixels. */
  readonly midX: number;
  readonly midY: number;
  /** Distance between them then (≥ 1). */
  readonly dist: number;
  /** Direction from the first finger to the second at the last update (screen radians, y down). */
  readonly angle: number;
  /** Total twist since the start. Accumulated step by step, so it can pass ±180°. */
  readonly twist: number;
  /** The twist the picture does *not* follow: 0 until the threshold is crossed, then ±threshold. */
  readonly slack: number;
  /** True once the twist has crossed the threshold; it then stays on for the whole gesture. */
  readonly rotating: boolean;
};

const fingerAngle = (a: Point, b: Point): number => Math.atan2(b.y - a.y, b.x - a.x);
const fingerDist  = (a: Point, b: Point): number => Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1);

/** Starts a two-finger gesture. `a` and `b` are canvas-local CSS pixels. */
export function pinchBegin(view: ViewConfig, a: Point, b: Point): PinchState {
  return {
    view: { zoom: view.zoom, center: [view.center[0], view.center[1]], rotation: view.rotation },
    midX: (a.x + b.x) / 2,
    midY: (a.y + b.y) / 2,
    dist: fingerDist(a, b),
    angle: fingerAngle(a, b),
    twist: 0,
    slack: 0,
    rotating: false,
  };
}

/**
 * Advances the gesture to the fingers' new positions (same order as in
 * `pinchBegin`). The plane point that was under the fingers' midpoint stays under
 * it; the spread sets the zoom; and once the twist has passed
 * `PINCH_ROTATE_THRESHOLD` the picture turns with the fingers. The threshold is
 * taken up as slack rather than applied at once, so the picture never jumps.
 */
export function pinchMove(
  state: PinchState, a: Point, b: Point, canvasW: number, canvasH: number,
): { state: PinchState; view: ViewConfig } {
  const angle = fingerAngle(a, b);
  const twist = state.twist + wrapAngle(angle - state.angle);
  let { rotating, slack } = state;
  if (!rotating && Math.abs(twist) > PINCH_ROTATE_THRESHOLD) {
    rotating = true;
    slack = Math.sign(twist) * PINCH_ROTATE_THRESHOLD;
  }
  const turn = rotating ? twist - slack : 0;

  const next = transformAroundAnchor({
    center:         state.view.center,
    zoom:           state.view.zoom,
    rotation:       state.view.rotation,
    targetZoom:     state.view.zoom * (fingerDist(a, b) / state.dist),
    targetRotation: state.view.rotation + turn,
    canvasW,
    canvasH,
    anchorX:        state.midX,
    anchorY:        state.midY,
    currentX:       (a.x + b.x) / 2,
    currentY:       (a.y + b.y) / 2,
  });

  return {
    state: { ...state, angle, twist, slack, rotating },
    // Untouched while the fingers have not turned it: a plain pinch-zoom must not
    // rewrite a rotation outside [0, 2π) (generated flames have negative ones).
    view:  {
      zoom: next.zoom,
      center: next.center,
      rotation: turn === 0 ? state.view.rotation : normalizeRotation(next.rotation),
    },
  };
}
