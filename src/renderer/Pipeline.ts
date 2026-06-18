import type { FractalPreset } from '../app/preset.js';
import type { RuntimeState } from '../app/runtime.js';
import type { RendererCapabilities } from './Renderer.js';
import { RenderTarget, selectRTPrecision, selectRTFilter } from './RenderTarget.js';
import { FractalPass } from './passes/FractalPass.js';
import { BloomPrefilterPass } from './passes/BloomPrefilterPass.js';
import { BloomBlurPass } from './passes/BloomBlurPass.js';
import { GradePass } from './passes/GradePass.js';
import { PresentPass } from './passes/PresentPass.js';

// Pipeline — fixed pass order per spec §Pipeline:
//   FractalPass → BloomPrefilterPass → BloomBlurPass → GradePass → PresentPass
// Manages render target lifetimes and recreates them when the effective render size changes.
export class Pipeline {
  private readonly _fractalPass: FractalPass;
  private readonly _prefilterPass: BloomPrefilterPass;
  private readonly _blurPass: BloomBlurPass;
  private readonly _gradePass: GradePass;
  private readonly _presentPass: PresentPass;

  private readonly _precision: 'rgba32f' | 'rgba16f' | 'rgba8';
  private readonly _filter: 'linear' | 'nearest';

  // Active render targets — null until first frame / after resize
  private _rtScene:  RenderTarget | null = null;
  private _rtBright: RenderTarget | null = null;
  private _rtBloomA: RenderTarget | null = null;
  private _rtBloomB: RenderTarget | null = null;
  private _rtGraded: RenderTarget | null = null;

  private _effectiveW = 0;
  private _effectiveH = 0;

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
    this._fractalPass.render(preset, runtime, scene.width, scene.height, scene);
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

    // 1. FractalPass → RT_scene
    this._fractalPass.render(preset, runtime, effectiveW, effectiveH, rt.scene);

    // 2–3. Bloom (skipped while dragging — decision #8; GradePass receives null bloom)
    if (runtime.bloomEnabled) {
      this._prefilterPass.render(preset, rt.scene, rt.bright);
      this._blurPass.render(rt.bright, rt.bloomA, rt.bloomB);
    }

    // 4. GradePass → RT_graded
    this._gradePass.render(preset, rt.scene, runtime.bloomEnabled ? rt.bloomB : null, rt.graded);

    // 5. PresentPass → canvas
    this._presentPass.render(rt.graded, canvasW, canvasH, null);
  }

  private _reallocRTs(w: number, h: number): void {
    this._disposeRTs();
    const mk = () => new RenderTarget(this.gl, w, h, this._precision, this._filter);
    this._rtScene  = mk();
    this._rtBright = mk();
    this._rtBloomA = mk();
    this._rtBloomB = mk();
    this._rtGraded = mk();
    this._effectiveW = w;
    this._effectiveH = h;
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
    this._rtBright?.dispose();
    this._rtBloomA?.dispose();
    this._rtBloomB?.dispose();
    this._rtGraded?.dispose();
    this._rtScene = this._rtBright = this._rtBloomA = this._rtBloomB = this._rtGraded = null;
  }

  dispose(): void {
    this._disposeRTs();
    this._fractalPass.dispose();
    this._prefilterPass.dispose();
    this._blurPass.dispose();
    this._gradePass.dispose();
    this._presentPass.dispose();
  }
}
