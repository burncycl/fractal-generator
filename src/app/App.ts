import type { Renderer } from '../renderer/Renderer.js';
import type { PresetStore, GeneratorSettingsStore, Exporter, Clock, GalleryStore } from './ports.js';
import { SeriesTracker } from './gallery.js';
import { isMobileViewport, detectDeviceExportSize } from './viewport.js';
import type { FractalPreset } from './preset.js';
import { DEFAULT_PRESET } from './preset.js';
import { DEFAULT_RUNTIME, computeDragStart, computeDragEnd } from './runtime.js';
import { Store } from './store.js';
import { initControls } from '../ui/controls.js';
import { initPresetPanel } from '../ui/presetPanel.js';
import { initProgressIndicator, type ProgressIndicator } from '../ui/progressIndicator.js';
import { initFamilyCaption } from '../ui/familyCaption.js';
import { initGallery } from '../ui/gallery.js';

// Fixed dimensions for the test-only __renderToPng hook (golden harness).
const GOLDEN_W = 400;
const GOLDEN_H = 300;

// App — application layer (AD-9).
// Orchestrates Renderer / PresetStore / Exporter / Clock ports.
// Never touches gl, localStorage, canvas context, or requestAnimationFrame directly.
export class App {
  private _store!: Store;
  private _disposeControls:      (() => void) | null = null;
  private _disposePresetPanel:   (() => void) | null = null;
  private _progressIndicator:    ProgressIndicator | null = null;
  private _disposeFamilyCaption: (() => void) | null = null;
  private _disposeGallery:       (() => void) | null = null;
  private _unsubscribeClock:     (() => void) | null = null;

  // Drag-pan state: origin position + complex-plane center at drag start.
  private _dragOrigin: { x: number; y: number; cx: number; cy: number } | null = null;
  private _resizeObserver: ResizeObserver | null = null;

