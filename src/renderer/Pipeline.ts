import type { FractalPreset } from '../app/preset.js';
import type { RuntimeState } from '../app/runtime.js';
import type { RendererCapabilities, RenderProgress } from './Renderer.js';
import { flameProgress, RENDER_DONE } from './renderProgress.js';
import { RenderTarget, selectRTPrecision, selectRTFilter } from './RenderTarget.js';
import { FractalPass } from './passes/FractalPass.js';
import { BloomPrefilterPass } from './passes/BloomPrefilterPass.js';
import { BloomBlurPass } from './passes/BloomBlurPass.js';
import { GradePass } from './passes/GradePass.js';
import { PresentPass } from './passes/PresentPass.js';
import { FlamePass } from './passes/FlamePass.js';
import { FlameDePass, deRadiusOf } from './passes/FlameDePass.js';
import { FlameTonemapPass } from './passes/FlameTonemapPass.js';
import { createChaosIterator } from '../flame/chaosGame.js';
import { computeFlameKey, computeFractalKey } from '../utils/hash.js';
import { FRACTAL_AA_JITTER, FRACTAL_AA_SAMPLES } from './fractalAa.js';
import { FLAME_REF_WIDTH, FLAME_REF_HEIGHT } from '../flame/tonemapConstants.js';

// Batch size (samples/frame) and drag-degradation factor for progressive accumulation.
// 250k/frame converges a 50M budget in ~3.5s at 60fps; the CPU cost only applies
// while accumulation is still running.
const FLAME_BATCH_SIZE  = 250_000;
const FLAME_DRAG_FACTOR = 0.05;
// genome.sampleBudget is calibrated for a 1080p-class canvas. The interactive
// target scales with the actual canvas pixel count so samples-per-pixel — which
// is what drives DE kernel width (sharpness) and speckle — stays constant across
// window sizes. Capped at 4× budget: a devicePixelRatio-2 1080p canvas is 4×
// the reference pixel count, and the old 2× cap silently halved spp there —
// the direct cause of the residual speckle/blob look (paste-nexus 871–873).
const FLAME_REF_PIXELS  = FLAME_REF_WIDTH * FLAME_REF_HEIGHT;
const FLAME_TARGET_MAX  = 4.0;
// After the target is reached the accumulator keeps refining in small batches
// up to REFINE_FACTOR × target. The tonemap normalises by spp and the DE kernel
// shrinks as density rises, so the image sharpens progressively toward the
// flam3/Apophysis reference quality (hundreds of spp) instead of freezing at
// ~24 spp. Bounded so an idle tab does not burn CPU forever.
const FLAME_REFINE_FACTOR = 8;
// Frames between density-estimation refreshes while the histogram is still
// changing: tighter during the initial convergence (the image is visibly
// forming), looser during idle refinement (changes are subtle).
const FLAME_DE_INTERVAL_CONVERGE = 2;
const FLAME_DE_INTERVAL_REFINE   = 6;
// Export batch size: bounds peak memory to ~12 MB of sample data per chunk.
// A one-shot iterate(sampleBudget) at the 30M default would allocate ~360 MB —
// a tab-freeze/OOM risk. Batch-concat is byte-identical to one-shot (chaosGame
// contract), and sequential draws preserve additive-blend order, so exports are
// pixel-identical to the single-allocation path.
const FLAME_EXPORT_BATCH = 1_000_000;
// Export budget scales with output pixels (floored at 1× so ≤1080p renders —
// including the 400×300 goldens — are byte-identical to the unscaled path).
// Without this a 4K export got ~6 spp: *less* quality than the live view.
// Capped at 8× to bound export wall-clock on 4K+SSAA outputs.
const FLAME_EXPORT_MAX  = 8.0;

