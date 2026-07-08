import { Pane } from 'tweakpane';
import type { Store } from '../app/store.js';
import type { FractalPreset } from '../app/preset.js';
import type { RendererCapabilities } from '../renderer/Renderer.js';
import { DEFAULT_PRESET } from '../app/preset.js';
import { DEFAULT_RUNTIME } from '../app/runtime.js';
import { PALETTES } from '../shaders/palettes.js';
import { biasFlameColors, flamePaletteRgb, FLAME_SWATCH_COUNT } from '../flame/colorBias.js';

// UI-only fractal type — burningShip is hidden from the dropdown (decision #7).
type UIFractalType = 'mandelbrot' | 'julia';
// UI-only color mode — orbitTrap is not exposed (decision #9).
type UIColorMode = 'smoothIter' | 'distanceEstimate';

export function initControls(
  store: Store,
  caps?: Pick<RendererCapabilities, 'supportsWebPEncode'>,
): () => void {
  const pane = new Pane({ title: 'Controls' });

  const p0 = store.get().preset;
  const r0 = store.get().runtime;

  // -------------------------------------------------------------------------
  // Proxy objects — Tweakpane binds to these; they are mutated by the panel.
  // Synced FROM store on external resets (e.g. Reset button, future load).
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
  const colorProxy: {
    palette: FractalPreset['color']['palette'];
    mode: UIColorMode;
    gradientOffset: number;
    gradientScale: number;
    contrast: number;
    brightness: number;
    gamma: number;
  } = {
    palette:        p0.color.palette,
    mode:           (p0.color.mode === 'orbitTrap' ? 'smoothIter' : p0.color.mode) as UIColorMode,
    gradientOffset: p0.color.gradientOffset,
    gradientScale:  p0.color.gradientScale,
    contrast:       p0.color.contrast,
    brightness:     p0.color.brightness,
    gamma:          p0.color.gamma,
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
        zoom:     Math.pow(10, viewProxy.logZoom),
        center:   [centerProxy.x, centerProxy.y],
        rotation: viewProxy.rotation,
      },
      color: {
        palette:        colorProxy.palette,
        mode:           colorProxy.mode,
        gradientOffset: colorProxy.gradientOffset,
        gradientScale:  colorProxy.gradientScale,
        contrast:       colorProxy.contrast,
        brightness:     colorProxy.brightness,
        gamma:          colorProxy.gamma,
      },
      effects:   { ...effectsProxy },
      animation: { ...animProxy },
      quality:   { ...qualProxy },
      export:    { ...expProxy },
    };
  };

  // Sync proxy objects from an external preset (Reset / future preset load).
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
    colorProxy.gradientScale  = p.color.gradientScale;
    colorProxy.contrast       = p.color.contrast;
    colorProxy.brightness     = p.color.brightness;
    colorProxy.gamma          = p.color.gamma;
    Object.assign(effectsProxy, p.effects);
    Object.assign(animProxy,    p.animation);
    Object.assign(qualProxy,    p.quality);
    Object.assign(expProxy,     p.export);
  };

  // Guard to skip the store subscriber when controls themselves trigger the change.
  let updatingFromControls = false;

  const pushPreset = (): void => {
    updatingFromControls = true;
    store.set({ preset: buildPreset() });
    updatingFromControls = false;
  };

  const pushRuntime = (): void => {
    updatingFromControls = true;
    const r = store.get().runtime;
    store.set({ runtime: { ...r, previewSsaa: runtimeProxy.previewSsaa } });
    updatingFromControls = false;
  };

  // -------------------------------------------------------------------------
  // Tabs
  // -------------------------------------------------------------------------
  const tab = pane.addTab({
    pages: [
      { title: 'Fractal' },
      { title: 'View' },
      { title: 'Color' },
      { title: 'Flame' },
      { title: 'Effects' },
      { title: 'Animation' },
      { title: 'Quality' },
      { title: 'Export' },
    ],
  });

  const [pgFractal, pgView, pgColor, pgFlame, pgEffects, pgAnim, pgQuality, pgExport] = tab.pages;

  // ---- Fractal ----
  pgFractal.addBinding(fractalProxy, 'type', {
    label: 'Type',
    options: { Mandelbrot: 'mandelbrot', Julia: 'julia' } as Record<string, UIFractalType>,
  }).on('change', pushPreset);

  pgFractal.addBinding(fractalProxy, 'iterations', {
    label: 'Iterations', min: 50, max: 2000, step: 1,
  }).on('change', pushPreset);

  pgFractal.addBinding(fractalProxy, 'bailout', {
    label: 'Bailout', min: 256, max: 4096, step: 1,
  }).on('change', pushPreset);

  const juliaFolder = pgFractal.addFolder({ title: 'Julia Constant', expanded: false });
  juliaFolder.addBinding(juliaCProxy, 'x', {
    label: 'Re', min: -2, max: 2, step: 0.001,
  }).on('change', pushPreset);
  juliaFolder.addBinding(juliaCProxy, 'y', {
    label: 'Im', min: -2, max: 2, step: 0.001,
  }).on('change', pushPreset);

  pgFractal.addButton({ title: 'Reset to Defaults' }).on('click', () => {
    const reset = structuredClone(DEFAULT_PRESET);
    syncFromPreset(reset);
    runtimeProxy.previewSsaa = DEFAULT_RUNTIME.previewSsaa;
    pane.refresh();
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
  });

  // ---- View ----
  pgView.addBinding(viewProxy, 'logZoom', {
    label: 'Zoom (log₁₀)', min: -2, max: 6, step: 0.01,
  }).on('change', pushPreset);

  const centerFolder = pgView.addFolder({ title: 'Center' });
  centerFolder.addBinding(centerProxy, 'x', {
    label: 'Real', min: -3, max: 3, step: 0.0001,
  }).on('change', pushPreset);
  centerFolder.addBinding(centerProxy, 'y', {
    label: 'Imag', min: -3, max: 3, step: 0.0001,
  }).on('change', pushPreset);

  pgView.addBinding(viewProxy, 'rotation', {
    label: 'Rotation', min: 0, max: Math.PI * 2, step: 0.01,
  }).on('change', pushPreset);

  // ---- Color ----
  const paletteOptions = Object.fromEntries(
    Object.keys(PALETTES).map(k => [k, k]),
  ) as Record<string, FractalPreset['color']['palette']>;

  pgColor.addBinding(colorProxy, 'palette', {
    label: 'Palette', options: paletteOptions,
  }).on('change', pushPreset);

  pgColor.addBinding(colorProxy, 'mode', {
    label: 'Mode',
    options: { 'Smooth Iter': 'smoothIter', 'Distance Est.': 'distanceEstimate' } as Record<string, UIColorMode>,
  }).on('change', pushPreset);

  pgColor.addBinding(colorProxy, 'gradientOffset', {
    label: 'Offset', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  pgColor.addBinding(colorProxy, 'gradientScale', {
    label: 'Scale', min: 0.1, max: 5, step: 0.01,
  }).on('change', pushPreset);

  pgColor.addBinding(colorProxy, 'contrast', {
    label: 'Contrast', min: 0.5, max: 3, step: 0.01,
  }).on('change', pushPreset);

  pgColor.addBinding(colorProxy, 'brightness', {
    label: 'Brightness', min: 0.1, max: 3, step: 0.01,
  }).on('change', pushPreset);

  pgColor.addBinding(colorProxy, 'gamma', {
    label: 'Gamma', min: 0.5, max: 3, step: 0.01,
  }).on('change', pushPreset);

  // ---- Flame ----
  // Palette strip: the flame's palette at full LUT resolution — one cell per
  // FLAME_SWATCH_COUNT (256) entry. Drag-paint across the strip to turn color
  // ranges on/off (ALL ON is the default = identity = untouched flame). OFF
  // cells render dimmed + shrunken; ON cells full-height. On pointer release
  // the genome's xform colors are remapped into the ON regions
  // (biasFlameColors) — same structure, re-biased colors. Biased colors land
  // in the preset (serializable; the flame dirty key restarts accumulation);
  // the selection itself is ephemeral UI state. Base colors are captured per
  // flame identity (seed + palette + affine coefs — colors excluded so our
  // own writes don't re-capture), so painting always recomputes from the
  // flame's original colors, losslessly.
  let flameBase: { key: string; colors: number[] } | null = null;
  const swatchSel: boolean[] = new Array(FLAME_SWATCH_COUNT).fill(true);

  const flameKeyOf = (p: FractalPreset): string =>
    p.flame
      ? `${p.seed}:${p.flame.palette}:${p.flame.xforms.map(x => x.coefs.join(',')).join(';')}`
      : '';

  const flameHint = document.createElement('div');
  flameHint.textContent = 'Generate a flame to edit its colors.';
  flameHint.style.cssText = 'padding:8px 6px;font-size:11px;color:#bbbcc0;';

  const flameWrap  = document.createElement('div');
  flameWrap.style.cssText = 'padding:6px 4px;display:none;';

  const flameLabel = document.createElement('div');
  flameLabel.style.cssText = 'font-size:11px;color:#bbbcc0;margin:0 2px 4px;';

  const flameCount = document.createElement('div');
  flameCount.style.cssText = 'font-size:10px;color:#bbbcc0;margin:3px 2px 0;';

  // 256 flex cells inside one pointer-handled container. Pointer events live
  // on the strip (cell index from x offset), not on the cells — individual
  // cells are ~1px wide at panel width.
  const swatchStrip = document.createElement('div');
  swatchStrip.style.cssText =
    'display:flex;align-items:center;height:26px;margin:0 2px;cursor:crosshair;' +
    'touch-action:none;user-select:none;background:rgba(0,0,0,0.35);border-radius:3px;overflow:hidden;';
  swatchStrip.title = 'Drag to turn colors on/off';

  const swatchCells: HTMLDivElement[] = [];
  for (let i = 0; i < FLAME_SWATCH_COUNT; i++) {
    const cell = document.createElement('div');
    cell.style.cssText = 'flex:1 0 0;height:100%;pointer-events:none;';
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
    flameCount.textContent = `${on}/${FLAME_SWATCH_COUNT} colors on — drag on the strip to tune, all on = original`;
  };

  const applySwatchSelection = (): void => {
    const s = store.get().preset;
    if (s.renderer !== 'flame' || !s.flame || !flameBase) return;
    const colors = biasFlameColors(flameBase.colors, swatchSel);
    updatingFromControls = true;
    store.set({
      preset: {
        ...s,
        flame: {
          ...s.flame,
          xforms: s.flame.xforms.map((xf, i) => ({ ...xf, color: colors[i] })),
        },
      },
    });
    updatingFromControls = false;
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

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.textContent = 'All colors on (original)';
  clearBtn.style.cssText =
    'margin:6px 2px 0;width:calc(100% - 4px);height:20px;font-size:11px;cursor:pointer;border-radius:3px;border:none;';
  clearBtn.addEventListener('click', () => {
    swatchSel.fill(true);
    paintCells();
    applySwatchSelection();
  });

  // Repaint the flame tab from a preset. Cell backgrounds and base colors
  // only refresh when the flame identity changes (pitfall: subscribers fire
  // on every store change — gate the expensive part on what changed).
  const paintFlameUi = (p: FractalPreset): void => {
    const isFlame = p.renderer === 'flame' && !!p.flame;
    flameHint.style.display = isFlame ? 'none' : '';
    flameWrap.style.display = isFlame ? '' : 'none';
    if (!isFlame || !p.flame) return;
    const key = flameKeyOf(p);
    if (!flameBase || flameBase.key !== key) {
      flameBase = { key, colors: p.flame.xforms.map(x => x.color) };
      swatchSel.fill(true);
      flameLabel.textContent = `Palette: ${p.flame.palette}`;
      for (let i = 0; i < FLAME_SWATCH_COUNT; i++) {
        const [r, g, b] = flamePaletteRgb(p.flame.palette, (i + 0.5) / FLAME_SWATCH_COUNT);
        swatchCells[i].style.background = `rgb(${r},${g},${b})`;
      }
      paintCells();
    }
  };

  flameWrap.appendChild(flameLabel);
  flameWrap.appendChild(swatchStrip);
  flameWrap.appendChild(flameCount);
  flameWrap.appendChild(clearBtn);
  pgFlame.element.appendChild(flameHint);
  pgFlame.element.appendChild(flameWrap);
  paintFlameUi(p0);

  // ---- Effects ----
  pgEffects.addBinding(effectsProxy, 'warp', {
    label: 'Warp', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'warpFreq', {
    label: 'Warp Freq', min: 0.5, max: 10, step: 0.1,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'glow', {
    label: 'Glow', min: 0, max: 2, step: 0.01,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'bloomThreshold', {
    label: 'Bloom Thresh', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'bloomIntensity', {
    label: 'Bloom Intensity', min: 0, max: 3, step: 0.01,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'grain', {
    label: 'Grain', min: 0, max: 0.2, step: 0.001,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'vignette', {
    label: 'Vignette', min: 0, max: 1, step: 0.01,
  }).on('change', pushPreset);

  pgEffects.addBinding(effectsProxy, 'tonemap', {
    label: 'Tonemap',
    options: { ACES: 'aces', Reinhard: 'reinhard', None: 'none' } as Record<string, FractalPreset['effects']['tonemap']>,
  }).on('change', pushPreset);

  // ---- Animation ----
  pgAnim.addBinding(animProxy, 'enabled', { label: 'Enabled' })
    .on('change', pushPreset);

  pgAnim.addBinding(animProxy, 'speed', {
    label: 'Speed', min: 0, max: 3, step: 0.01,
  }).on('change', pushPreset);

  pgAnim.addBinding(animProxy, 'drift', {
    label: 'Drift', min: 0, max: 2, step: 0.01,
  }).on('change', pushPreset);

  // ---- Quality ----
  // Preview AA is a RuntimeState field (not preset) — bound via runtimeProxy (B3).
  pgQuality.addBinding(runtimeProxy, 'previewSsaa', {
    label: 'Preview AA',
    options: { '1×': 1, '2×': 2 } as Record<string, number>,
  }).on('change', pushRuntime);

  pgQuality.addBinding(qualProxy, 'exportSsaa', {
    label: 'Export SSAA',
    options: { '1×': 1, '2×': 2, '4×': 4 } as Record<string, number>,
  }).on('change', pushPreset);

  // ---- Export ----
  pgExport.addBinding(expProxy, 'width', {
    label: 'Width', min: 640, max: 3840, step: 1,
  }).on('change', pushPreset);

  pgExport.addBinding(expProxy, 'height', {
    label: 'Height', min: 360, max: 2160, step: 1,
  }).on('change', pushPreset);

  // WebP offered only when the GPU/browser supports it (decision #5).
  const formatOptions: Record<string, FractalPreset['export']['format']> = { PNG: 'png' };
  if (caps?.supportsWebPEncode !== false) formatOptions['WebP'] = 'webp';

  pgExport.addBinding(expProxy, 'format', {
    label: 'Format',
    options: formatOptions,
  }).on('change', pushPreset);

  pgExport.addBinding(expProxy, 'timeSample', {
    label: 'Time Sample', min: 0, max: 60, step: 0.1,
  }).on('change', pushPreset);

  // -------------------------------------------------------------------------
  // Subscribe to store for external changes (future preset load, etc.).
  // Skip when we ourselves caused the change to avoid echo.
  // -------------------------------------------------------------------------
  const unsub = store.subscribe(({ preset, runtime }) => {
    if (updatingFromControls) return;
    if (runtime.isDragging) return;  // skip per-pixel panel refresh during canvas drag
    syncFromPreset(preset);
    paintFlameUi(preset);
    runtimeProxy.previewSsaa = runtime.previewSsaa;
    pane.refresh();
  });

  return (): void => {
    unsub();
    pane.dispose();
  };
}
