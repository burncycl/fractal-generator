import type { Renderer, RendererCapabilities, RenderProgress, ExportOptions, ImageBuffer } from '../Renderer.js';
import { RENDER_DONE } from '../renderProgress.js';
import type { FractalPreset } from '../../app/preset.js';
import type { RuntimeState } from '../../app/runtime.js';
import { detectCapabilities } from '../capabilities.js';
import { Pipeline } from '../Pipeline.js';
import { RenderTarget, selectRTFilter } from '../RenderTarget.js';

// Context INJECTED by constructor (AD-10); never calls getContext() here.
export class WebGL2Renderer implements Renderer {
  readonly backend = 'webgl2' as const;

  private _capabilities: RendererCapabilities | null = null;
  private _pipeline: Pipeline | null = null;
  private _width = 0;
  private _height = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
  ) {}

  async init(): Promise<void> {
    const { gl } = this;

    this._capabilities = await detectCapabilities(gl);
    this._pipeline     = new Pipeline(gl, this._capabilities);

    // Initial viewport sizing.
    this._width  = this.canvas.clientWidth  || this.canvas.width;
    this._height = this.canvas.clientHeight || this.canvas.height;
    this._syncCanvasSize();
  }

  resize(width: number, height: number): void {
    this._width  = width;
    this._height = height;
    this._syncCanvasSize();
  }

  renderFrame(preset: FractalPreset, runtime: RuntimeState): void {
    this._pipeline?.render(preset, runtime, this._width, this._height);
  }

  getRenderProgress(): RenderProgress {
    return this._pipeline?.getProgress() ?? RENDER_DONE;
  }

  // renderToBuffer — offscreen, full-pipeline render (G4, G5, G7).
  // Allocates temporary RTs, runs the full pipeline ignoring all preview state,
  // reads pixels from an rgba8 output target, flips rows (GL bottom-left → top-left),
  // and disposes all temporary resources.
  async renderToBuffer(preset: FractalPreset, options: ExportOptions): Promise<ImageBuffer> {
    const { gl } = this;
    if (!this._pipeline || !this._capabilities) {
      throw new Error('renderToBuffer: renderer not initialized — call init() first');
    }

    const { width, height, ssaa } = options;
    const superW = Math.max(1, width  * ssaa);
    const superH = Math.max(1, height * ssaa);
    const prec   = this._capabilities.colorTargetPrecision;
    const filter = selectRTFilter(prec, this._capabilities);

    const rts = {
      scene:  new RenderTarget(gl, superW, superH, prec, filter),
      bright: new RenderTarget(gl, superW, superH, prec, filter),
      bloomA: new RenderTarget(gl, superW, superH, prec, filter),
      bloomB: new RenderTarget(gl, superW, superH, prec, filter),
      graded: new RenderTarget(gl, superW, superH, prec, filter),
    };
    // Output target: always rgba8 for readback (G5 — sRGB encode happens in PresentPass).
    const rtOutput = new RenderTarget(gl, width, height, 'rgba8', 'nearest');

    try {
      this._pipeline.renderOffscreen(preset, rts, rtOutput, width, height);

      rtOutput.bindAsTarget();
      const raw = new Uint8ClampedArray(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);

      // Flip rows: GL readPixels origin is bottom-left; spec requires top-left (G7).
      const data   = new Uint8ClampedArray(width * height * 4);
      const stride = width * 4;
      for (let y = 0; y < height; y++) {
        data.set(raw.subarray((height - 1 - y) * stride, (height - y) * stride), y * stride);
      }

      return { width, height, data };
    } finally {
      Object.values(rts).forEach(rt => rt.dispose());
      rtOutput.dispose();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this._width, this._height);
    }
  }

  getCapabilities(): RendererCapabilities {
    if (!this._capabilities) throw new Error('init() must be called before getCapabilities()');
    return this._capabilities;
  }

  dispose(): void {
    this._pipeline?.dispose();
    this._pipeline = null;
  }

  private _syncCanvasSize(): void {
    if (this.canvas.width !== this._width)   this.canvas.width  = this._width;
    if (this.canvas.height !== this._height) this.canvas.height = this._height;
    this.gl.viewport(0, 0, this._width, this._height);
  }
}
