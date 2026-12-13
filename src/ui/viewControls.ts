import type { Store } from '../app/store.js';
import type { ViewConfig } from '../app/preset.js';
import {
  ZOOM_HOLD_STEP, applyViewAction, rotateView, viewActionForKey, zoomView, type ViewAction,
} from '../app/viewNav.js';
import { wrapAngle } from '../app/zoomMath.js';

// View dial: the on-canvas control for turning and zooming the picture. A small
// pod in the far lower-left corner, above the progress pill and the family
// caption, at every screen size. It is deliberately compact (48 px wide, 56 px on
// a touch screen): it sits on top of the picture the whole time.
//
//   - The round knob is a dial. Drag round it and the picture turns with it, one
//     to one; the blue marker shows which way the picture's "up" now points and
//     the number in the middle is the angle. The pointer is captured, so dragging
//     further out from the knob gives finer control. Double-click (or Home) puts
//     the picture upright again.
//   - The two buttons under it zoom about the centre of the canvas. A tap is one
//     step; holding glides.
//
// It holds no state of its own: every gesture is handed to `deps.apply` as a
// change to the current view, and the marker is painted from the store.

export type ViewControlsDeps = {
  /** Applies a change to the current view (App adds the preview degradation). */
  apply(change: (view: ViewConfig) => ViewConfig): void;
};

/** How long a zoom button is held before it starts to glide, and how often it then steps. */
const HOLD_DELAY_MS  = 320;
const HOLD_REPEAT_MS = 40;