// Pipeline — fixed pass order per spec §Pipeline:
//   FractalPass → BloomPrefilterPass → BloomBlurPass → GradePass → PresentPass
// When preset.renderer === 'flame':
//   FlamePass → FlameDePass → FlameTonemapPass → (same bloom/grade/present)
// Manages render target lifetimes and recreates them when the effective render size changes.
export class Pipeline {
  private readonly _fractalPass:  FractalPass;
  private readonly _prefilterPass: BloomPrefilterPass;
  private readonly _blurPass:     BloomBlurPass;
  private readonly _gradePass:    GradePass;
  private readonly _presentPass:  PresentPass;

  // Flame passes — null when precision is rgba8 (no float RT support)
  private readonly _flamePass:    FlamePass    | null;
  private readonly _dePass:       FlameDePass  | null;
  private readonly _tonemapPass:  FlameTonemapPass | null;

  private readonly _precision: 'rgba32f' | 'rgba16f' | 'rgba8';
  private readonly _filter: 'linear' | 'nearest';

  // Active render targets — null until first frame / after resize
  private _rtScene:     RenderTarget | null = null;
  // Ping-pong partner for progressive escape-time AA (float RT only; null on rgba8)
  private _rtScenePrev: RenderTarget | null = null;
  private _rtBright:    RenderTarget | null = null;
  private _rtBloomA: RenderTarget | null = null;
  private _rtBloomB: RenderTarget | null = null;
  private _rtGraded: RenderTarget | null = null;
  // Float histogram accumulator (rgba32f or rgba16f; null for rgba8 or before first frame)
  private _rtAccum:  RenderTarget | null = null;
  // Density-estimation output (same precision as RT_accum; tonemap input when DE is on)
  private _rtAccumDe: RenderTarget | null = null;

  private _effectiveW = 0;
  private _effectiveH = 0;

