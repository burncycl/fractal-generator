import type { FractalPreset } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import { presetToUniforms } from '../uniforms.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import gradeFrag from '../../shaders/grade.frag';

// GradePass — composites RT_scene + RT_bloomB, then applies:
//   contrast → brightness → tonemap → gamma → vignette → grain → RT_graded
// Operates entirely in linear space; sRGB is PresentPass-only (G5).
export class GradePass {
  private readonly _program: WebGLProgram;
  private readonly _vao: WebGLVertexArrayObject;
  // 1×1 black texture used as a zero-bloom placeholder when bloom is disabled.
  private readonly _blackTex: WebGLTexture;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, gradeFrag);
    this._vao = createQuadVAO(gl);
    this._blackTex = this._createBlackTexture();
  }

  // bloom may be null when bloom is disabled (e.g. while dragging).
  render(
    preset: FractalPreset,
    scene: RenderTarget,
    bloom: RenderTarget | null,
    output: RenderTarget,
  ): void {
    const { gl } = this;

    output.bindAsTarget();

    // Bind RT_scene to unit 0
    scene.bindAsTexture(0);

    // Bind RT_bloomB (or black placeholder) to unit 1
    if (bloom) {
      bloom.bindAsTexture(1);
    } else {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this._blackTex);
    }

    const uniforms = {
      ...presetToUniforms(preset),
      uScene: 0,   // sampler2D unit 0
      uBloom: 1,   // sampler2D unit 1
    };

    gl.useProgram(this._program);
    gl.bindVertexArray(this._vao);
    uploadUniforms(gl, this._program, uniforms);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  private _createBlackTexture(): WebGLTexture {
    const { gl } = this;
    const tex = gl.createTexture();
    if (!tex) throw new Error('gl.createTexture returned null');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  dispose(): void {
    this.gl.deleteTexture(this._blackTex);
    this.gl.deleteProgram(this._program);
    this.gl.deleteVertexArray(this._vao);
  }
}
