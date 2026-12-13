import type { Store } from '../app/store.js';
import type { FractalPreset } from '../app/preset.js';
import type { Exporter, ExportOptions, Clock, GalleryStore } from '../app/ports.js';
import { findMatchingSeriesId, type SeriesTracker } from '../app/gallery.js';
import type { RendererCapabilities } from '../renderer/Renderer.js';
import { ExportSizeError } from '../app/ports.js';
import { loadPreset, serialize } from '../schema/migrations.js';
import { buildFilename } from '../utils/download.js';
import { triggerDownload } from '../app/adapters/fileDownload.js';
import { generateFractalPreset, FRACTAL_STYLES, FRACTAL_STYLE_INFO } from '../randomizer/generateFractal.js';
import { randomizeFlamePreset, FLAME_STYLES, FLAME_STYLE_INFO } from '../flame/randomizeFlame.js';
import type { GeneratorSettingsStore } from '../app/ports.js';
import { resolveFamilies, familiesToStore } from '../app/generatorSettings.js';
import { createFamilyPicker } from './familyPicker.js';
import { isMobileViewport, detectDeviceExportSize, resolutionPresetsFor } from '../app/viewport.js';
import { trackMetric } from '../app/metrics.js';

// Action bar (bottom-right). Three jobs, one group of buttons each:
//   Create  — Generate Fractal / Generate Flame (a new seeded image), each with a
//             family picker. With every family enabled a Generate is random across
//             all of them; narrowing the picker focuses that button. The selection
//             is a generator setting (GeneratorSettingsStore), never image state.
//   Design  — Save Design downloads the current image's full recipe as a .json
//             file; Open Design loads one back, reproducing the image exactly.
//   Image   — size + format (PNG or JPEG) + Download Image.
// There is no separate "save to browser" slot: App resumes the last session's
// design automatically. Calls Exporter / file adapters only — never localStorage
// or gl directly (AD-9).
export type PresetPanelDeps = {
  exporter: Exporter;
  caps: RendererCapabilities;
  clock: Clock;
  generatorSettings: GeneratorSettingsStore;
  gallery?: GalleryStore;
  seriesTracker?: SeriesTracker;
};

const ACTION_BAR_STYLE_ID = 'fg-action-bar-style';
const ACTION_BAR_CSS = `
@keyframes fg-spin { to { transform: rotate(360deg); } }
.fg-spinner {
  flex: none; width: 12px; height: 12px; box-sizing: border-box;
  border: 2px solid rgba(255,255,255,0.35); border-top-color: #fff; border-radius: 50%;
  animation: fg-spin 0.8s linear infinite; will-change: transform;
}
@media (prefers-reduced-motion: reduce) { .fg-spinner { animation: none; } }
@media (max-width: 640px) {
  #action-bar { left: 8px; right: 8px; max-width: none !important; bottom: 8px !important; }
  /* The bar and its two rows span the screen here, but what is in them is
     right-aligned: the empty part on the left must not swallow touches meant for
     the view dial or the picture. */
  #action-bar, #create-row, #export-row { pointer-events: none; }
  #action-bar > [role="status"], #create-row > *, #export-row > * { pointer-events: auto; }
}
`;