  private _lastFpsSample = 0;
  private _frameCount    = 0;
  private _simTime       = 0;   // animation clock (seconds); never persisted (G4)

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly deps: {
      renderer: Renderer;
      presetStore: PresetStore;
      generatorSettings: GeneratorSettingsStore;
      exporter: Exporter;
      clock: Clock;
      gallery?: GalleryStore;
    },
  ) {}

  async init(): Promise<void> {
    const { renderer, clock } = this.deps;

    await renderer.init();

    const caps = renderer.getCapabilities();

    // Restore saved preset if available; fall back to DEFAULT_PRESET.
    // On a first-time mobile visit, default the export size to the phone's native resolution.
    let savedPreset = this.deps.presetStore.load();
    if (!savedPreset) {
      savedPreset = structuredClone(DEFAULT_PRESET);
      const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
      if (isMobileViewport(window.innerWidth, window.innerHeight, coarse)) {
        const size = detectDeviceExportSize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
        savedPreset.export = { ...savedPreset.export, width: size.width, height: size.height };
      }
    }

    // Create the single store for this session.
    this._store = new Store({
      preset:  savedPreset,
      runtime: {
        ...DEFAULT_RUNTIME,
        backend: renderer.backend,
        previewMaxIterations: savedPreset.fractal.iterations,
      },
    });

    // Non-fatal reduced-precision path: show a dismissible banner (G6, AD-8).
    if (caps.colorTargetPrecision === 'rgba8') {
      this._showQualityNote();
    }

    this._resizeTo(this.canvas.clientWidth, this.canvas.clientHeight);

    // Watch for DOM size changes.
    this._resizeObserver = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { inlineSize: w, blockSize: h } = entry.contentBoxSize[0];
        this._resizeTo(Math.round(w), Math.round(h));
      }
    });
    this._resizeObserver.observe(this.canvas);

    // Canvas drag → pan + preview degradation (decision #8).
    // Pointer events support both desktop mouse and mobile touch panning.
    this.canvas.addEventListener('pointerdown',   this._onPointerDown);
    this.canvas.addEventListener('pointermove',   this._onPointerMove);
    this.canvas.addEventListener('pointerup',     this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.style.cursor = 'grab';

    // Control panel + action bar + gallery.
    const seriesTracker = new SeriesTracker();
    this._disposeControls    = initControls(this._store);
    this._disposePresetPanel = initPresetPanel(this._store, {
      exporter: this.deps.exporter, caps, clock,
      generatorSettings: this.deps.generatorSettings,
      gallery: this.deps.gallery,
      seriesTracker,
    });
    if (this.deps.gallery) {
      this._disposeGallery = initGallery(this._store, {
        gallery: this.deps.gallery, renderer, caps, clock, seriesTracker,
      });
    }

    // Resume-where-you-left-off: the current design is saved through the
    // PresetStore port when the page is hidden or closed (there is no manual
    // "save to browser" button). Not on every store change — that fires per
    // drag mousemove.
    window.addEventListener('pagehide', this._saveSession);
    document.addEventListener('visibilitychange', this._saveSession);
    this._progressIndicator  = initProgressIndicator();
    this._disposeFamilyCaption = initFamilyCaption(this._store);

    // Test-only hook for the golden harness: renders at fixed size and PNG-encodes.
    // Exposed only in dev builds; Playwright runs against `npm run dev` (import.meta.env.DEV = true).
    if (import.meta.env.DEV) {
      const renderSized = async (preset: FractalPreset, w: number, h: number, ssaa = 1) => {
        const buf = await renderer.renderToBuffer(preset, {
          width: w, height: h, ssaa, format: 'png', timeSample: 0,
        });
        const oc  = new OffscreenCanvas(buf.width, buf.height);
        const ctx = oc.getContext('2d')!;
        const id  = new ImageData(buf.width, buf.height);
        id.data.set(buf.data);
        ctx.putImageData(id, 0, 0);
        const blob = await oc.convertToBlob({ type: 'image/png' });
        return new Uint8Array(await blob.arrayBuffer());
      };
      const win = window as Window & {
        __renderToPng?:      (preset: FractalPreset) => Promise<Uint8Array>;
        __renderToPngSized?: (preset: FractalPreset, w: number, h: number, ssaa?: number) => Promise<Uint8Array>;
      };
      win.__renderToPng      = (preset) => renderSized(preset, GOLDEN_W, GOLDEN_H, 1);
      // Arbitrary-size variant for visual QA scripts (never used by golden tests).
      win.__renderToPngSized = renderSized;
    }

    // Start the frame loop via the injected Clock.
    this._lastFpsSample = clock.now();
    this._unsubscribeClock = clock.onFrame(dt => this._onFrame(dt));
  }

  dispose(): void {
    this._unsubscribeClock?.();
    this._disposeControls?.();
    this._disposePresetPanel?.();
    this._progressIndicator?.dispose();
    this._disposeFamilyCaption?.();
    this._disposeGallery?.();
    window.removeEventListener('pagehide', this._saveSession);
    document.removeEventListener('visibilitychange', this._saveSession);
    this._resizeObserver?.disconnect();
    this.deps.renderer.dispose();
    this.canvas.removeEventListener('pointerdown',   this._onPointerDown);
    this.canvas.removeEventListener('pointermove',   this._onPointerMove);
    this.canvas.removeEventListener('pointerup',     this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
  }

  // ---------------------------------------------------------------------------
  // Canvas drag handlers — pan the view + apply preview degradation (decision #8).
  // These are arrow functions so `this` is captured at class-field level.
  // ---------------------------------------------------------------------------

  private _onPointerDown = (e: PointerEvent): void => {
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { preset, runtime } = this._store.get();
    this._dragOrigin = {
      x:  e.clientX,
      y:  e.clientY,
      cx: preset.view.center[0],
      cy: preset.view.center[1],
    };
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    this.canvas.style.cursor = 'grabbing';
    this._store.set({ runtime: computeDragStart(runtime, preset.fractal.iterations) });
  };

  private _onPointerMove = (e: PointerEvent): void => {
    if (!this._dragOrigin || !e.isPrimary) return;
    const { preset } = this._store.get();
    const H    = Math.max(this.canvas.clientHeight, 1);
    const zoom = preset.view.zoom;
    // Map pixel delta → complex-plane delta (see fractal.frag coordinate mapping).
    // Drag right → center.x decreases (content follows finger).
    // Drag down  → center.y increases (CSS Y is inverted vs GL Y).
    const newCenter: [number, number] = [
      this._dragOrigin.cx - (2 * (e.clientX - this._dragOrigin.x)) / (H * zoom),
      this._dragOrigin.cy + (2 * (e.clientY - this._dragOrigin.y)) / (H * zoom),
    ];
    this._store.set({
      preset: { ...preset, view: { ...preset.view, center: newCenter } },
    });
  };

  private _onPointerUp = (e: PointerEvent): void => {
    if (!this._dragOrigin || !e.isPrimary) return;
    this._dragOrigin = null;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* synthetic events */ }
    this.canvas.style.cursor = 'grab';
    const { preset, runtime } = this._store.get();
    this._store.set({ runtime: computeDragEnd(runtime, preset.fractal.iterations) });
  };

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private _saveSession = (e: Event): void => {
    // visibilitychange fires both ways; only the "hidden" edge is a save point.
    if (e.type === 'visibilitychange' && document.visibilityState !== 'hidden') return;
    this.deps.presetStore.save(this._store.get().preset);
  };

  private _resizeTo(w: number, h: number): void {
    if (w < 1 || h < 1) return;
    this.deps.renderer.resize(w, h);
  }

  private _onFrame(dt: number): void {
    const { renderer, clock } = this.deps;

    // FPS counter: update once per second.
    this._frameCount++;
    const now = clock.now();
    if (now - this._lastFpsSample >= 1) {
      const fps = Math.round(this._frameCount / (now - this._lastFpsSample));
      this._frameCount    = 0;
      this._lastFpsSample = now;
      const r = this._store.get().runtime;
      if (fps !== r.fps) {
        this._store.set({ runtime: { ...r, fps } });
      }
    }

    // Animation clock (B2): clamp dt so a stalled tab can't jump; advance only when enabled.
    const clampedDt = Math.min(dt, 1 / 30);
    const { preset, runtime } = this._store.get();
    if (preset.animation.enabled) {
      this._simTime += clampedDt * preset.animation.speed;
    }
    // When disabled: _simTime is held (not advanced, not reset — clean freeze, B2).

    renderer.renderFrame(preset, { ...runtime, simTime: this._simTime });

    // Progress is read straight off the port and never enters the Store: it
    // changes almost every frame, and a store write would wake every subscriber.
    this._progressIndicator?.update(renderer.getRenderProgress());
  }

  private _showQualityNote(): void {
    const note = document.createElement('div');
    note.id = 'quality-note';
    note.textContent =
      'Reduced-precision mode: float render targets unavailable; image quality is lowered.';
    Object.assign(note.style, {
      position: 'fixed', bottom: '8px', left: '50%', transform: 'translateX(-50%)',
      background: 'rgba(0,0,0,0.75)', color: '#fff', padding: '6px 14px',
      borderRadius: '4px', fontSize: '13px', zIndex: '999', cursor: 'pointer',
    } satisfies Partial<CSSStyleDeclaration>);
    note.title = 'Click to dismiss';
    note.addEventListener('click', () => note.remove(), { once: true });
    document.body.appendChild(note);
  }
}
