import type { FractalPreset } from '../../app/preset.js';
import type { RuntimeState } from '../../app/runtime.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import { presetToUniforms } from '../uniforms.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import fractalFrag from '../../shaders/fractal.frag';

export type FractalAaOptions = {
  jitter: readonly [number, number];
  prevAccum: RenderTarget | null;
  blendWeight: number;
};

const NO_AA: FractalAaOptions = { jitter: [0, 0], prevAccum: null, blendWeight: 1.0 };

// FractalPass — renders the fractal into an optional RenderTarget (RT_scene in Phase 4+)
// or the default canvas framebuffer when no target is supplied (backwards compat).
export class FractalPass {
  private readonly _program: WebGLProgram;
  private readonly _vao: WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, fractalFrag);
    this._vao = createQuadVAO(gl);
  }

  render(
    preset: FractalPreset,
    runtime: RuntimeState,
    width: number,
    height: number,
    target?: RenderTarget | null,
    aa: FractalAaOptions = NO_AA,
  ): void {
    const { gl } = this;

    if (target) {
      target.bindAsTarget();
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
    }

    // Bind previous accumulated frame on unit 0 when blending; unbind otherwise to
    // avoid any WebGL2 feedback-loop warning with the currently attached target.
    if (aa.prevAccum && aa.blendWeight < 1.0) {
      aa.prevAccum.bindAsTexture(0);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    // Effective iteration count — drag cap (decision #8; never mutates preset).
    const effectiveIter = runtime.isDragging
      ? Math.min(preset.fractal.iterations, runtime.previewMaxIterations)
      : preset.fractal.iterations;

    const resW = target ? target.width : width;
    const resH = target ? target.height : height;
    const uniforms = {
      ...presetToUniforms(preset, { effectiveIter, simTime: runtime.simTime ?? 0 }),
      uResolution:  [resW, resH],
      uJitter:      [aa.jitter[0], aa.jitter[1]],
      uPrevAccum:   0,
      uBlendWeight: aa.prevAccum ? aa.blendWeight : 1.0,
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
