import { Pane } from 'tweakpane';
import type { Store } from '../app/store.js';
import type { FractalPreset, FlamePaletteName, PaletteName, ColorConfig } from '../app/preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';
import { DEFAULT_RUNTIME } from '../app/runtime.js';
import { PALETTES, CLASSIC_PALETTE_NAMES } from '../shaders/palettes.js';
import { biasFlameColors, flamePaletteRgb, FLAME_SWATCH_COUNT } from '../flame/colorBias.js';
import { LUT_PALETTE_NAMES } from '../flame/flamePalettes.js';

// Control panel. Two top-level tabs:
//   Simple   — colour (palette picker, hue/saturation/brightness/contrast, and for
//              flames the colour-range strip), view, and a couple of look controls.
//   Advanced — every parameter, grouped in collapsible folders (folders, not a tab
//              strip: eight tab titles do not fit and were being truncated).
// The panel is resizable (drag its left edge) and has a "Larger panel" toggle that
// widens it and enlarges the text.

// UI-only fractal type — burningShip is hidden from the dropdown (decision #7).
type UIFractalType = 'mandelbrot' | 'julia';
// UI-only color mode — orbitTrap is not exposed (decision #9).
type UIColorMode = 'smoothIter' | 'distanceEstimate';

const PANEL_WIDTH          = 330;
const PANEL_WIDTH_EXPANDED = 480;
const PANEL_WIDTH_MIN      = 260;
const PANEL_WIDTH_MAX      = 760;
const STYLE_ID = 'fg-controls-style';

// Readability overrides for Tweakpane (its defaults: 256px wide, 11px monospace,
// 50%-opacity labels and tab titles).
const PANEL_CSS = `
.fg-controls {
  position: fixed; top: 8px; right: 8px; z-index: 100;
  width: ${PANEL_WIDTH}px; max-width: calc(100vw - 16px);
  --tp-base-font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --tp-container-unit-size: 22px;
  --tp-blade-value-width: 56%;
  --tp-label-foreground-color: hsla(230, 12%, 92%, 0.92);
}
.fg-controls .tp-rotv { font-size: 12px; }
.fg-controls.fg-expanded { --tp-container-unit-size: 28px; }
.fg-controls.fg-expanded .tp-rotv { font-size: 14px; }
.fg-controls .tp-tbiv_t { opacity: 0.75; }
.fg-controls .tp-tbiv.tp-tbiv-sel .tp-tbiv_t { opacity: 1; }
.fg-controls_scroll {
  max-height: calc(100vh - 164px); overflow-y: auto; border-radius: 6px;
  overscroll-behavior: contain; touch-action: pan-y;
  scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.3) transparent;
}
@media (max-width: 640px) {
  .fg-controls {
    top: 44px; left: 8px; right: 8px; width: auto !important; max-width: none;
  }
  .fg-controls_scroll { max-height: calc(100dvh - 200px); }
  .fg-controls_grip, .fg-controls_size { display: none !important; }
}
.fg-controls_grip {
  position: absolute; left: -5px; top: 0; bottom: 0; width: 10px;
  cursor: ew-resize; touch-action: none;
}
.fg-controls_grip:hover, .fg-controls_grip.fg-active {
  background: linear-gradient(to right, transparent 3px, rgba(127,212,255,0.7) 3px, rgba(127,212,255,0.7) 6px, transparent 6px);
}
.fg-controls_size {
  display: block; width: 100%; margin-top: 4px; padding: 5px 0; cursor: pointer;
  font: 600 12px system-ui, sans-serif; color: #e4e5ea;
  background: rgba(40,41,48,0.92); border: 1px solid rgba(255,255,255,0.22); border-radius: 5px;
}
.fg-controls_size:hover { background: rgba(62,64,74,0.95); }
.fg-controls.fg-expanded .fg-controls_size { font-size: 14px; }
.fg-color { padding: 4px 6px 6px; color: hsla(230, 12%, 92%, 0.92); }
.fg-color_caption { margin: 2px 0 4px; opacity: 0.92; }
.fg-color_note { margin: 3px 0 0; font-size: 0.9em; opacity: 0.75; line-height: 1.3; }
.fg-palettes {
  display: grid; grid-template-columns: 1fr 1fr; gap: 3px;
  max-height: 9.5em; overflow-y: auto; padding: 1px;
  scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.3) transparent;
}
.fg-palette {
  height: 1.7em; padding: 0; border: 2px solid transparent; border-radius: 3px;
  cursor: pointer; background-clip: padding-box;
}
.fg-palette:hover { border-color: rgba(255,255,255,0.45); }
.fg-palette[aria-pressed="true"] { border-color: #fff; }
.fg-strip {
  display: flex; align-items: center; height: 2.2em; margin-top: 8px; cursor: crosshair;
  touch-action: none; user-select: none; background: rgba(0,0,0,0.35);
  border-radius: 3px; overflow: hidden;
}
.fg-strip > div { flex: 1 0 0; height: 100%; pointer-events: none; }
.fg-color button.fg-plain {
  margin-top: 6px; width: 100%; height: 1.9em; font: inherit; cursor: pointer;
  border-radius: 3px; border: none;
}
`;

function ensurePanelStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = PANEL_CSS;
  document.head.appendChild(style);
}

/** CSS gradient previewing a palette (escape-time or flame) left to right. */
function paletteGradient(name: FlamePaletteName): string {
  const STOPS = 12;
  const stops: string[] = [];
  for (let i = 0; i < STOPS; i++) {
    const [r, g, b] = flamePaletteRgb(name, (i + 0.5) / STOPS);
    stops.push(`rgb(${r},${g},${b})`);
  }
  return `linear-gradient(to right, ${stops.join(',')})`;
}

const ESCAPE_PALETTES = Object.keys(PALETTES) as PaletteName[];
// Flames: the designed gradients and Apophysis maps first, then the cosine palettes.
const FLAME_PALETTES = [...LUT_PALETTE_NAMES, ...ESCAPE_PALETTES] as FlamePaletteName[];

export function initControls(store: Store): () => void {
  ensurePanelStyle();

  // Host: fixed wrapper (holds the resize grip) → scroll box → Tweakpane.
  const host = document.createElement('div');
  host.id = 'controls-panel';
  host.className = 'fg-controls';
  const scroll = document.createElement('div');
  scroll.className = 'fg-controls_scroll';
  const grip = document.createElement('div');
  grip.className = 'fg-controls_grip';
  grip.title = 'Drag to resize the panel';
  host.append(scroll, grip);
  document.body.appendChild(host);

  const pane = new Pane({
    title: 'Controls',
    container: scroll,
    // On narrow mobile viewports, start collapsed so the fractal is visible and
    // top-left About / Gallery buttons are never covered.
    expanded: window.innerWidth > 640,
  });

  const p0 = store.get().preset;
  const r0 = store.get().runtime;

  // Baseline snapshot of the current generated/opened design before any tinkering.
  // Updated whenever a new design is generated, opened, or loaded from the gallery
  // (identified by renderer + seed + name).
  const baselineKeyOf = (p: FractalPreset): string => `${p.renderer}:${p.seed}:${p.name}`;
  let baselineKey = baselineKeyOf(p0);
  let baselinePreset: FractalPreset = structuredClone(p0);

  // -------------------------------------------------------------------------
  // Proxy objects — Tweakpane binds to these; they are mutated by the panel.
  // Synced FROM store on external changes (Reset, preset load, generators).
  // -------------------------------------------------------------------------

  const fractalProxy: {
    type: UIFractalType;
    iterations: number;
    bailout: number;
  } = {
    type:       (p0.fractal.type === 'burningShip' ? 'mandelbrot' : p0.fractal.type) as UIFractalType,
    iterations: p0.fractal.iterations,
    bailout:    p0.fractal.bailout,
  };

  // Julia constant as separate x/y so we avoid 2D-point API ambiguity.
  const juliaCProxy = { x: p0.fractal.juliaConstant[0], y: p0.fractal.juliaConstant[1] };

  // Log10 zoom for a usable slider that covers [1e-2, 1e6] (AD-7).
  const viewProxy = {
    logZoom:  Math.log10(p0.view.zoom),
    rotation: p0.view.rotation,
  };
  const centerProxy = { x: p0.view.center[0], y: p0.view.center[1] };

  // Color — coerce orbitTrap to smoothIter (not implemented, decision #9).
  // gradientScale is edited as log10: useful values run from ~0.004 (deep views,
  // where a full palette cycle per iteration is noise) to ~5.
  const colorProxy: {
    palette: PaletteName;
    mode: UIColorMode;
    gradientOffset: number;
    logScale: number;
    contrast: number;
    brightness: number;
    gamma: number;
    hueShift: number;
    saturation: number;
    // Escape-time boundary / field-line shading (optional preset fields; 0 = off).
    edgeWidth: number;
    halo: number;
    stripeDensity: number;
    stripeAmount: number;
    // How the palette is read. Not edited directly: carried from the preset, and
    // switched on when a designed (non-periodic, display-referred) palette is picked.
    paletteSpace: ColorConfig['paletteSpace'];
    paletteWrap: ColorConfig['paletteWrap'];
  } = {
    palette:        p0.color.palette,
    mode:           (p0.color.mode === 'orbitTrap' ? 'smoothIter' : p0.color.mode) as UIColorMode,
    gradientOffset: p0.color.gradientOffset,
    logScale:       Math.log10(p0.color.gradientScale),
    contrast:       p0.color.contrast,
    brightness:     p0.color.brightness,
    gamma:          p0.color.gamma,
    hueShift:       p0.color.hueShift ?? 0,
    saturation:     p0.color.saturation ?? 1,
    edgeWidth:      p0.color.edgeWidth ?? 0,
    halo:           p0.color.halo ?? 0,
    stripeDensity:  p0.color.stripeDensity ?? 0,
    stripeAmount:   p0.color.stripeAmount ?? 0,
    paletteSpace:   p0.color.paletteSpace,
    paletteWrap:    p0.color.paletteWrap,
  };

  const effectsProxy  = { ...p0.effects };
  const animProxy     = { ...p0.animation };
  const qualProxy     = { ...p0.quality };
  const expProxy      = { ...p0.export };
  const runtimeProxy  = { previewSsaa: r0.previewSsaa };

  // -------------------------------------------------------------------------
  // Build a new FractalPreset from the current proxy state.
  // -------------------------------------------------------------------------
  const buildPreset = (): FractalPreset => {
    const curr = store.get().preset;
    // Log-edited fields: keep the stored value when the slider has not moved, so a
    // log10/pow round trip cannot nudge it by an ulp (for flames a changed zoom
    // would needlessly restart accumulation).
    const zoom = Math.log10(curr.view.zoom) === viewProxy.logZoom
      ? curr.view.zoom : Math.pow(10, viewProxy.logZoom);
    const gradientScale = Math.log10(curr.color.gradientScale) === colorProxy.logScale
      ? curr.color.gradientScale : Math.pow(10, colorProxy.logScale);
    return {
      ...curr,
      fractal: {
        // Preserve burningShip if it was in the store (not selectable in UI);
        // otherwise use the dropdown value.
        type:          curr.fractal.type === 'burningShip' ? 'burningShip' : fractalProxy.type,
        iterations:    fractalProxy.iterations,
        bailout:       fractalProxy.bailout,
        juliaConstant: [juliaCProxy.x, juliaCProxy.y],
      },
      view: {
        zoom,
        center:   [centerProxy.x, centerProxy.y],
        rotation: viewProxy.rotation,
      },
      color: {
        palette:        colorProxy.palette,
        mode:           colorProxy.mode,
        gradientOffset: colorProxy.gradientOffset,
        gradientScale,
        contrast:       colorProxy.contrast,
        brightness:     colorProxy.brightness,
        gamma:          colorProxy.gamma,
        // Optional fields: written only when non-neutral, so untouched presets
        // keep their exact shape (and hash). Every optional colour field must be
        // listed here — one that is not is silently dropped by the next slider edit.
        ...(colorProxy.hueShift   !== 0 ? { hueShift:   colorProxy.hueShift }   : {}),
        ...(colorProxy.saturation !== 1 ? { saturation: colorProxy.saturation } : {}),
        ...(colorProxy.paletteSpace ? { paletteSpace: colorProxy.paletteSpace } : {}),
        ...(colorProxy.paletteWrap  ? { paletteWrap:  colorProxy.paletteWrap }  : {}),
        ...(colorProxy.edgeWidth     !== 0 ? { edgeWidth:     colorProxy.edgeWidth }     : {}),
        ...(colorProxy.halo          !== 0 ? { halo:          colorProxy.halo }          : {}),
        ...(colorProxy.stripeDensity !== 0 ? { stripeDensity: colorProxy.stripeDensity } : {}),
        ...(colorProxy.stripeAmount  !== 0 ? { stripeAmount:  colorProxy.stripeAmount }  : {}),
      },
      effects:   { ...effectsProxy },
      animation: { ...animProxy },
      quality:   { ...qualProxy },
      export:    { ...expProxy },
    };
  };

  // Sync proxy objects from an external preset (Reset / preset load / generators).
  const syncFromPreset = (p: FractalPreset): void => {
    fractalProxy.type       = (p.fractal.type === 'burningShip' ? 'mandelbrot' : p.fractal.type) as UIFractalType;
    fractalProxy.iterations = p.fractal.iterations;
    fractalProxy.bailout    = p.fractal.bailout;
    juliaCProxy.x           = p.fractal.juliaConstant[0];
    juliaCProxy.y           = p.fractal.juliaConstant[1];
    viewProxy.logZoom       = Math.log10(p.view.zoom);
    viewProxy.rotation      = p.view.rotation;
    centerProxy.x           = p.view.center[0];
    centerProxy.y           = p.view.center[1];
    colorProxy.palette        = p.color.palette;
    colorProxy.mode           = (p.color.mode === 'orbitTrap' ? 'smoothIter' : p.color.mode) as UIColorMode;
    colorProxy.gradientOffset = p.color.gradientOffset;
    colorProxy.logScale       = Math.log10(p.color.gradientScale);
    colorProxy.contrast       = p.color.contrast;
    colorProxy.brightness     = p.color.brightness;
    colorProxy.gamma          = p.color.gamma;
    colorProxy.hueShift       = p.color.hueShift ?? 0;
    colorProxy.saturation     = p.color.saturation ?? 1;
    colorProxy.edgeWidth      = p.color.edgeWidth ?? 0;
    colorProxy.halo           = p.color.halo ?? 0;
    colorProxy.stripeDensity  = p.color.stripeDensity ?? 0;
    colorProxy.stripeAmount   = p.color.stripeAmount ?? 0;
    colorProxy.paletteSpace   = p.color.paletteSpace;
    colorProxy.paletteWrap    = p.color.paletteWrap;
    Object.assign(effectsProxy, p.effects);
    Object.assign(animProxy,    p.animation);
    Object.assign(qualProxy,    p.quality);
    Object.assign(expProxy,     p.export);
  };

  // Guard to skip the store subscriber when controls themselves trigger the change.
  let updatingFromControls = false;
  // Several controls appear in both Simple and Advanced, bound to the same proxy.
  // After one changes, the pane is refreshed so its twin follows; the refresh must
  // not be mistaken for a second user edit.
  let refreshing = false;

  const refreshPane = (): void => {
    refreshing = true;
    pane.refresh();
    // Tweakpane's refresh is not read-only: when a binding's value changes it writes
    // the *constrained* value (clamped to the slider's range, snapped to its step)
    // back into the bound object. Left there, the next edit of any control would
    // copy those rounded values into the preset — every slider-bound field at once.
    // The store holds the exact values; put them back.
    const { preset, runtime } = store.get();
    syncFromPreset(preset);
    runtimeProxy.previewSsaa = runtime.previewSsaa;
    refreshing = false;
  };

  const setPreset = (preset: FractalPreset): void => {
    updatingFromControls = true;
    store.set({ preset });
    updatingFromControls = false;
  };

  const pushPreset = (): void => {
    if (refreshing) return;
    setPreset(buildPreset());
    refreshPane();
  };

  const pushRuntime = (): void => {
    if (refreshing) return;
    updatingFromControls = true;
    const r = store.get().runtime;
    store.set({ runtime: { ...r, previewSsaa: runtimeProxy.previewSsaa } });
    updatingFromControls = false;
  };

  // -------------------------------------------------------------------------
  // Layout: Simple | Advanced
  // -------------------------------------------------------------------------
  const tab = pane.addTab({ pages: [{ title: 'Simple' }, { title: 'Advanced' }] });
  const [pgSimple, pgAdvanced] = tab.pages;

  // Controls that only mean something for escape-time fractals; hidden for flames.
  const escapeOnly: { hidden: boolean }[] = [];

  // Shared binding definitions (used by both pages).
  const ZOOM       = { label: 'Zoom (log₁₀)', min: -2, max: 6, step: 0.01 };
  const ROTATION   = { label: 'Rotation', min: 0, max: Math.PI * 2, step: 0.01 };
  const HUE        = { label: 'Hue shift', min: -180, max: 180, step: 1 };
  const SATURATION = { label: 'Saturation', min: 0, max: 2, step: 0.01 };
  const BRIGHTNESS = { label: 'Brightness', min: 0.1, max: 3, step: 0.01 };
  const CONTRAST   = { label: 'Contrast', min: 0.5, max: 3, step: 0.01 };
  const OFFSET     = { label: 'Color shift', min: 0, max: 2, step: 0.01 };   // 2: one full pass of a mirrored palette
  const DENSITY    = { label: 'Band density', min: -2.5, max: 0.7, step: 0.01 };

  // ======================= Simple =======================
  const sColor = pgSimple.addFolder({ title: 'Color' });
  sColor.addBinding(colorProxy, 'hueShift',   HUE).on('change', pushPreset);
  sColor.addBinding(colorProxy, 'saturation', SATURATION).on('change', pushPreset);
  sColor.addBinding(colorProxy, 'brightness', BRIGHTNESS).on('change', pushPreset);
  sColor.addBinding(colorProxy, 'contrast',   CONTRAST).on('change', pushPreset);
  escapeOnly.push(
    sColor.addBinding(colorProxy, 'gradientOffset', OFFSET).on('change', pushPreset),
    sColor.addBinding(colorProxy, 'logScale',       DENSITY).on('change', pushPreset),
  );

  const sView = pgSimple.addFolder({ title: 'View' });
  sView.addBinding(viewProxy, 'logZoom',  ZOOM).on('change', pushPreset);
  sView.addBinding(viewProxy, 'rotation', ROTATION).on('change', pushPreset);

  const sLook = pgSimple.addFolder({ title: 'Look' });
  sLook.addBinding(effectsProxy, 'bloomIntensity', {
    label: 'Glow', min: 0, max: 3, step: 0.01,
  }).on('change', pushPreset);
  sLook.addBinding(effectsProxy, 'vignette', {
    label: 'Vignette', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);
  escapeOnly.push(
    sLook.addBinding(animProxy, 'enabled', { label: 'Animate' }).on('change', pushPreset),
  );

  // ======================= Advanced =======================
  const closed = { expanded: false };

  // ---- Fractal ----
  const aFractal = pgAdvanced.addFolder({ title: 'Fractal', ...closed });
  escapeOnly.push(aFractal);
  aFractal.addBinding(fractalProxy, 'type', {
    label: 'Type',
    options: { Mandelbrot: 'mandelbrot', Julia: 'julia' } as Record<string, UIFractalType>,
  }).on('change', pushPreset);

  aFractal.addBinding(fractalProxy, 'iterations', {
    label: 'Iterations', min: 50, max: 2000, step: 1,
  }).on('change', pushPreset);

  aFractal.addBinding(fractalProxy, 'bailout', {
    label: 'Bailout', min: 256, max: 4096, step: 1,
  }).on('change', pushPreset);

  const juliaFolder = aFractal.addFolder({ title: 'Julia Constant', expanded: false });
  juliaFolder.addBinding(juliaCProxy, 'x', {
    label: 'Re', min: -2, max: 2, step: 0.001,
  }).on('change', pushPreset);
  juliaFolder.addBinding(juliaCProxy, 'y', {
    label: 'Im', min: -2, max: 2, step: 0.001,
  }).on('change', pushPreset);

  // ---- View ----
  const aView = pgAdvanced.addFolder({ title: 'View', ...closed });
  aView.addBinding(viewProxy, 'logZoom', ZOOM).on('change', pushPreset);

  const centerFolder = aView.addFolder({ title: 'Center' });
  centerFolder.addBinding(centerProxy, 'x', {
    label: 'Real', min: -3, max: 3, step: 0.0001,
  }).on('change', pushPreset);
  centerFolder.addBinding(centerProxy, 'y', {
    label: 'Imag', min: -3, max: 3, step: 0.0001,
  }).on('change', pushPreset);

  aView.addBinding(viewProxy, 'rotation', ROTATION).on('change', pushPreset);

  // ---- Color ----
  const aColor = pgAdvanced.addFolder({ title: 'Color', ...closed });
  const paletteOptions = Object.fromEntries(
    ESCAPE_PALETTES.map(k => [k, k]),
  ) as Record<string, PaletteName>;

  escapeOnly.push(
    aColor.addBinding(colorProxy, 'palette', {
      label: 'Palette', options: paletteOptions,
    }).on('change', pushPreset),
    aColor.addBinding(colorProxy, 'mode', {
      label: 'Mode',
      options: { 'Smooth Iter': 'smoothIter', 'Distance Est.': 'distanceEstimate' } as Record<string, UIColorMode>,
    }).on('change', pushPreset),
    aColor.addBinding(colorProxy, 'gradientOffset', OFFSET).on('change', pushPreset),
    aColor.addBinding(colorProxy, 'logScale',       DENSITY).on('change', pushPreset),
    // Boundary treatment and field lines (fractal.frag). 0 = off.
    aColor.addBinding(colorProxy, 'edgeWidth', {
      label: 'Edge line', min: 0, max: 6, step: 0.1,
    }).on('change', pushPreset),
    aColor.addBinding(colorProxy, 'halo', {
      label: 'Edge glow', min: 0, max: 2, step: 0.01,
    }).on('change', pushPreset),
    aColor.addBinding(colorProxy, 'stripeDensity', {
      label: 'Field lines', min: 0, max: 24, step: 1,
    }).on('change', pushPreset),
    aColor.addBinding(colorProxy, 'stripeAmount', {
      label: 'Line strength', min: 0, max: 1, step: 0.01,
    }).on('change', pushPreset),
  );
  aColor.addBinding(colorProxy, 'hueShift',   HUE).on('change', pushPreset);
  aColor.addBinding(colorProxy, 'saturation', SATURATION).on('change', pushPreset);
  aColor.addBinding(colorProxy, 'contrast',   CONTRAST).on('change', pushPreset);
  aColor.addBinding(colorProxy, 'brightness', BRIGHTNESS).on('change', pushPreset);
  aColor.addBinding(colorProxy, 'gamma', {
    label: 'Gamma', min: 0.5, max: 3, step: 0.01,
  }).on('change', pushPreset);

  // ---- Effects ----
  const aEffects = pgAdvanced.addFolder({ title: 'Effects', ...closed });
  aEffects.addBinding(effectsProxy, 'warp', {
    label: 'Warp', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  aEffects.addBinding(effectsProxy, 'warpFreq', {
    label: 'Warp Freq', min: 0.5, max: 10, step: 0.1,
  }).on('change', pushPreset);

  escapeOnly.push(
    aEffects.addBinding(effectsProxy, 'glow', {
      label: 'Emission', min: 0, max: 2, step: 0.01,
    }).on('change', pushPreset),
  );

  aEffects.addBinding(effectsProxy, 'bloomThreshold', {
    label: 'Bloom Thresh', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  aEffects.addBinding(effectsProxy, 'bloomIntensity', {
    label: 'Bloom Intensity', min: 0, max: 3, step: 0.01,
  }).on('change', pushPreset);

  aEffects.addBinding(effectsProxy, 'grain', {
    label: 'Grain', min: 0, max: 0.2, step: 0.001,
  }).on('change', pushPreset);

  aEffects.addBinding(effectsProxy, 'vignette', {
    label: 'Vignette', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  aEffects.addBinding(effectsProxy, 'tonemap', {
    label: 'Tonemap',
    options: { ACES: 'aces', Reinhard: 'reinhard', None: 'none' } as Record<string, FractalPreset['effects']['tonemap']>,
  }).on('change', pushPreset);

  // ---- Animation ----
  const aAnim = pgAdvanced.addFolder({ title: 'Animation', ...closed });
  aAnim.addBinding(animProxy, 'enabled', { label: 'Enabled' })
    .on('change', pushPreset);

  aAnim.addBinding(animProxy, 'speed', {
    label: 'Speed', min: 0, max: 3, step: 0.01,
  }).on('change', pushPreset);

  escapeOnly.push(
    aAnim.addBinding(animProxy, 'drift', {
      label: 'Drift', min: 0, max: 2, step: 0.01,
    }).on('change', pushPreset),
  );

  aAnim.addButton({ title: 'Apply Animation' }).on('click', () => {
    const isFlame = store.get().preset.renderer === 'flame';
    animProxy.enabled = true;
    if (animProxy.speed < 0.5) animProxy.speed = 0.6;
    if (isFlame) {
      if (effectsProxy.warp === 0) effectsProxy.warp = 0.25;
    } else if (animProxy.drift < 0.25 && effectsProxy.warp === 0) {
      animProxy.drift = 0.35;
    }
    pushPreset();
    refreshPane();
  });

  // ---- Quality ----
  const aQuality = pgAdvanced.addFolder({ title: 'Quality', ...closed });
  // Preview AA is a RuntimeState field (not preset) — bound via runtimeProxy (B3).
  aQuality.addBinding(runtimeProxy, 'previewSsaa', {
    label: 'Preview AA',
    options: { '1×': 1, '2×': 2 } as Record<string, number>,
  }).on('change', pushRuntime);

  aQuality.addBinding(qualProxy, 'exportSsaa', {
    label: 'Export SSAA',
    options: { '1×': 1, '2×': 2, '4×': 4 } as Record<string, number>,
  }).on('change', pushPreset);

  // ---- Export ----
  const aExport = pgAdvanced.addFolder({ title: 'Export', ...closed });
  aExport.addBinding(expProxy, 'width', {
    label: 'Width', min: 640, max: 3840, step: 1,
  }).on('change', pushPreset);

  aExport.addBinding(expProxy, 'height', {
    label: 'Height', min: 360, max: 3840, step: 1,
  }).on('change', pushPreset);

  aExport.addBinding(expProxy, 'format', {
    label: 'Format',
    options: { PNG: 'png', JPEG: 'jpeg' } as Record<string, FractalPreset['export']['format']>,
  }).on('change', pushPreset);

  aExport.addBinding(expProxy, 'timeSample', {
    label: 'Time Sample', min: 0, max: 60, step: 0.1,
  }).on('change', pushPreset);

  const resetToOriginal = (): void => {
    const currentExport = store.get().preset.export;
    const restored: FractalPreset = { ...structuredClone(baselinePreset), export: currentExport };
    syncFromPreset(restored);
    updatingFromControls = true;
    store.set({
      preset: restored,
      runtime: {
        ...store.get().runtime,
        previewMaxIterations: restored.fractal.iterations,
      },
    });
    updatingFromControls = false;
    paintColorUi(restored);
    refreshPane();
  };

  pgSimple.addButton({ title: 'Reset to Original' }).on('click', resetToOriginal);
  pgAdvanced.addButton({ title: 'Reset to Original' }).on('click', resetToOriginal);

  pgAdvanced.addButton({ title: 'Reset to Defaults' }).on('click', () => {
    const reset = structuredClone(DEFAULT_PRESET);
    syncFromPreset(reset);
    runtimeProxy.previewSsaa = DEFAULT_RUNTIME.previewSsaa;
    updatingFromControls = true;
    store.set({
      preset:  reset,
      runtime: {
        ...store.get().runtime,
        previewMaxIterations: reset.fractal.iterations,
        previewSsaa: DEFAULT_RUNTIME.previewSsaa,
      },
    });
    updatingFromControls = false;
    paintColorUi(reset);
    refreshPane();
  });

  // -------------------------------------------------------------------------
  // Colour block (custom DOM at the top of Simple → Color): palette picker and,
  // for flames, the colour-range strip.
  // -------------------------------------------------------------------------
  const colorBlock = document.createElement('div');
  colorBlock.className = 'fg-color';

  const paletteCaption = document.createElement('div');
  paletteCaption.className = 'fg-color_caption';

  const paletteGrid = document.createElement('div');
  paletteGrid.className = 'fg-palettes';
  paletteGrid.setAttribute('role', 'group');
  paletteGrid.setAttribute('aria-label', 'Palette');

  // ---- Flame colour-range strip ----
  // The flame's palette at full LUT resolution — one cell per FLAME_SWATCH_COUNT
  // (256) entry. Drag-paint across the strip to turn color ranges on/off (ALL ON
  // is the default = identity = untouched flame). OFF cells render dimmed +
  // shrunken; ON cells full-height. On pointer release the genome's xform colors
  // are remapped into the ON regions (biasFlameColors) — same structure,
  // re-biased colors. Biased colors land in the preset (serializable; the flame
  // dirty key restarts accumulation); the selection itself is ephemeral UI state.
  // Base colors are captured per flame identity (seed + palette + affine coefs —
  // colors excluded so our own writes don't re-capture), so painting always
  // recomputes from the flame's original colors, losslessly.
  let flameBase: { key: string; colors: number[] } | null = null;
  const swatchSel: boolean[] = new Array(FLAME_SWATCH_COUNT).fill(true);

  const flameKeyOf = (p: FractalPreset): string =>
    p.flame
      ? `${p.seed}:${p.flame.palette}:${p.flame.xforms.map(x => x.coefs.join(',')).join(';')}`
      : '';

  const flameWrap = document.createElement('div');
  flameWrap.style.display = 'none';

  const flameCount = document.createElement('div');
  flameCount.className = 'fg-color_note';

  // 256 flex cells inside one pointer-handled container. Pointer events live
  // on the strip (cell index from x offset), not on the cells — individual
  // cells are ~1px wide at panel width.
  const swatchStrip = document.createElement('div');
  swatchStrip.id = 'flame-color-strip';
  swatchStrip.className = 'fg-strip';
  swatchStrip.title = 'Drag to turn colors on/off';

  const swatchCells: HTMLDivElement[] = [];
  for (let i = 0; i < FLAME_SWATCH_COUNT; i++) {
    const cell = document.createElement('div');
    swatchCells.push(cell);
    swatchStrip.appendChild(cell);
  }

  const paintCells = (): void => {
    let on = 0;
    for (let i = 0; i < FLAME_SWATCH_COUNT; i++) {
      const sel = swatchSel[i];
      if (sel) on++;
      swatchCells[i].style.opacity = sel ? '1' : '0.15';
      swatchCells[i].style.height  = sel ? '100%' : '35%';
    }
    flameCount.textContent = on === FLAME_SWATCH_COUNT
      ? 'Drag across the strip to switch color ranges off.'
      : `${on}/${FLAME_SWATCH_COUNT} colors on — the flame is recolored from these.`;
  };

  const applySwatchSelection = (): void => {
    const s = store.get().preset;
    if (s.renderer !== 'flame' || !s.flame || !flameBase) return;
    const colors = biasFlameColors(flameBase.colors, swatchSel);
    setPreset({
      ...s,
      flame: {
        ...s.flame,
        xforms: s.flame.xforms.map((xf, i) => ({ ...xf, color: colors[i] })),
      },
    });
  };

  // Drag-paint: pointerdown picks the paint value (inverse of the cell hit),
  // pointermove paints every cell crossed since the last event (no gaps on
  // fast drags), pointerup applies the selection to the genome ONCE — applying
  // per-move would reset accumulation on every mousemove (store-subscriber
  // pitfall: keep expensive work off high-frequency events).
  let painting = false;
  let paintValue = false;
  let lastIdx = -1;

  const cellIdxAt = (clientX: number): number => {
    const rect = swatchStrip.getBoundingClientRect();
    const t = (clientX - rect.left) / Math.max(rect.width, 1);
    return Math.min(FLAME_SWATCH_COUNT - 1, Math.max(0, Math.floor(t * FLAME_SWATCH_COUNT)));
  };

  swatchStrip.addEventListener('pointerdown', (e: PointerEvent) => {
    const idx = cellIdxAt(e.clientX);
    painting   = true;
    paintValue = !swatchSel[idx];
    lastIdx    = idx;
    swatchSel[idx] = paintValue;
    swatchStrip.setPointerCapture(e.pointerId);
    paintCells();
  });

  swatchStrip.addEventListener('pointermove', (e: PointerEvent) => {
    if (!painting) return;
    const idx = cellIdxAt(e.clientX);
    const lo = Math.min(idx, lastIdx);
    const hi = Math.max(idx, lastIdx);
    for (let i = lo; i <= hi; i++) swatchSel[i] = paintValue;
    lastIdx = idx;
    paintCells();
  });

  swatchStrip.addEventListener('pointerup', (e: PointerEvent) => {
    if (!painting) return;
    painting = false;
    swatchStrip.releasePointerCapture(e.pointerId);
    applySwatchSelection();
  });

  const allOnBtn = document.createElement('button');
  allOnBtn.type = 'button';
  allOnBtn.className = 'fg-plain';
  allOnBtn.textContent = 'All colors on';
  allOnBtn.addEventListener('click', () => {
    swatchSel.fill(true);
    paintCells();
    applySwatchSelection();
  });

  flameWrap.append(swatchStrip, flameCount, allOnBtn);

  // ---- Palette picker ----
  const paletteButtons = new Map<string, HTMLButtonElement>();
  let pickerKind: 'escape' | 'flame' | null = null;
  let pickerSelected = '';

  const choosePalette = (name: FlamePaletteName): void => {
    const s = store.get().preset;
    if (s.renderer === 'flame' && s.flame) {
      // New palette on the same structure: start again from the flame's own
      // colour coordinates (drops any strip selection made for the old palette).
      const base = flameBase?.colors;
      const next: FractalPreset = {
        ...s,
        flame: {
          ...s.flame,
          palette: name,
          xforms: s.flame.xforms.map((xf, i) => ({ ...xf, color: base ? base[i] : xf.color })),
        },
      };
      setPreset(next);
      paintColorUi(next);
    } else {
      colorProxy.palette = name as PaletteName;
      // The designed gradients are display-referred and not periodic: read any
      // other way they come out washed and seamed, unlike their swatch.
      if (!(CLASSIC_PALETTE_NAMES as readonly string[]).includes(name)) {
        colorProxy.paletteSpace = 'display';
        colorProxy.paletteWrap  = 'mirror';
      }
      pushPreset();
      paintColorUi(store.get().preset);
    }
  };

  const buildPicker = (kind: 'escape' | 'flame'): void => {
    paletteGrid.replaceChildren();
    paletteButtons.clear();
    for (const name of kind === 'flame' ? FLAME_PALETTES : ESCAPE_PALETTES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fg-palette';
      btn.dataset['palette'] = name;
      btn.title = name;
      btn.setAttribute('aria-label', `Palette ${name}`);
      btn.setAttribute('aria-pressed', 'false');
      btn.style.backgroundImage = paletteGradient(name);
      btn.addEventListener('click', () => choosePalette(name));
      paletteButtons.set(name, btn);
      paletteGrid.appendChild(btn);
    }
    pickerSelected = '';
  };

  // Repaint the colour block from a preset. Everything here is gated on what
  // actually changed (pitfall: subscribers fire on every store change).
  function paintColorUi(p: FractalPreset): void {
    const isFlame = p.renderer === 'flame' && !!p.flame;
    const kind = isFlame ? 'flame' : 'escape';
    if (kind !== pickerKind) {
      pickerKind = kind;
      buildPicker(kind);
      flameWrap.style.display = isFlame ? '' : 'none';
      for (const c of escapeOnly) c.hidden = isFlame;
    }

    const selected = isFlame && p.flame ? p.flame.palette : p.color.palette;
    if (selected !== pickerSelected) {
      paletteButtons.get(pickerSelected)?.setAttribute('aria-pressed', 'false');
      const btn = paletteButtons.get(selected);
      btn?.setAttribute('aria-pressed', 'true');
      btn?.scrollIntoView({ block: 'nearest' });
      pickerSelected = selected;
      paletteCaption.textContent = `Palette: ${selected}`;
    }

    if (!isFlame || !p.flame) return;
    const key = flameKeyOf(p);
    if (!flameBase || flameBase.key !== key) {
      flameBase = { key, colors: p.flame.xforms.map(x => x.color) };
      swatchSel.fill(true);
      for (let i = 0; i < FLAME_SWATCH_COUNT; i++) {
        const [r, g, b] = flamePaletteRgb(p.flame.palette, (i + 0.5) / FLAME_SWATCH_COUNT);
        swatchCells[i].style.background = `rgb(${r},${g},${b})`;
      }
      paintCells();
    }
  }

  const resetColorBtn = document.createElement('button');
  resetColorBtn.type = 'button';
  resetColorBtn.className = 'fg-plain';
  resetColorBtn.textContent = 'Reset color adjustments';
  resetColorBtn.addEventListener('click', () => {
    colorProxy.hueShift   = 0;
    colorProxy.saturation = 1;
    colorProxy.brightness = 1;
    colorProxy.contrast   = 1;
    pushPreset();
  });

  colorBlock.append(paletteCaption, paletteGrid, flameWrap);
  // Blades are inserted by index, so custom DOM goes in after they all exist:
  // the picker above the sliders, the reset button below them.
  const colorContent = sColor.element.querySelector('.tp-fldv_c') ?? sColor.element;
  colorContent.prepend(colorBlock);
  const resetWrap = document.createElement('div');
  resetWrap.className = 'fg-color';
  resetWrap.appendChild(resetColorBtn);
  colorContent.appendChild(resetWrap);

  paintColorUi(p0);

  // -------------------------------------------------------------------------
  // Panel size: "Larger panel" toggle (width + text size) and a drag grip.
  // Session-only UI state — never part of the preset.
  // -------------------------------------------------------------------------
  // The toggle sits below the scroll box so it stays reachable however tall the
  // panel's content gets.
  let expanded = false;
  const sizeBtn = document.createElement('button');
  sizeBtn.type = 'button';
  sizeBtn.className = 'fg-controls_size';
  sizeBtn.textContent = 'Larger panel';
  sizeBtn.addEventListener('click', () => {
    expanded = !expanded;
    host.classList.toggle('fg-expanded', expanded);
    host.style.width = `${expanded ? PANEL_WIDTH_EXPANDED : PANEL_WIDTH}px`;
    sizeBtn.textContent = expanded ? 'Smaller panel' : 'Larger panel';
  });
  host.appendChild(sizeBtn);

  let resizing = false;
  grip.addEventListener('pointerdown', (e: PointerEvent) => {
    resizing = true;
    grip.classList.add('fg-active');
    grip.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  grip.addEventListener('pointermove', (e: PointerEvent) => {
    if (!resizing) return;
    const right = host.getBoundingClientRect().right;
    const width = Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, right - e.clientX));
    host.style.width = `${Math.round(width)}px`;
  });
  const endResize = (e: PointerEvent): void => {
    if (!resizing) return;
    resizing = false;
    grip.classList.remove('fg-active');
    grip.releasePointerCapture(e.pointerId);
  };
  grip.addEventListener('pointerup', endResize);
  grip.addEventListener('pointercancel', endResize);

  // -------------------------------------------------------------------------
  // Subscribe to store for external changes (preset load, generators, etc.).
  // Skip when we ourselves caused the change to avoid echo.
  // -------------------------------------------------------------------------
  const unsub = store.subscribe(({ preset, runtime }) => {
    if (updatingFromControls) return;
    if (runtime.isDragging) return;  // skip per-pixel panel refresh during canvas drag
    const nextKey = baselineKeyOf(preset);
    if (nextKey !== baselineKey) {
      baselineKey = nextKey;
      baselinePreset = structuredClone(preset);
    }
    syncFromPreset(preset);
    paintColorUi(preset);
    runtimeProxy.previewSsaa = runtime.previewSsaa;
    refreshPane();
  });

  return (): void => {
    unsub();
    pane.dispose();
    host.remove();
  };
}
