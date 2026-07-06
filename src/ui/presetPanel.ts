import type { Store } from '../app/store.js';
import type { FractalPreset } from '../app/preset.js';
import type { PresetStore, Exporter, ExportOptions } from '../app/ports.js';
import type { RendererCapabilities } from '../renderer/Renderer.js';
import { ExportSizeError } from '../app/ports.js';
import { loadPreset, serialize } from '../schema/migrations.js';
import { buildFilename } from '../utils/download.js';
import { triggerDownload } from '../app/adapters/fileDownload.js';
import { randomizePreset } from '../randomizer/ranges.js';
import { randomizeFlamePreset } from '../flame/randomizeFlame.js';

// Save/Load/Import/Export preset panel + image export controls.
// Calls PresetStore/Exporter/file adapters — never touches localStorage or gl directly (AD-9).
export function initPresetPanel(
  store: Store,
  presetStore: PresetStore,
  exporter: Exporter,
  caps: RendererCapabilities,
): () => void {
  // -----------------------------------------------------------------------
  // Shared styles
  // -----------------------------------------------------------------------
  const btnStyle: Partial<CSSStyleDeclaration> = {
    padding: '4px 10px', fontSize: '12px',
    background: 'rgba(0,0,0,0.65)', color: '#fff',
    border: '1px solid rgba(255,255,255,0.25)', borderRadius: '4px',
    cursor: 'pointer',
  };

  function makeBtn(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.textContent = label;
    Object.assign(btn.style, btnStyle);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function makeSelect(options: [string, string][]): HTMLSelectElement {
    const sel = document.createElement('select');
    Object.assign(sel.style, {
      ...btnStyle,
      cursor: 'pointer',
    });
    for (const [label, value] of options) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      sel.appendChild(opt);
    }
    return sel;
  }

  function makeNumInput(min: number, max: number): HTMLInputElement {
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min  = String(min);
    inp.max  = String(max);
    inp.step = '1';
    Object.assign(inp.style, { ...btnStyle, width: '62px', cursor: 'text' });
    return inp;
  }

  // -----------------------------------------------------------------------
  // Non-blocking status message (shown below the export row)
  // -----------------------------------------------------------------------
  const msgEl = document.createElement('div');
  Object.assign(msgEl.style, {
    position: 'fixed', bottom: '88px', right: '8px',
    maxWidth: '320px', padding: '5px 10px', fontSize: '11px',
    background: 'rgba(180,60,60,0.85)', color: '#fff',
    borderRadius: '4px', zIndex: '100', display: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(msgEl);

  let msgTimer: ReturnType<typeof setTimeout> | null = null;

  function showMsg(text: string, isError = true): void {
    msgEl.textContent = text;
    msgEl.style.background = isError ? 'rgba(180,60,60,0.85)' : 'rgba(30,120,30,0.85)';
    msgEl.style.display = 'block';
    if (msgTimer) clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { msgEl.style.display = 'none'; }, 5000);
  }

  // -----------------------------------------------------------------------
  // Export-image row
  // -----------------------------------------------------------------------
  const exportRow = document.createElement('div');
  exportRow.id = 'export-row';
  Object.assign(exportRow.style, {
    position: 'fixed', bottom: '78px', right: '8px',
    display: 'flex', gap: '6px', alignItems: 'center', zIndex: '100',
  } satisfies Partial<CSSStyleDeclaration>);

  // Resolution presets + a Custom option. Export size/format are backed by
  // preset.export.* (single source of truth); this row and the Tweakpane "Export"
  // tab both edit it through the store and stay in sync (Phase 9, custom flow).
  const resPresets: [string, string][] = [
    ['1920×1080', '1920x1080'],
    ['2560×1440', '2560x1440'],
    ['3840×2160', '3840x2160'],
    ['Custom…',   'custom'],
  ];
  const selRes = makeSelect(resPresets);

  // Custom width/height inputs — shown only when "Custom…" is selected.
  const inpW = makeNumInput(1, 3840);
  const inpH = makeNumInput(1, 2160);
  const customWrap = document.createElement('span');
  Object.assign(customWrap.style, {
    display: 'none', gap: '4px', alignItems: 'center',
  } satisfies Partial<CSSStyleDeclaration>);
  const timesEl = document.createElement('span');
  timesEl.textContent = '×';
  timesEl.style.color = '#ddd';
  customWrap.appendChild(inpW);
  customWrap.appendChild(timesEl);
  customWrap.appendChild(inpH);

  // Format options (WebP only when supported — decision #5)
  const fmtOptions: [string, string][] = [['PNG', 'png']];
  if (caps.supportsWebPEncode) fmtOptions.push(['WebP', 'webp']);
  const selFmt = makeSelect(fmtOptions);

  // ---- export size/format wiring (writes preset.export.*) ----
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
    if (Array.from(selFmt.options).some(o => o.value === ex.format)) {
      selFmt.value = ex.format;
    }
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
    setExport({ format: selFmt.value as 'png' | 'webp' });
  });

  // Initialize control values from the current preset.export.
  syncRow();

  // "Also save preset (.json)" checkbox — session-only UI state, never serialized (G3)
  const cbLabel = document.createElement('label');
  Object.assign(cbLabel.style, {
    fontSize: '11px', color: '#ddd', cursor: 'pointer',
    display: 'flex', gap: '3px', alignItems: 'center',
    background: 'rgba(0,0,0,0.55)', padding: '3px 6px',
    border: '1px solid rgba(255,255,255,0.2)', borderRadius: '4px',
  } satisfies Partial<CSSStyleDeclaration>);
  const cbJson = document.createElement('input');
  cbJson.type    = 'checkbox';
  cbJson.checked = false;
  cbLabel.appendChild(cbJson);
  cbLabel.appendChild(document.createTextNode(' +JSON'));

  let exporting = false;

  const btnExportImg = makeBtn('Export Image', async () => {
    if (exporting) return;
    exporting = true;
    btnExportImg.textContent = 'Exporting…';
    btnExportImg.style.opacity = '0.6';

    try {
      const { preset } = store.get();
      const fmt = preset.export.format;

      const options: ExportOptions = {
        width:      preset.export.width,
        height:     preset.export.height,
        ssaa:       preset.quality.exportSsaa,
        format:     fmt,
        timeSample: preset.export.timeSample,
      };

      const blob = await exporter.export(preset, options);
      const date = new Date().toISOString().slice(0, 10);
      const actualExt: 'png' | 'webp' = blob.type === 'image/webp' ? 'webp' : 'png';

      if (actualExt !== fmt) {
        showMsg('WebP encoding unavailable — saved as PNG instead.', false);
      }

      triggerDownload(blob, buildFilename(preset, actualExt, date));

      // Sidecar JSON — same stem, .json extension (B-R8)
      if (cbJson.checked) {
        const jsonBlob = new Blob([serialize(preset)], { type: 'application/json' });
        triggerDownload(jsonBlob, buildFilename(preset, 'json', date));
      }
    } catch (e) {
      const msg = e instanceof ExportSizeError
        ? e.message
        : (e instanceof Error ? `Export failed: ${e.message}` : 'Export failed.');
      showMsg(msg);
    } finally {
      exporting = false;
      btnExportImg.textContent = 'Export Image';
      btnExportImg.style.opacity = '1';
    }
  });

  exportRow.appendChild(selRes);
  exportRow.appendChild(customWrap);
  exportRow.appendChild(selFmt);
  exportRow.appendChild(cbLabel);
  exportRow.appendChild(btnExportImg);

  // -----------------------------------------------------------------------
  // Preset management row (Save / Load / Import / Export Preset / Randomize)
  // -----------------------------------------------------------------------
  const presetRow = document.createElement('div');
  presetRow.id = 'preset-panel';
  Object.assign(presetRow.style, {
    position: 'fixed', bottom: '48px', right: '8px',
    display: 'flex', gap: '6px', zIndex: '100',
  } satisfies Partial<CSSStyleDeclaration>);

  // Flame needs float render targets (rgba32f/rgba16f). On rgba8-only hardware the
  // renderer clears flame scenes to black instead of rendering the wrong backend, so
  // any flame preset (loaded, imported, or generated) gets an explicit explanation.
  const flameAvailable = caps.colorTargetPrecision !== 'rgba8';

  // Swap the whole preset AND re-init runtime.previewMaxIterations from it, so a
  // freshly loaded/randomized preset's iteration count is the drag-cap baseline
  // (consistent with the Reset button). previewSsaa is left untouched (B3).
  const applyPreset = (preset: FractalPreset): void => {
    if (preset.renderer === 'flame' && !flameAvailable) {
      showMsg('This device lacks float render-target support (rgba8 only); flame presets cannot be rendered.');
    }
    const runtime = store.get().runtime;
    store.set({
      preset,
      runtime: { ...runtime, previewMaxIterations: preset.fractal.iterations },
    });
  };

  const btnSave = makeBtn('Save', () => {
    presetStore.save(store.get().preset);
  });

  const btnLoad = makeBtn('Load', () => {
    const saved = presetStore.load();
    if (saved) applyPreset(saved);
  });

  const btnImport = makeBtn('Import', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      file.text().then(text => {
        try {
          const parsed = loadPreset(JSON.parse(text) as unknown);
          applyPreset(parsed);
        } catch (e) {
          // Non-blocking error message; current preset is left unchanged (Phase 6).
          const msg = e instanceof Error ? e.message : String(e);
          showMsg(`Failed to load preset: ${msg}`);
        }
      }).catch(() => showMsg('Could not read file.'));
    });
    input.click();
  });

  // Exports the preset JSON (not an image) — uses triggerDownload (AD-9, B-R7)
  const btnExportPreset = makeBtn('Export Preset', () => {
    const preset = store.get().preset;
    const jsonBlob = new Blob([serialize(preset)], { type: 'application/json' });
    const date = new Date().toISOString().slice(0, 10);
    triggerDownload(jsonBlob, buildFilename(preset, 'json', date));
  });

  const btnRandomize = makeBtn('Randomize', () => {
    const newSeed = (Math.random() * 0x100000000) >>> 0;
    const randomized = randomizePreset(newSeed);
    applyPreset(randomized);
  });

  const btnGenerateFlame = makeBtn('Generate Flame', () => {
    if (!flameAvailable) {
      showMsg('Flame rendering needs float render targets (rgba16f/rgba32f); this device supports rgba8 only.');
      return;
    }
    const newSeed = (Math.random() * 0x100000000) >>> 0;
    applyPreset(randomizeFlamePreset(newSeed));
  });
  if (!flameAvailable) {
    btnGenerateFlame.disabled = true;
    btnGenerateFlame.style.opacity = '0.5';
    btnGenerateFlame.style.cursor = 'not-allowed';
    btnGenerateFlame.title = 'Unavailable: device lacks float render-target support (rgba8 only)';
  }

  presetRow.appendChild(btnSave);
  presetRow.appendChild(btnLoad);
  presetRow.appendChild(btnImport);
  presetRow.appendChild(btnExportPreset);
  presetRow.appendChild(btnRandomize);
  presetRow.appendChild(btnGenerateFlame);

  document.body.appendChild(exportRow);
  document.body.appendChild(presetRow);

  // Reflect external preset.export edits (e.g. the Tweakpane "Export" tab) into this row.
  const unsub = store.subscribe(({ runtime }) => {
    if (updatingFromPanel || runtime.isDragging) return;
    syncRow();
  });

  return () => {
    unsub();
    exportRow.remove();
    presetRow.remove();
    msgEl.remove();
    if (msgTimer) clearTimeout(msgTimer);
  };
}
