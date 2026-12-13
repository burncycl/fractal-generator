// FlameTonemapPass — flam3 absolute log-density tonemap: RT_accum(DE) → RT_scene.
// The scale is absolute in samples-per-pixel (spp) — no global-max normalisation —
// and display-referred with hue-preserving highlights (see flameTonemap.frag).

import type { FlameGenome } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import flameTonemapFrag from '../../shaders/flameTonemap.frag';
import { K1_SCALE } from '../../flame/tonemapConstants.js';


// flam3 highlight_power used when the genome omits it: over-exposed colours
// lose saturation in proportion to their overflow (1 = linear roll-off to white).
export const DEFAULT_HIGHLIGHT_POWER = 1.0;

export class FlameTonemapPass {
  private readonly _program: WebGLProgram;
  private readonly _vao:     WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, flameTonemapFrag);
    this._vao     = createQuadVAO(gl);
  }

  // accum:  RT_accum or RT_accumDE (RGB = palette colour sum, A = density)
  // genome: flame parameters (brightness, gamma, etc.)
  // spp:    samples per pixel accumulated so far (accumCount / (W·H)) — keeps
  //         exposure constant while progressive accumulation is still running
  // scene:  output RT_scene (linear RGB — GradePass reads this next)
  tonemap(
    accum:  RenderTarget,
    genome: FlameGenome,
    spp:    number,
    scene:  RenderTarget,
    warp: { amount: number; freq: number; time: number } = { amount: 0, freq: 3, time: 0 },
  ): void {
    const { gl } = this;

    scene.bindAsTarget();
    accum.bindAsTexture(0);

    gl.useProgram(this._program);
    gl.bindVertexArray(this._vao);
    gl.disable(gl.BLEND);

    uploadUniforms(gl, this._program, {
      uAccum:          0,
      uK1:             genome.brightness * K1_SCALE,
      uK2:             1 / Math.max(spp, 1e-6),
      uGamma:          genome.gamma,
      uGammaThreshold: genome.gammaThreshold,
      uVibrancy:       genome.vibrancy,
      uHighlightPower: genome.highlightPower ?? DEFAULT_HIGHLIGHT_POWER,
      uWarp:           warp.amount,
      uWarpFreq:       warp.freq,
      uTime:           warp.time,
    });

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.gl.deleteProgram(this._program);
    this.gl.deleteVertexArray(this._vao);
  }
}