  // Renderer-private flame accumulation state (spec: Layer ownership contract, Phase 6)
  private _flameIterator: { nextBatch(n: number): Float32Array } | null = null;
  private _flameAccumCount = 0;
  // FNV-1a over renderer+seed+flame+view; '' forces reset on first flame frame.
  private _flameDirtyKey = '';
  // Sample count RT_accumDE was last computed at (−1 = no valid DE cache), and
  // frames rendered since — see the DE cache note in render().
  private _flameDeCount = -1;
  private _flameFramesSinceDe = 0;
  // Renderer-private escape-time progressive AA state (never in RuntimeState/port).
  private _fractalAccumCount = 0;
  private _fractalDirtyKey = '';
  // Coarse progress of the last interactive frame (phase + fraction only). The
  // one thing derived from the counters above that leaves the renderer.
  private _progress: RenderProgress = RENDER_DONE;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    caps: RendererCapabilities,
  ) {
    this._precision = selectRTPrecision(caps);
    this._filter    = selectRTFilter(this._precision, caps);

    this._fractalPass  = new FractalPass(gl);
    this._prefilterPass = new BloomPrefilterPass(gl);
    this._blurPass     = new BloomBlurPass(gl);
    this._gradePass    = new GradePass(gl);
    this._presentPass  = new PresentPass(gl);

    // Flame passes require float render-target support (rgba32f or rgba16f).
    if (this._precision !== 'rgba8') {
      this._flamePass   = new FlamePass(gl);
      this._dePass      = new FlameDePass(gl);
      this._tonemapPass = new FlameTonemapPass(gl);
    } else {
      this._flamePass   = null;
      this._dePass      = null;
      this._tonemapPass = null;
    }
  }

  // renderOffscreen() — runs the full pipeline into caller-supplied RTs (used by renderToBuffer).
  // Ignores all preview/drag state; uses full iterations and bloom always on.
  renderOffscreen(
    preset: FractalPreset,
    rts: { scene: RenderTarget; bright: RenderTarget; bloomA: RenderTarget; bloomB: RenderTarget; graded: RenderTarget },
    output: RenderTarget,
    outW: number,
    outH: number,
  ): void {
    const { scene, bright, bloomA, bloomB, graded } = rts;
    // Full-quality runtime: no drag, no preview degradation, bloom on.
    // simTime = export.timeSample so animation is frozen at the recorded time (G4).
    const runtime: RuntimeState = {
      backend: 'webgl2',
      isDragging: false,
      previewScale: 1.0,
      previewSsaa: 1,
      previewMaxIterations: preset.fractal.iterations,
      bloomEnabled: true,
      panelOpen: false,
      selectedTab: '',
      simTime: preset.export.timeSample,
    };

    if (preset.renderer === 'flame') {
      if (!preset.flame || !this._flamePass || !this._dePass || !this._tonemapPass) {
        // Export must fail loudly: a silent black download reads as success
        // (adversarial-review fix). The interactive render() path keeps the
        // graceful black-clear; export throws so the UI can surface the error.
        throw new Error(
          'Flame export requires float render-target support (rgba32f/rgba16f); ' +
          'this device only supports rgba8.',
        );
      }
      // Flame path: full-budget iteration streamed in bounded batches into a
      // temporary accumulator. Same RNG stream as one-shot (batch-concat identity),
      // same blend order — pixel-identical output with ~30× less peak memory.
      const genome = preset.flame;
      // Res-scaled budget: constant spp at any export size (floor 1× keeps
      // ≤1080p renders — and the goldens — byte-identical to the legacy path).
      const exportBudget = Math.ceil(genome.sampleBudget * Math.min(
        FLAME_EXPORT_MAX,
        Math.max(1, (scene.width * scene.height) / FLAME_REF_PIXELS),
      ));
      const tmpAccum = new RenderTarget(this.gl, scene.width, scene.height, this._precision, 'nearest');
      const tmpDe    = new RenderTarget(this.gl, scene.width, scene.height, this._precision, 'nearest');
      try {
        this._flamePass.clear(tmpAccum);
        this._flamePass.setView(preset.view.center, preset.view.zoom, preset.view.rotation);
        const iterator = createChaosIterator(genome, preset.seed);
        for (let done = 0; done < exportBudget; ) {
          const n = Math.min(FLAME_EXPORT_BATCH, exportBudget - done);
          const samples = iterator.nextBatch(n);
          this._flamePass.accumulate(samples, n, genome.palette, tmpAccum);
          done += n;
        }
        const spp = exportBudget / (scene.width * scene.height);
        let tonemapSrc = tmpAccum;
        if (deRadiusOf(genome) > 0) {
          this._dePass.apply(tmpAccum, genome, tmpDe);
          tonemapSrc = tmpDe;
        }
        this._tonemapPass.tonemap(tonemapSrc, genome, spp, scene, {
          amount: preset.effects.warp,
          freq:   preset.effects.warpFreq,
          time:   runtime.simTime ?? 0,
        });
      } finally {
        tmpAccum.dispose();
        tmpDe.dispose();
      }
    } else if (scene.width > outW && this._precision !== 'rgba8' && scene.width <= outW * 2) {
      // Export at ssaa=2 (2x2 sub-pixels): run 4 jittered passes ping-ponging
      // bright <-> scene for 16 samples per output pixel, matching the live view's
      // converged AA with zero extra RT allocations. (ssaa=1 stays single-pass so
      // golden references remain byte-identical.)
      const passes = 4;
      for (let k = 0; k < passes; k++) {
        const writeTarget = k % 2 === 0 ? bright : scene;
        const prevAccum   = k === 0 ? null : (k % 2 === 0 ? scene : bright);
        this._fractalPass.render(preset, runtime, scene.width, scene.height, writeTarget, {
          jitter: FRACTAL_AA_JITTER[k],
          prevAccum,
          blendWeight: 1 / (k + 1),
        });
      }
    } else {
      this._fractalPass.render(preset, runtime, scene.width, scene.height, scene);
    }

    this._prefilterPass.render(preset, scene, bright);
    this._blurPass.render(bright, bloomA, bloomB);
    this._gradePass.render(preset, scene, bloomB, graded);
    this._presentPass.render(graded, outW, outH, output);
  }

  // render() — executes the full pipeline for one interactive frame.
  render(
    preset: FractalPreset,
    runtime: RuntimeState,
    canvasW: number,
    canvasH: number,
  ): void {
    if (canvasW <= 0 || canvasH <= 0) return;

    // B3: effectiveSsaa does NOT mutate previewSsaa; isDragging forces ssaa=1.
    const effectiveSsaa = runtime.isDragging ? 1 : runtime.previewSsaa;
    const scale         = runtime.isDragging ? runtime.previewScale : 1.0;
    const effectiveW    = Math.max(1, Math.round(canvasW  * scale * effectiveSsaa));
    const effectiveH    = Math.max(1, Math.round(canvasH * scale * effectiveSsaa));

    if (effectiveW !== this._effectiveW || effectiveH !== this._effectiveH) {
      this._reallocRTs(effectiveW, effectiveH);
    }

    const rt = this._assertRTs();

    if (preset.renderer === 'flame') {
      if (preset.flame && this._flamePass && this._dePass && this._tonemapPass && this._rtAccum) {
        // ---------- Flame path ----------
        const genome = preset.flame;

        // Full dirty-key reset: renderer+seed+flame+view change → clear accum, restart iterator.
        const key = computeFlameKey(preset);
        if (key !== this._flameDirtyKey) {
          this._resetFlameAccumulation(preset);
          this._flameDirtyKey = key;
        }

        // Accumulate one batch if we haven't yet reached the effective target.
        // The target scales with canvas pixels (constant samples-per-pixel across
        // window sizes) — spp is what sets DE kernel width and residual speckle.
        const resFactor = Math.min(
          FLAME_TARGET_MAX,
          (effectiveW * effectiveH) / FLAME_REF_PIXELS,
        );
        const resTarget = Math.ceil(genome.sampleBudget * resFactor);
        // Idle frames refine past the target (progressively crisper DE); drag
        // frames keep the cheap low-density preview.
        const effectiveTarget = runtime.isDragging
          ? Math.ceil(resTarget * FLAME_DRAG_FACTOR)
          : resTarget * FLAME_REFINE_FACTOR;

        if (this._flameAccumCount < effectiveTarget && this._flameIterator) {
          this._flamePass.setView(preset.view.center, preset.view.zoom, preset.view.rotation);
          // Below the target: batch scales with resolution so convergence
          // wall-clock matches a 1080p canvas (fps dips briefly instead of
          // convergence taking 4× longer on a DPR-2 display). Past the target:
          // small fixed batches so idle refinement never costs frame budget.
          // Batch size is a pure function of resolution — batch-concat identity
          // keeps the accumulated image independent of the split points.
          const base = this._flameAccumCount < resTarget
            ? Math.ceil(FLAME_BATCH_SIZE * Math.max(1, resFactor))
            : FLAME_BATCH_SIZE;
          const batch = Math.min(base, effectiveTarget - this._flameAccumCount);
          const samples = this._flameIterator.nextBatch(batch);
          this._flamePass.accumulate(samples, batch, genome.palette, this._rtAccum);
          this._flameAccumCount += batch;
        }
        // Reported against the full-quality targets even while dragging, so a
        // drag preview reads as an early, paused render rather than a finished one.
        this._progress = flameProgress(
          this._flameAccumCount, resTarget, resTarget * FLAME_REFINE_FACTOR,
        );

        // DE → tonemap → RT_scene. DE is skipped while dragging (its adaptive
        // kernel is the most expensive pass) — the raw histogram is good enough
        // for the degraded drag preview.
        //
        // The scatter-form kernel costs (2R+1)² taps per pixel, so RT_accumDE is
        // treated as a cache of the histogram it was computed from: it is only
        // recomputed when the histogram has changed, and while accumulation is
        // still running only every few frames (the tonemap normalises by the
        // sample count the cache was built at, so a slightly stale cache is
        // still correctly exposed). Once accumulation stops the pass costs
        // nothing per frame.
        let tonemapSrc = this._rtAccum;
        let tonemapCount = this._flameAccumCount;
        if (!runtime.isDragging && deRadiusOf(genome) > 0 && this._rtAccumDe) {
          const settled  = this._flameAccumCount >= effectiveTarget;
          const interval = this._flameAccumCount < resTarget
            ? FLAME_DE_INTERVAL_CONVERGE
            : FLAME_DE_INTERVAL_REFINE;
          this._flameFramesSinceDe++;
          if (this._flameDeCount !== this._flameAccumCount &&
              (this._flameDeCount < 0 || settled || this._flameFramesSinceDe >= interval)) {
            this._dePass.apply(this._rtAccum, genome, this._rtAccumDe);
            this._flameDeCount       = this._flameAccumCount;
            this._flameFramesSinceDe = 0;
          }
          tonemapSrc   = this._rtAccumDe;
          tonemapCount = this._flameDeCount;
        } else {
          this._flameDeCount = -1;   // cache is stale once DE is bypassed (drag)
        }
        const spp = tonemapCount / (effectiveW * effectiveH);
        this._tonemapPass.tonemap(tonemapSrc, genome, spp, rt.scene, {
          amount: preset.effects.warp,
          freq:   preset.effects.warpFreq,
          time:   runtime.simTime ?? 0,
        });
      } else {
        // Flame requested but unsupported (rgba8, no float RT) — clear to black rather
        // than silently rendering the escape-time fractal (spec Phase 4 graceful degrade).
        this._clearScene(rt.scene);
        this._progress = RENDER_DONE;
      }
    } else {
      // ---------- Escape-time fractal path (progressive jittered AA) ----------
      const animating = preset.animation.enabled
        && (preset.effects.warp > 0 || preset.animation.drift !== 0);
      const canAccum = this._rtScenePrev !== null && !runtime.isDragging && !animating;

      if (!canAccum) {
        this._fractalAccumCount = 0;
        this._fractalDirtyKey = '';
        this._fractalPass.render(preset, runtime, effectiveW, effectiveH, this._rtScene);
      } else {
        const key = computeFractalKey(preset);
        if (key !== this._fractalDirtyKey) {
          this._fractalDirtyKey = key;
          this._fractalAccumCount = 0;
        }
        if (this._fractalAccumCount === 0) {
          // Sample 0: exact pixel center (0, 0) — frame 0 matches single-sample output.
          this._fractalPass.render(preset, runtime, effectiveW, effectiveH, this._rtScene);
          this._fractalAccumCount = 1;
        } else if (this._fractalAccumCount < FRACTAL_AA_SAMPLES) {
          // Ping-pong _rtScene <-> _rtScenePrev and blend the next jittered sample.
          const prev = this._rtScene!;
          this._rtScene = this._rtScenePrev;
          this._rtScenePrev = prev;
          const jitter = FRACTAL_AA_JITTER[this._fractalAccumCount];
          const blendWeight = 1 / (this._fractalAccumCount + 1);
          this._fractalPass.render(preset, runtime, effectiveW, effectiveH, this._rtScene, {
            jitter,
            prevAccum: this._rtScenePrev,
            blendWeight,
          });
          this._fractalAccumCount++;
        }
        // Once _fractalAccumCount === FRACTAL_AA_SAMPLES, _rtScene already holds
        // the converged 16-sample HDR image — skip FractalPass on idle frames.
      }
      this._progress = RENDER_DONE;   // complete within this frame
    }

    // Re-read this._rtScene in case progressive AA swapped it with _rtScenePrev.
    const sceneRt = this._rtScene!;

    // 2–3. Bloom (skipped while dragging — decision #8; GradePass receives null bloom)
    if (runtime.bloomEnabled) {
      this._prefilterPass.render(preset, sceneRt, rt.bright);
      this._blurPass.render(rt.bright, rt.bloomA, rt.bloomB);
    }

    // 4. GradePass → RT_graded
    this._gradePass.render(preset, sceneRt, runtime.bloomEnabled ? rt.bloomB : null, rt.graded);

    // 5. PresentPass → canvas
    this._presentPass.render(rt.graded, canvasW, canvasH, null);
  }

  /** Coarse progress of the most recent `render()` call. Read-only. */
  getProgress(): RenderProgress {
    return this._progress;
  }

  private _reallocRTs(w: number, h: number): void {
    this._disposeRTs();
    const mk = () => new RenderTarget(this.gl, w, h, this._precision, this._filter);
    this._rtScene     = mk();
    this._rtScenePrev = this._precision !== 'rgba8' ? mk() : null;
    this._rtBright    = mk();
    this._rtBloomA = mk();
    this._rtBloomB = mk();
    this._rtGraded = mk();
    if (this._flamePass) {
      // Accumulators always use nearest filter (no filtering of density values).
      this._rtAccum   = new RenderTarget(this.gl, w, h, this._precision, 'nearest');
      this._rtAccumDe = new RenderTarget(this.gl, w, h, this._precision, 'nearest');
    }
    // RT size change invalidates the current accumulation.
    this._flameIterator     = null;
    this._flameAccumCount   = 0;
    this._flameDeCount      = -1;
    this._flameDirtyKey     = '';  // '' forces dirty-key reset on next flame frame
    this._fractalAccumCount = 0;
    this._fractalDirtyKey   = '';
    this._effectiveW = w;
    this._effectiveH = h;
  }

  // Clear the float accumulator and restart the chaos iterator from scratch.
  // Called by the dirty-key check in render() — never exposed on the Renderer port.
  private _resetFlameAccumulation(preset: FractalPreset): void {
    if (this._rtAccum && this._flamePass) {
      this._flamePass.clear(this._rtAccum);
    }
    this._flameIterator   = preset.flame
      ? createChaosIterator(preset.flame, preset.seed)
      : null;
    this._flameAccumCount = 0;
    this._flameDeCount    = -1;
  }

  // Clear a scene RT to opaque black — used when a flame preset is active but the
  // hardware lacks float render targets (rgba8). Avoids rendering the wrong backend.
  private _clearScene(scene: RenderTarget): void {
    const { gl } = this;
    scene.bindAsTarget();
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private _assertRTs() {
    if (!this._rtScene || !this._rtBright || !this._rtBloomA || !this._rtBloomB || !this._rtGraded) {
      throw new Error('Pipeline: render targets not allocated');
    }
    return {
      scene:  this._rtScene,
      bright: this._rtBright,
      bloomA: this._rtBloomA,
      bloomB: this._rtBloomB,
      graded: this._rtGraded,
    };
  }

  private _disposeRTs(): void {
    this._rtScene?.dispose();
    this._rtScenePrev?.dispose();
    this._rtBright?.dispose();
    this._rtBloomA?.dispose();
    this._rtBloomB?.dispose();
    this._rtGraded?.dispose();
    this._rtAccum?.dispose();
    this._rtAccumDe?.dispose();
    this._rtScene = this._rtScenePrev = this._rtBright = this._rtBloomA = this._rtBloomB = this._rtGraded = null;
    this._rtAccum = null;
    this._rtAccumDe = null;
  }

  dispose(): void {
    this._disposeRTs();
    this._fractalPass.dispose();
    this._prefilterPass.dispose();
    this._blurPass.dispose();
    this._gradePass.dispose();
    this._presentPass.dispose();
    this._flamePass?.dispose();
    this._dePass?.dispose();
    this._tonemapPass?.dispose();
  }
}
