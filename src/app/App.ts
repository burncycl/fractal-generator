import type { Renderer } from '../renderer/Renderer.js';
import type { PresetStore, GeneratorSettingsStore, Exporter, Clock, GalleryStore } from './ports.js';
import { SeriesTracker, findMatchingSeriesId } from './gallery.js';
import { isMobileViewport, detectDeviceExportSize } from './viewport.js';
import { zoomAroundAnchor } from './zoomMath.js';
import {
  applyViewAction, dragView, pinchBegin, pinchMove, takesViewKeys, viewActionForKey,
  type PinchState, type Point,
} from './viewNav.js';
import type { FractalPreset, ViewConfig } from './preset.js';
import { DEFAULT_PRESET } from './preset.js';
import { DEFAULT_RUNTIME, computeDragStart, computeDragEnd } from './runtime.js';
import { Store } from './store.js';
import { initControls } from '../ui/controls.js';
import { initPresetPanel } from '../ui/presetPanel.js';
import { initProgressIndicator, type ProgressIndicator } from '../ui/progressIndicator.js';
import { initFamilyCaption } from '../ui/familyCaption.js';
import { initGallery } from '../ui/gallery.js';
import { initViewControls } from '../ui/viewControls.js';
import { randomizeFlamePreset, FLAME_STYLES } from '../flame/randomizeFlame.js';
import { resolveFamilies } from './generatorSettings.js';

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
  private _disposeViewControls:  (() => void) | null = null;
  private _unsubscribeClock:     (() => void) | null = null;

  // Drag-pan & two-finger (pan + pinch-zoom + twist-rotate) state.
  private _dragOrigin: { x: number; y: number; cx: number; cy: number } | null = null;
  private _activePointers = new Map<number, { x: number; y: number }>();
  private _pinch: PinchState | null = null;
  // Ends the preview degradation shortly after the last wheel / key / dial step.
  private _settleTimer: ReturnType<typeof setTimeout> | null = null;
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

    // Restore saved preset if available; on a first-time visit, generate a fresh
    // flame (falling back to DEFAULT_PRESET on rgba8-only devices that cannot run flames).
    // On a first-time mobile visit, default the export size to the phone's native resolution.
    let savedPreset = this.deps.presetStore.load();
    if (!savedPreset) {
      if (caps.colorTargetPrecision !== 'rgba8') {
        const seed = (Math.random() * 0x100000000) >>> 0;
        const allowed = resolveFamilies(this.deps.generatorSettings.load().flameFamilies, FLAME_STYLES);
        savedPreset = randomizeFlamePreset(
          seed,
          allowed.length === FLAME_STYLES.length ? {} : { styles: allowed },
        );
      } else {
        savedPreset = structuredClone(DEFAULT_PRESET);
      }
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

    // Canvas drag / pinch / wheel → pan & zoom + preview degradation (decision #8).
    // Pointer events support both desktop mouse and mobile touch panning/pinching.
    this.canvas.addEventListener('pointerdown',   this._onPointerDown);
    this.canvas.addEventListener('pointermove',   this._onPointerMove);
    this.canvas.addEventListener('pointerup',     this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('wheel',         this._onWheel, { passive: false });
    this.canvas.style.cursor = 'grab';
    // Keyboard: W S / + − zoom, A D / [ ] rotate, arrows pan (viewNav.ts has the key map).
    window.addEventListener('keydown', this._onKeyDown);

    // Control panel + action bar + gallery.
    const seriesTracker = new SeriesTracker();
    // If we resumed a previously saved preset across a page reload, reconnect it to
    // its existing gallery series (unless the user generates something new first).
    if (this.deps.gallery && savedPreset.name !== DEFAULT_PRESET.name) {
      const initialId = seriesTracker.current();
      const resumedPreset = savedPreset;
      void this.deps.gallery.list().then(list => {
        if (seriesTracker.current() !== initialId) return;
        const match = findMatchingSeriesId(list, resumedPreset);
        if (match) seriesTracker.resume(match);
      }).catch(() => { /* offline: keep initialId */ });
    }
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
    this._disposeViewControls = initViewControls(this._store, { apply: this._changeView });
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
    this._disposeViewControls?.();
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('pagehide', this._saveSession);
    document.removeEventListener('visibilitychange', this._saveSession);
    this._resizeObserver?.disconnect();
    this.deps.renderer.dispose();
    this.canvas.removeEventListener('pointerdown',   this._onPointerDown);
    this.canvas.removeEventListener('pointermove',   this._onPointerMove);
    this.canvas.removeEventListener('pointerup',     this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    this.canvas.removeEventListener('wheel',         this._onWheel);
    if (this._settleTimer) { clearTimeout(this._settleTimer); this._settleTimer = null; }
  }

  // ---------------------------------------------------------------------------
  // Canvas drag handlers — pan the view + apply preview degradation (decision #8).
  // These are arrow functions so `this` is captured at class-field level.
  // ---------------------------------------------------------------------------

  private _onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }

    const { preset, runtime } = this._store.get();
    if (this._activePointers.size === 1) {
      this._pinch = null;
      this._dragOrigin = {
        x:  e.clientX,
        y:  e.clientY,
        cx: preset.view.center[0],
        cy: preset.view.center[1],
      };
      this.canvas.style.cursor = 'grabbing';
      this._store.set({ runtime: computeDragStart(runtime, preset.fractal.iterations) });
    } else if (this._activePointers.size === 2) {
      // Transition from 1-finger pan to the 2-finger gesture.
      this._dragOrigin = null;
      const [a, b] = this._fingers();
      this._pinch = pinchBegin(preset.view, a, b);
      if (!runtime.isDragging) {
        this._store.set({ runtime: computeDragStart(runtime, preset.fractal.iterations) });
      }
    }
  };

  private _onPointerMove = (e: PointerEvent): void => {
    if (!this._activePointers.has(e.pointerId)) return;
    this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this._pinch && this._activePointers.size >= 2) {
      // Two fingers: the point under their midpoint follows it (pan), their spread
      // zooms, and their twist turns the picture once it is clearly meant (viewNav.ts).
      const [a, b] = this._fingers();
      const rect = this.canvas.getBoundingClientRect();
      const moved = pinchMove(this._pinch, a, b, rect.width, rect.height);
      this._pinch = moved.state;
      const { preset } = this._store.get();
      this._store.set({ preset: { ...preset, view: moved.view } });
      return;
    }

    if (!this._dragOrigin) return;
    const { preset } = this._store.get();
    // Pixel delta → plane delta through the view's zoom *and* rotation (see the
    // fractal.frag coordinate mapping), so the picture follows the pointer whichever
    // way it has been turned.
    const view = dragView(
      { ...preset.view, center: [this._dragOrigin.cx, this._dragOrigin.cy] },
      e.clientX - this._dragOrigin.x,
      e.clientY - this._dragOrigin.y,
      this.canvas.clientHeight,
    );
    this._store.set({ preset: { ...preset, view } });
  };

  private _onPointerUp = (e: PointerEvent): void => {
    if (!this._activePointers.has(e.pointerId)) return;
    this._activePointers.delete(e.pointerId);
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* synthetic events */ }

    if (this._activePointers.size >= 2) {
      // A third finger was down and one of the gesture's two has lifted: start again
      // from the two that are left, or the picture would jump to fit them.
      const [a, b] = this._fingers();
      this._pinch = pinchBegin(this._store.get().preset.view, a, b);
      return;
    }

    if (this._activePointers.size === 1) {
      // One finger remains after pinch — seamlessly resume 1-finger pan without jumping.
      const [rem] = Array.from(this._activePointers.values());
      const { preset } = this._store.get();
      this._pinch = null;
      this._dragOrigin = {
        x:  rem.x,
        y:  rem.y,
        cx: preset.view.center[0],
        cy: preset.view.center[1],
      };
      return;
    }

    if (this._activePointers.size === 0) {
      this._dragOrigin = null;
      this._pinch = null;
      this.canvas.style.cursor = 'grab';
      const { preset, runtime } = this._store.get();
      if (runtime.isDragging) {
        this._store.set({ runtime: computeDragEnd(runtime, preset.fractal.iterations) });
      }
    }
  };

  private _onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * 0.0015);
    this._changeView(view => ({
      ...view,
      ...zoomAroundAnchor({
        center:     view.center,
        zoom:       view.zoom,
        rotation:   view.rotation,
        targetZoom: view.zoom * factor,
        canvasW:    rect.width,
        canvasH:    rect.height,
        anchorX:    e.clientX - rect.left,
        anchorY:    e.clientY - rect.top,
      }),
    }));
  };

  private _onKeyDown = (e: KeyboardEvent): void => {
    // A control that used the key itself (the view dial's arrow keys) has said so.
    if (e.defaultPrevented || e.isComposing) return;
    const action = viewActionForKey(e);
    if (!action) return;
    // Not while About or the Gallery is open, and not from a text box, dropdown or slider.
    if (document.querySelector('dialog[open]')) return;
    if (!takesViewKeys(e.target as { tagName?: string } | null)) return;
    e.preventDefault();
    this._changeView(view => applyViewAction(view, action));
  };

  /**
   * One step of a stepped view change — a wheel notch, a key press, a nudge of the
   * view dial. Same preview degradation as a drag (decision #8), ended shortly
   * after the last step since nothing here says "released".
   */
  private _changeView = (change: (view: ViewConfig) => ViewConfig): void => {
    const { preset, runtime } = this._store.get();
    const view = change(preset.view);
    if (view === preset.view) return;   // e.g. zoom already at its limit
    this._store.set({
      preset:  { ...preset, view },
      runtime: runtime.isDragging ? runtime : computeDragStart(runtime, preset.fractal.iterations),
    });
    if (this._settleTimer) clearTimeout(this._settleTimer);
    this._settleTimer = setTimeout(() => {
      this._settleTimer = null;
      if (this._activePointers.size > 0) return;
      const cur = this._store.get();
      if (cur.runtime.isDragging) {
        this._store.set({ runtime: computeDragEnd(cur.runtime, cur.preset.fractal.iterations) });
      }
    }, 160);
  };

  /** The gesture's two fingers (the first two that are down), in canvas-local CSS pixels. */
  private _fingers(): [Point, Point] {
    const rect = this.canvas.getBoundingClientRect();
    const [a, b] = Array.from(this._activePointers.values());
    return [
      { x: a.x - rect.left, y: a.y - rect.top },
      { x: b.x - rect.left, y: b.y - rect.top },
    ];
  }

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
