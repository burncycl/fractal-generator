// FlameTonemapPass — flam3 absolute log-density tonemap: RT_accum(DE) → RT_scene.
// flame-v2: scale is absolute in samples-per-pixel (spp) — no global-max
// normalisation, so dense cores clip to white exactly as flam3 does.

import type { FlameGenome } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import flameTonemapFrag from '../../shaders/flameTonemap.frag';

// Maps genome.brightness to the flam3 k1 factor. Calibrated against the
// tests/quality-refs targets: an average-density pixel (d = spp) lands at
// lum = brightness * K1_SCALE * ln(2).
const K1_SCALE = 0.25;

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
    });

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.gl.deleteProgram(this._program);
    this.gl.deleteVertexArray(this._vao);
  }
}
