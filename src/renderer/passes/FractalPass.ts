import type { FractalPreset } from '../../app/preset.js';
import type { RuntimeState } from '../../app/runtime.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import { presetToUniforms } from '../uniforms.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import fractalFrag from '../../shaders/fractal.frag';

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
  ): void {
    const { gl } = this;

    if (target) {
      target.bindAsTarget();
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
    }

    // Effective iteration count — drag cap (decision #8; never mutates preset).
    const effectiveIter = runtime.isDragging
      ? Math.min(preset.fractal.iterations, runtime.previewMaxIterations)
      : preset.fractal.iterations;

    const resW = target ? target.width : width;
    const resH = target ? target.height : height;
    const uniforms = {
      ...presetToUniforms(preset, { effectiveIter, simTime: runtime.simTime ?? 0 }),
      uResolution: [resW, resH],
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
