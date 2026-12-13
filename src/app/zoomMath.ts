// Pure viewport math for the mouse wheel, touch gestures, the keyboard and the
// on-canvas view dial. Matches fractal.frag and flameAccum.vert:
//
//   plane = center + R(rotation) · screen / zoom
//
// where `screen` is the canvas position in units of half the canvas height, y up.
// Raising `rotation` therefore turns the picture clockwise on screen.

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 1e6;

const TAU = Math.PI * 2;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** The same angle in [0, 2π) — the range of the panel's Rotation slider. */
export function normalizeRotation(rotation: number): number {
  if (!Number.isFinite(rotation)) return 0;
  const r = ((rotation % TAU) + TAU) % TAU;
  return r >= TAU ? 0 : r;
}

/** `angle` brought into [−π, π): the short way round between two directions. */
export function wrapAngle(angle: number): number {
  return normalizeRotation(angle + Math.PI) - Math.PI;
}

/**
 * Computes the new `{ zoom, center, rotation }` when going from
 * `(zoom, rotation)` to `(targetZoom, targetRotation)` while keeping the plane
 * point under `(anchorX, anchorY)` fixed at `(currentX, currentY)` (both in
 * canvas-local CSS pixels, origin top-left). `targetRotation` defaults to
 * `rotation` and is returned as given (not normalized).
 */
export function transformAroundAnchor(params: {
  center: readonly [number, number];
  zoom: number;
  rotation: number;
  targetZoom: number;
  targetRotation?: number;
  canvasW: number;
  canvasH: number;
  anchorX: number;
  anchorY: number;
  currentX?: number;
  currentY?: number;
}): { zoom: number; center: [number, number]; rotation: number } {
  const { center, zoom: oldZoom, rotation, targetZoom, canvasW, canvasH, anchorX, anchorY } = params;
  const curX = params.currentX ?? anchorX;
  const curY = params.currentY ?? anchorY;
  const newRotation = params.targetRotation ?? rotation;
  const newZoom = clampZoom(targetZoom);
  const H = Math.max(canvasH, 1);

  const toRotated = (x: number, y: number, angle: number): [number, number] => {
    const cosR = Math.cos(angle);
    const sinR = Math.sin(angle);
    const sx = (2 * (x - canvasW / 2)) / H;
    const sy = -(2 * (y - canvasH / 2)) / H;
    return [sx * cosR - sy * sinR, sx * sinR + sy * cosR];
  };

  const [ax, ay] = toRotated(anchorX, anchorY, rotation);
  const [cx, cy] = toRotated(curX, curY, newRotation);

  // Plane point under (anchorX, anchorY) in the old view:
  //   p = center + a / oldZoom
  // Keep p under (curX, curY) in the new view:
  //   newCenter + c / newZoom = p  =>  newCenter = center + a / oldZoom - c / newZoom
  const newCenter: [number, number] = [
    center[0] + ax / oldZoom - cx / newZoom,
    center[1] + ay / oldZoom - cy / newZoom,
  ];
  return { zoom: newZoom, center: newCenter, rotation: newRotation };
}

/**
 * Computes the new `{ zoom, center }` when zooming from `oldZoom` to `targetZoom`
 * while keeping the plane point under `(anchorX, anchorY)` fixed at `(currentX, currentY)`
 * (both in canvas-local CSS pixels, origin top-left).
 */
export function zoomAroundAnchor(params: {
  center: readonly [number, number];
  zoom: number;
  rotation: number;
  targetZoom: number;
  canvasW: number;
  canvasH: number;
  anchorX: number;
  anchorY: number;
  currentX?: number;
  currentY?: number;
}): { zoom: number; center: [number, number] } {
  const { zoom, center } = transformAroundAnchor(params);
  return { zoom, center };
}