function ensureActionBarStyle(): void {
  if (document.getElementById(ACTION_BAR_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = ACTION_BAR_STYLE_ID;
  style.textContent = ACTION_BAR_CSS;
  document.head.appendChild(style);
}

export function initPresetPanel(store: Store, deps: PresetPanelDeps): () => void {
  const { exporter, caps, clock, generatorSettings, gallery, seriesTracker } = deps;
  // -----------------------------------------------------------------------
  // Shared styles
  // -----------------------------------------------------------------------
  const btnStyle: Partial<CSSStyleDeclaration> = {
    padding: '5px 11px', fontSize: '13px', fontFamily: 'system-ui, sans-serif',
    background: 'rgba(0,0,0,0.65)', color: '#fff',
    border: '1px solid rgba(255,255,255,0.25)', borderRadius: '4px',
    cursor: 'pointer',
  };

  function makeBtn(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.title = title;
    Object.assign(btn.style, btnStyle);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function makeSelect(label: string, options: [string, string][]): HTMLSelectElement {
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', label);
    sel.title = label;
    Object.assign(sel.style, btnStyle);
    for (const [text, value] of options) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      sel.appendChild(opt);
    }
    return sel;
  }

  function makeNumInput(label: string, min: number, max: number): HTMLInputElement {
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min  = String(min);
    inp.max  = String(max);
    inp.step = '1';
    inp.setAttribute('aria-label', label);
    Object.assign(inp.style, { ...btnStyle, width: '66px', cursor: 'text' });
    return inp;
  }

  function makeRow(id: string): HTMLDivElement {
    const row = document.createElement('div');
    row.id = id;
    Object.assign(row.style, {
      display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'flex-end',
      flexWrap: 'wrap',
    } satisfies Partial<CSSStyleDeclaration>);
    return row;
  }

  const bar = document.createElement('div');
  bar.id = 'action-bar';
  Object.assign(bar.style, {
    position: 'fixed', bottom: '12px', right: '8px', zIndex: '100',
    display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-end',
    maxWidth: 'calc(100vw - 180px)',
  } satisfies Partial<CSSStyleDeclaration>);

  // -----------------------------------------------------------------------
  // Non-blocking status message (shown above the buttons)
  // -----------------------------------------------------------------------
  ensureActionBarStyle();
  const msgEl = document.createElement('div');
  msgEl.setAttribute('role', 'status');
  msgEl.setAttribute('aria-busy', 'false');
  Object.assign(msgEl.style, {
    maxWidth: '380px', padding: '6px 10px', fontSize: '12px',
    fontFamily: 'system-ui, sans-serif',
    background: 'rgba(180,60,60,0.85)', color: '#fff',
    borderRadius: '4px', display: 'none', alignItems: 'center', gap: '8px',
  } satisfies Partial<CSSStyleDeclaration>);
  const msgSpinner = document.createElement('span');
  msgSpinner.className = 'fg-spinner';
  msgSpinner.setAttribute('aria-hidden', 'true');
  msgSpinner.style.display = 'none';
  const msgText = document.createElement('span');
  msgEl.append(msgSpinner, msgText);

  let msgTimer: ReturnType<typeof setTimeout> | null = null;

  function showMsg(text: string, isError = true): void {
    msgText.textContent = text;
    msgSpinner.style.display = 'none';
    msgEl.setAttribute('aria-busy', 'false');
    msgEl.style.background = isError ? 'rgba(180,60,60,0.85)' : 'rgba(30,120,30,0.85)';
    msgEl.style.display = 'flex';
    if (msgTimer) clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msgEl.style.display = 'none'; }, 5000);
  }

  // A "work in progress" notice: stays up (no timeout) until showMsg replaces it.
  // The spinner is a transform animation, which the browser keeps turning on its
  // compositor even while a long render blocks this page's script.
  function showBusy(text: string): void {
    if (msgTimer) { clearTimeout(msgTimer); msgTimer = null; }
    msgText.textContent = text;
    msgSpinner.style.display = 'inline-block';
    msgEl.setAttribute('aria-busy', 'true');
    msgEl.style.background = 'rgba(24,58,108,0.92)';
    msgEl.style.display = 'flex';
  }

  // Resolves once the browser has presented a frame, so whatever was just written
  // to the DOM is on screen before a blocking job starts. Goes through the Clock
  // port (never requestAnimationFrame directly). Two frames: the first callback
  // runs before that frame is painted, the second after it has been.
  const afterNextPaint = (): Promise<void> => new Promise(resolve => {
    let frames = 0;
    const stop = clock.onFrame(() => {
      if (++frames < 2) return;
      stop();
      resolve();
    });
  });

  // -----------------------------------------------------------------------
  // Create
  // -----------------------------------------------------------------------
  // Flame needs float render targets (rgba32f/rgba16f). On rgba8-only hardware the
  // renderer clears flame scenes to black instead of rendering the wrong backend, so
  // any flame preset (opened or generated) gets an explicit explanation.
  const flameAvailable = caps.colorTargetPrecision !== 'rgba8';

  // Swap the whole preset AND re-init runtime.previewMaxIterations from it, so a
  // freshly opened/generated preset's iteration count is the drag-cap baseline
  // (consistent with the Reset button). previewSsaa is left untouched (B3).
  // The image-export settings (size, format) are the user's, not the design's:
  // generating a new image must not silently reset them.
  const applyPreset = (preset: FractalPreset, keepExport: boolean): void => {
    if (preset.renderer === 'flame' && !flameAvailable) {
      showMsg('This device lacks float render-target support (rgba8 only); flame presets cannot be rendered.');
    }
    const { runtime, preset: current } = store.get();
    store.set({
      preset: keepExport ? { ...preset, export: current.export } : preset,
      runtime: { ...runtime, previewMaxIterations: preset.fractal.iterations },
    });
  };

  const newSeed = (): number => (Math.random() * 0x100000000) >>> 0;

  // Generator settings: which families each Generate button may draw from.
  // Restored from the settings store; saved whenever a picker changes.
  let settings = generatorSettings.load();

  // A Generate button is usable only while its picker has at least one family
  // (and, for flames, the device can render them). Greyed out otherwise, with the
  // reason as its tooltip.
  const syncGenerate = (
    btn: HTMLButtonElement,
    state: { unavailable?: string; noFamilies: boolean; ready: string; noun: string },
  ): void => {
    const off = state.unavailable !== undefined || state.noFamilies;
    btn.disabled = off;
    btn.style.opacity = off ? '0.45' : '1';
    btn.style.cursor = off ? 'not-allowed' : 'pointer';
    btn.title = state.unavailable
      ?? (state.noFamilies
        ? `Choose at least one ${state.noun} family (menu on the right) to generate`
        : state.ready);
  };

  const btnGenerateFractal = makeBtn(
    'Generate Fractal',
    '',
    () => {
      const styles = fractalPicker.selected();
      if (styles.length === 0) return;
      seriesTracker?.startNew();
      trackMetric('generate_fractal');
      applyPreset(generateFractalPreset(newSeed(), fractalPicker.isAll() ? {} : { styles }), true);
    },
  );

  const syncFractalButton = (): void => syncGenerate(btnGenerateFractal, {
    noFamilies: fractalPicker.selected().length === 0,
    ready: 'Create a new Mandelbrot or Julia image from the families chosen beside this button',
    noun: 'fractal',
  });

  const fractalPicker = createFamilyPicker({
    noun: 'Fractal',
    families: FRACTAL_STYLES.map(id => ({ id, ...FRACTAL_STYLE_INFO[id] })),
    initial: resolveFamilies(settings.fractalFamilies, FRACTAL_STYLES),
    onChange: selected => {
      syncFractalButton();
      if (selected.length === 0) return;   // not stored — see the flame picker below
      settings = { ...settings, fractalFamilies: familiesToStore(selected, FRACTAL_STYLES) };
      generatorSettings.save(settings);
    },
  });
  syncFractalButton();

  const btnGenerateFlame = makeBtn(
    'Generate Flame',
    '',
    () => {
      if (!flameAvailable) {
        showMsg('Flame rendering needs float render targets (rgba16f/rgba32f); this device supports rgba8 only.');
        return;
      }
      const styles = flamePicker.selected();
      if (styles.length === 0) return;
      seriesTracker?.startNew();
      trackMetric('generate_flame');
      // Every family enabled = the generator's own draw; otherwise only the chosen ones.
      applyPreset(randomizeFlamePreset(newSeed(), flamePicker.isAll() ? {} : { styles }), true);
    },
  );

  const syncFlameButton = (): void => syncGenerate(btnGenerateFlame, {
    ...(flameAvailable ? {} : { unavailable: 'Unavailable: device lacks float render-target support (rgba8 only)' }),
    noFamilies: flamePicker.selected().length === 0,
    ready: 'Create a new fractal flame from the families chosen beside this button',
    noun: 'flame',
  });

  const flamePicker = createFamilyPicker({
    noun: 'Flame',
    families: FLAME_STYLES.map(id => ({ id, ...FLAME_STYLE_INFO[id] })),
    initial: resolveFamilies(settings.flameFamilies, FLAME_STYLES),
    onChange: selected => {
      syncFlameButton();
      // An empty selection is a passing state, not a preference: it is not
      // stored, so a reload comes back on the last usable selection.
      if (selected.length === 0) return;
      settings = { ...settings, flameFamilies: familiesToStore(selected, FLAME_STYLES) };
      generatorSettings.save(settings);
    },
  });
  syncFlameButton();

  for (const b of [btnGenerateFractal, btnGenerateFlame]) {
    b.style.fontWeight = '600';
    b.style.borderColor = 'rgba(127,212,255,0.7)';
  }

  // Each Generate button sits with its own family picker, on its right, as one unit:
  // action first, then its setting.
  const pair = (id: string, ...children: HTMLElement[]): HTMLSpanElement => {
    const el = document.createElement('span');
    el.id = id;
    Object.assign(el.style, { display: 'inline-flex', gap: '3px', alignItems: 'center' } satisfies Partial<CSSStyleDeclaration>);
    el.append(...children);
    return el;
  };

  const createRow = makeRow('create-row');
  createRow.append(
    pair('generate-fractal', btnGenerateFractal, fractalPicker.element),
    pair('generate-flame', btnGenerateFlame, flamePicker.element),
  );

  // -----------------------------------------------------------------------
  // Design file (.json) — the exact, re-openable recipe of the current image
  // -----------------------------------------------------------------------
  const btnSaveDesign = makeBtn(
    'Save Design',
    'Download this image\'s settings as a .json file. Open Design loads it back exactly.',
    () => {
      const preset = store.get().preset;
      const jsonBlob = new Blob([serialize(preset)], { type: 'application/json' });
      const date = new Date().toISOString().slice(0, 10);
      triggerDownload(jsonBlob, buildFilename(preset, 'json', date));
      trackMetric('download_design');
      if (gallery && seriesTracker) {
        void gallery.submit(seriesTracker.current(), preset);
      }
    },
  );

  const btnOpenDesign = makeBtn(
    'Open Design',
    'Open a .json design file saved earlier',
    () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (!file) return;
        file.text().then(text => {
          try {
            const loaded = loadPreset(JSON.parse(text) as unknown);
            const fallbackId = seriesTracker?.startNew();
            applyPreset(loaded, false);
            // If this local design already belongs to a gallery series, resume that
            // series so subsequent downloads continue it (unless the user generated
            // something else before the lookup finishes).
            if (gallery && seriesTracker && fallbackId) {
              void gallery.list().then(list => {
                if (seriesTracker.current() !== fallbackId) return;
                const match = findMatchingSeriesId(list, loaded);
                if (match) seriesTracker.resume(match);
              }).catch(() => { /* offline: keep fallbackId */ });
            }
          } catch (e) {
            // Non-blocking error message; current preset is left unchanged (Phase 6).
            const msg = e instanceof Error ? e.message : String(e);
            showMsg(`Could not open design: ${msg}`);
          }
        }).catch(() => showMsg('Could not read file.'));
      });
      input.click();
    },
  );

  // -----------------------------------------------------------------------
  // Image download
  // -----------------------------------------------------------------------
  // Resolution presets + a Custom option. Size/format are backed by
  // preset.export.* (single source of truth); this row and the panel's "Export"
  // folder both edit it through the store and stay in sync (Phase 9, custom flow).
  const coarsePointer = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  const mobile = isMobileViewport(window.innerWidth, window.innerHeight, coarsePointer);
  const deviceSize = mobile
    ? detectDeviceExportSize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1)
    : undefined;
  const resPresets: [string, string][] = resolutionPresetsFor(mobile, deviceSize);
  const selRes = makeSelect('Image size', resPresets);

  // Custom width/height inputs — shown only when "Custom…" is selected.
  const inpW = makeNumInput('Image width', 1, 3840);
  const inpH = makeNumInput('Image height', 1, 3840);
  const customWrap = document.createElement('span');
  Object.assign(customWrap.style, {
    display: 'none', gap: '4px', alignItems: 'center',
  } satisfies Partial<CSSStyleDeclaration>);
  const timesEl = document.createElement('span');
  timesEl.textContent = '×';
  timesEl.style.color = '#ddd';
  customWrap.append(inpW, timesEl, inpH);

  const selFmt = makeSelect('Image format', [['PNG', 'png'], ['JPEG', 'jpeg']]);

  // ---- size/format wiring (writes preset.export.*) ----
  let updatingFromPanel = false;
  const setExport = (patch: Partial<FractalPreset['export']>): void => {
    const { preset } = store.get();
    updatingFromPanel = true;
    store.set({ preset: { ...preset, export: { ...preset.export, ...patch } } });
    updatingFromPanel = false;
  };

  const resKey = (w: number, h: number): string => {
    const key = `${w}x${h}`;
    return resPresets.some(([, v]) => v === key) ? key : 'custom';
  };

  // Reflect the current preset.export into this row's controls.
  const syncRow = (): void => {
    const ex = store.get().preset.export;
    const key = resKey(ex.width, ex.height);
    selRes.value = key;
    customWrap.style.display = key === 'custom' ? 'flex' : 'none';
    inpW.value = String(ex.width);
    inpH.value = String(ex.height);
    selFmt.value = ex.format;
  };

  selRes.addEventListener('change', () => {
    if (selRes.value === 'custom') {
      customWrap.style.display = 'flex';
      return;  // keep current preset.export dims; user edits via the inputs
    }
    customWrap.style.display = 'none';
    const [w, h] = selRes.value.split('x').map(n => parseInt(n, 10));
    setExport({ width: w, height: h });
  });

  const onCustomInput = (): void => {
    const w = parseInt(inpW.value, 10);
    const h = parseInt(inpH.value, 10);
    if (Number.isFinite(w) && Number.isFinite(h) && w >= 1 && h >= 1) {
      setExport({ width: w, height: h });
    }
  };
  inpW.addEventListener('input', onCustomInput);
  inpH.addEventListener('input', onCustomInput);

  selFmt.addEventListener('change', () => {
    setExport({ format: selFmt.value as FractalPreset['export']['format'] });
  });

  syncRow();

  let exporting = false;

  const btnDownloadImage = makeBtn(
    'Download Image',
    'Render at the chosen size and download it',
    async () => {
      if (exporting) return;
      exporting = true;
      btnDownloadImage.textContent = 'Rendering…';
      btnDownloadImage.style.opacity = '0.6';

      try {
        const { preset } = store.get();
        const fmt = preset.export.format;

        // Rendering a full-size image blocks the page until it is done. Say so
        // first, and let that reach the screen, or the wait looks like a hang.
        showBusy(
          `Rendering ${preset.export.width}×${preset.export.height} ${fmt === 'jpeg' ? 'JPEG' : 'PNG'} — ` +
          'this can take a few moments. Your download starts as soon as it is ready.',
        );
        await afterNextPaint();

        const options: ExportOptions = {
          width:      preset.export.width,
          height:     preset.export.height,
          ssaa:       preset.quality.exportSsaa,
          format:     fmt,
          timeSample: preset.export.timeSample,
        };

        const blob = await exporter.export(preset, options);
        const date = new Date().toISOString().slice(0, 10);
        const actualFmt: 'png' | 'jpeg' = blob.type === 'image/jpeg' ? 'jpeg' : 'png';

        const filename = buildFilename(preset, actualFmt, date);
        triggerDownload(blob, filename);
        trackMetric(actualFmt === 'jpeg' ? 'download_jpeg' : 'download_png');
        if (gallery && seriesTracker) {
          void gallery.submit(seriesTracker.current(), preset);
        }
        showMsg(
          actualFmt !== fmt
            ? `JPEG encoding unavailable — saved as PNG instead: ${filename}`
            : `Download started: ${filename}`,
          false,
        );
      } catch (e) {
        const msg = e instanceof ExportSizeError
          ? e.message
          : (e instanceof Error ? `Download failed: ${e.message}` : 'Download failed.');
        showMsg(msg);
      } finally {
        exporting = false;
        btnDownloadImage.textContent = 'Download Image';
        btnDownloadImage.style.opacity = '1';
      }
    },
  );

  const divider = document.createElement('span');
  Object.assign(divider.style, {
    width: '1px', alignSelf: 'stretch', background: 'rgba(255,255,255,0.25)', margin: '0 2px',
  } satisfies Partial<CSSStyleDeclaration>);

  const fileRow = makeRow('export-row');
  fileRow.append(btnOpenDesign, btnSaveDesign, divider, selRes, customWrap, selFmt, btnDownloadImage);

  bar.append(msgEl, createRow, fileRow);
  document.body.appendChild(bar);

  // Reflect external preset.export edits (e.g. the panel's "Export" folder) into this row.
  const unsub = store.subscribe(({ runtime }) => {
    if (updatingFromPanel || runtime.isDragging) return;
    syncRow();
  });

  return () => {
    unsub();
    flamePicker.dispose();
    fractalPicker.dispose();
    bar.remove();
    if (msgTimer) clearTimeout(msgTimer);
  };
}
