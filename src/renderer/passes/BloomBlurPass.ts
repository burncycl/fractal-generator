import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import bloomFrag from '../../shaders/bloom.frag';

// BloomBlurPass — separable 9-tap Gaussian ping-pong (≥4 taps each axis per spec).
// Two sub-passes: horizontal (RT_bright → RT_bloomA) + vertical (RT_bloomA → RT_bloomB).
export class BloomBlurPass {
  private readonly _program: WebGLProgram;
  private readonly _vao: WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, bloomFrag);
    this._vao = createQuadVAO(gl);
  }

  // input: RT_bright  |  temp: RT_bloomA  |  output: RT_bloomB
  render(input: RenderTarget, temp: RenderTarget, output: RenderTarget): void {
    // Horizontal pass: input → temp
    this._blurPass(input, temp, [1.0 / input.width, 0]);
    // Vertical pass: temp → output
    this._blurPass(temp, output, [0, 1.0 / temp.height]);
  }

  private _blurPass(
    src: RenderTarget,
    dst: RenderTarget,
    blurDir: readonly [number, number],
  ): void {
    const { gl } = this;

    dst.bindAsTarget();
    src.bindAsTexture(0);

    const uniforms = {
      uBloom:     0,      // sampler2D unit 0
      uBloomMode: 1,      // blur mode
      uBlurDir:   blurDir,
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
