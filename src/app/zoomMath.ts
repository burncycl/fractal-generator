// Pure viewport zoom math for mouse-wheel and touch pinch-to-zoom.
// Matches fractal.frag and flameAccum.vert screen <-> plane mapping.

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 1e6;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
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
  const { center, zoom: oldZoom, rotation, targetZoom, canvasW, canvasH, anchorX, anchorY } = params;
  const curX = params.currentX ?? anchorX;
  const curY = params.currentY ?? anchorY;
  const newZoom = clampZoom(targetZoom);
  const H = Math.max(canvasH, 1);

  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  const toRotated = (x: number, y: number): [number, number] => {
    const sx = (2 * (x - canvasW / 2)) / H;
    const sy = -(2 * (y - canvasH / 2)) / H;
    return [sx * cosR - sy * sinR, sx * sinR + sy * cosR];
  };

  const [ax, ay] = toRotated(anchorX, anchorY);
  const [cx, cy] = toRotated(curX, curY);

  // Plane point under (anchorX, anchorY) at oldZoom:
  //   p = center + a / oldZoom
  // Keep p under (curX, curY) at newZoom:
  //   newCenter + c / newZoom = p  =>  newCenter = center + a / oldZoom - c / newZoom
  const newCenter: [number, number] = [
    center[0] + ax / oldZoom - cx / newZoom,
    center[1] + ay / oldZoom - cy / newZoom,
  ];
  return { zoom: newZoom, center: newCenter };
}
