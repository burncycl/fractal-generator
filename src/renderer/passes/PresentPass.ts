import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import presentFrag from '../../shaders/present.frag';

// PresentPass — SSAA downsample (RT_graded at ssaa-res → output at 1x-res) + sRGB OETF.
// This is THE ONLY place sRGB encoding happens in the pipeline (G5).
// When target is null, outputs to the canvas (interactive rendering).
// When target is a RenderTarget (RGBA8), outputs for export readback (Phase 6).
export class PresentPass {
  private readonly _program: WebGLProgram;
  private readonly _vao: WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, presentFrag);
    this._vao = createQuadVAO(gl);
  }

  // graded: RT_graded (linear, ssaa-res).
  // target: null → canvas (interactive); RenderTarget → export readback buffer.
  // outWidth / outHeight: final pixel dimensions of the output.
  render(
    graded: RenderTarget,
    outWidth: number,
    outHeight: number,
    target?: RenderTarget | null,
  ): void {
    const { gl } = this;

    if (target) {
      target.bindAsTarget();
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outWidth, outHeight);
    }

    graded.bindAsTexture(0);

    // Downsample factor: graded RT is sized at output×ssaa, so ssaa = graded.width / outWidth.
    // Math.round guards against sub-pixel rounding when previewScale shrinks the graded RT
    // (factor < 1 → clamped to 1, i.e. the single-tap upscale path in present.frag).
    const ssaa = Math.max(1, Math.round(graded.width / outWidth));
    const uniforms = {
      uGraded: 0,
      uSsaa:   ssaa,
      uTexel:  [1 / graded.width, 1 / graded.height],
    };

    gl.useProgram(this._program);
    gl.bindVertexArray(this._vao);
    uploadUniforms(gl, this._program, uniforms);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.gl.deleteProgram(this._program);
    this.gl.deleteVertexArray(this._vao);
  }
}
