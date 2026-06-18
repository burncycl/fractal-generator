import type { FractalPreset } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import { presetToUniforms } from '../uniforms.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import bloomFrag from '../../shaders/bloom.frag';

// BloomPrefilterPass — extracts the bright areas of RT_scene into RT_bright.
// Uses bloom.frag in mode 0 (luminance-weighted bright-pass).
export class BloomPrefilterPass {
  private readonly _program: WebGLProgram;
  private readonly _vao: WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, bloomFrag);
    this._vao = createQuadVAO(gl);
  }

  render(preset: FractalPreset, scene: RenderTarget, bright: RenderTarget): void {
    const { gl } = this;

    bright.bindAsTarget();
    scene.bindAsTexture(0);

    const uniforms = {
      ...presetToUniforms(preset),
      uBloom:      0,       // sampler2D bound to unit 0
      uBloomMode:  0,       // prefilter mode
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