const STYLE_ID = 'fg-view-style';
const CSS = `
.fg-view {
  --fg-view-w: 48px; --fg-view-btn: 28px;
  /* Far lower-left, directly above the progress pill and the family caption. */
  position: fixed; left: 8px; bottom: 76px; z-index: 90;
  width: var(--fg-view-w); display: flex; flex-direction: column; gap: 6px;
  font: 11px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
}
@media (pointer: coarse) {
  .fg-view { --fg-view-w: 56px; --fg-view-btn: 38px; }
}
/* The narrowest phones: the Generate buttons reach further left. */
@media (max-width: 359px) {
  .fg-view { --fg-view-w: 46px; --fg-view-btn: 36px; }
}
.fg-view_dial {
  position: relative; flex: none; box-sizing: border-box; border-radius: 50%;
  width: var(--fg-view-w); height: var(--fg-view-w);
  background: rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.22);
  cursor: grab; touch-action: none;
}
.fg-view_dial:hover { background: rgba(0,0,0,0.72); }
.fg-view_dial.fg-turning { cursor: grabbing; background: rgba(0,0,0,0.78); border-color: rgba(127,212,255,0.7); }
.fg-view_dial:focus-visible, .fg-view_btn:focus-visible { outline: 2px solid #7fd4ff; outline-offset: 2px; }
.fg-view_ticks { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.fg-view_deg {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  color: rgba(255,255,255,0.82); font-variant-numeric: tabular-nums; pointer-events: none;
}
.fg-view_zoom {
  flex: none; display: flex; flex-direction: column; overflow: hidden; border-radius: 8px;
  background: rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.22);
}
.fg-view_btn {
  flex: none; height: var(--fg-view-btn); margin: 0; padding: 0; border: 0; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  background: transparent; color: rgba(255,255,255,0.85); touch-action: none;
}
.fg-view_btn + .fg-view_btn { border-top: 1px solid rgba(255,255,255,0.16); }
.fg-view_btn:hover { background: rgba(255,255,255,0.14); color: #fff; }
.fg-view_btn:active, .fg-view_btn.fg-held { background: rgba(127,212,255,0.28); color: #fff; }
.fg-view_btn:focus-visible { outline-offset: -3px; }
.fg-view_btn svg { width: 14px; height: 14px; pointer-events: none; }
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(viewBox: string, cls?: string): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('focusable', 'false');
  if (cls) el.setAttribute('class', cls);
  return el;
}

function svgChild(parent: SVGElement, tag: string, attrs: Record<string, string>): void {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.appendChild(el);
}

/** The dial's face: a tick every 30°, longer ones at the quarters, and the "up" marker. */
function buildTicks(): SVGSVGElement {
  const face = svg('-50 -50 100 100', 'fg-view_ticks');
  for (let i = 1; i < 12; i++) {
    const major = i % 3 === 0;
    const a = (i * Math.PI) / 6;
    const x = Math.sin(a), y = -Math.cos(a);
    const r0 = major ? 35 : 39;
    svgChild(face, 'line', {
      x1: (x * r0).toFixed(2), y1: (y * r0).toFixed(2),
      x2: (x * 44).toFixed(2), y2: (y * 44).toFixed(2),
      stroke: major ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.42)',
      'stroke-width': major ? '2.6' : '2', 'stroke-linecap': 'round',
    });
  }
  svgChild(face, 'path', { d: 'M0 -46 L7.5 -31 L-7.5 -31 Z', fill: '#7fd4ff' });
  return face;
}

function icon(d: string): SVGSVGElement {
  const el = svg('-8 -8 16 16');
  svgChild(el, 'path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' });
  return el;
}

/** Whole degrees in 0–359 for a rotation in radians. */
export function rotationDegrees(rotation: number): number {
  if (!Number.isFinite(rotation)) return 0;
  return ((Math.round((rotation * 180) / Math.PI) % 360) + 360) % 360;
}

export function initViewControls(
  store: Store, deps: ViewControlsDeps, parent: HTMLElement = document.body,
): () => void {
  ensureStyle();

  const root = document.createElement('div');
  root.id = 'view-controls';
  root.className = 'fg-view';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Rotate and zoom the image');

  // ---- Rotation dial -------------------------------------------------------
  const dial = document.createElement('div');
  dial.className = 'fg-view_dial';
  dial.tabIndex = 0;
  dial.setAttribute('role', 'slider');
  dial.setAttribute('aria-label', 'Rotation');
  dial.setAttribute('aria-valuemin', '0');
  dial.setAttribute('aria-valuemax', '359');
  dial.title = 'Drag round to rotate. Double-click to set upright. Keys: A and D, or [ and ]';
  const ticks = buildTicks();
  const readout = document.createElement('div');
  readout.className = 'fg-view_deg';
  readout.setAttribute('aria-hidden', 'true');   // the slider's aria-valuetext says it
  dial.append(ticks, readout);

  let shownRotation = Number.NaN;
  const paint = (rotation: number): void => {
    // Subscribers fire on every store change (each drag mousemove, each fps
    // sample): only a changed rotation touches the DOM.
    if (rotation === shownRotation) return;
    shownRotation = rotation;
    const deg = rotationDegrees(rotation);
    ticks.style.transform = `rotate(${(rotation * 180) / Math.PI}deg)`;
    readout.textContent = `${deg}°`;
    dial.setAttribute('aria-valuenow', String(deg));
    dial.setAttribute('aria-valuetext', `${deg}°`);
  };

  const setUpright = (): void => deps.apply(v => rotateView(v, -v.rotation));

  // Relative drag: the picture turns by however far the pointer has gone round
  // the dial's centre, so grabbing the dial never makes it jump.
  let turning: { id: number; angle: number | null } | null = null;
  const pointerAngle = (e: PointerEvent): number | null => {
    const r = dial.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    // Too close to the centre the direction is noise (a pixel is a large angle).
    return Math.hypot(dx, dy) < 5 ? null : Math.atan2(dy, dx);
  };
  const endTurn = (): void => {
    if (!turning) return;
    try { dial.releasePointerCapture(turning.id); } catch { /* already released */ }
    turning = null;
    dial.classList.remove('fg-turning');
  };
  const onDialDown = (e: PointerEvent): void => {
    if (turning || (e.pointerType === 'mouse' && e.button !== 0)) return;
    turning = { id: e.pointerId, angle: pointerAngle(e) };
    try { dial.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    dial.classList.add('fg-turning');
  };
  const onDialMove = (e: PointerEvent): void => {
    if (!turning || e.pointerId !== turning.id) return;
    const angle = pointerAngle(e);
    const from = turning.angle;
    turning.angle = angle;
    if (angle === null || from === null) return;
    const delta = wrapAngle(angle - from);
    if (delta !== 0) deps.apply(v => rotateView(v, delta));
  };
  const onDialUp = (e: PointerEvent): void => {
    if (turning && e.pointerId === turning.id) endTurn();
  };
  const onDialKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // On the dial the arrow keys turn it, as on any slider; the other view keys
    // (W A S D + − [ ]) keep working. App's window-level handler skips a focused
    // `div`, so the dial answers for all of them itself.
    let action: ViewAction | 'upright' | null;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp':   action = 'rotateRight'; break;
      case 'ArrowLeft':  case 'ArrowDown': action = 'rotateLeft';  break;
      case 'Home':                         action = 'upright';     break;
      default:                             action = viewActionForKey(e);
    }
    if (action === null) return;
    e.preventDefault();
    if (action === 'upright') setUpright();
    else { const a = action; deps.apply(v => applyViewAction(v, a)); }
  };
  dial.addEventListener('pointerdown', onDialDown);
  dial.addEventListener('pointermove', onDialMove);
  dial.addEventListener('pointerup', onDialUp);
  dial.addEventListener('pointercancel', onDialUp);
  dial.addEventListener('lostpointercapture', onDialUp);
  dial.addEventListener('dblclick', setUpright);
  dial.addEventListener('keydown', onDialKey);

  // ---- Zoom buttons --------------------------------------------------------
  const zoom = document.createElement('div');
  zoom.className = 'fg-view_zoom';

  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let holdInterval: ReturnType<typeof setInterval> | null = null;
  let held: HTMLButtonElement | null = null;
  const release = (): void => {
    if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; }
    if (holdInterval !== null) { clearInterval(holdInterval); holdInterval = null; }
    held?.classList.remove('fg-held');
    held = null;
  };

  const makeZoomButton = (action: 'zoomIn' | 'zoomOut', label: string, key: string, path: string): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fg-view_btn';
    btn.dataset['action'] = action;
    btn.setAttribute('aria-label', label);
    btn.title = `${label}. Hold to keep zooming. Key: ${key}`;
    btn.appendChild(icon(path));
    const factor = action === 'zoomIn' ? ZOOM_HOLD_STEP : 1 / ZOOM_HOLD_STEP;

    btn.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      release();
      held = btn;
      btn.classList.add('fg-held');
      try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      deps.apply(v => applyViewAction(v, action));
      holdTimer = setTimeout(() => {
        holdTimer = null;
        holdInterval = setInterval(() => deps.apply(v => zoomView(v, factor)), HOLD_REPEAT_MS);
      }, HOLD_DELAY_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'] as const) {
      btn.addEventListener(type, release);
    }
    // A pointer press has already stepped on pointerdown; `detail` 0 is a click
    // that came from the keyboard (Enter / Space) or assistive technology.
    btn.addEventListener('click', (e: MouseEvent) => {
      if (e.detail === 0) deps.apply(v => applyViewAction(v, action));
    });
    // A long press on a phone would otherwise open the context menu mid-zoom.
    btn.addEventListener('contextmenu', e => e.preventDefault());
    return btn;
  };

  zoom.append(
    makeZoomButton('zoomIn',  'Zoom in',  '+', 'M-5 0H5M0 -5V5'),
    makeZoomButton('zoomOut', 'Zoom out', '-', 'M-5 0H5'),
  );

  root.append(dial, zoom);
  parent.appendChild(root);

  window.addEventListener('blur', release);
  paint(store.get().preset.view.rotation);
  const unsubscribe = store.subscribe(({ preset }) => paint(preset.view.rotation));

  return () => {
    unsubscribe();
    release();
    endTurn();
    window.removeEventListener('blur', release);
    root.remove();
  };
}
