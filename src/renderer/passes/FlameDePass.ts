// FlameDePass — flam3-style density-estimation filter over the flame histogram.
// RT_accum (raw) → RT_accumDE (smoothed); FlameTonemapPass reads the DE output.
//
// Kernel width per pixel: r = deRadius / d^deCurve, clamped to [deMinRadius, deRadius]
// (flam3 estimator_radius / estimator_curve / estimator_minimum). deRadius = 0
// disables the pass — the Pipeline then tonemaps RT_accum directly.

import type { FlameGenome } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import flameDeFrag from '../../shaders/flameDe.frag';

// flam3 defaults (estimator_radius=9, estimator_curve=0.4, estimator_minimum=0).
// Applied when the genome omits the optional de* fields.
export const DE_DEFAULTS = { radius: 9, curve: 0.4, minRadius: 0 } as const;

export function deRadiusOf(genome: FlameGenome): number {
  return genome.deRadius ?? DE_DEFAULTS.radius;
}

export class FlameDePass {
  private readonly _program: WebGLProgram;
  private readonly _vao:     WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, fullscreenVert, flameDeFrag);
    this._vao     = createQuadVAO(gl);
  }

  // accum: RT_accum (RGB = palette colour sum, A = density)
  // out:   RT_accumDE (same size/precision; must not alias accum)
  apply(accum: RenderTarget, genome: FlameGenome, out: RenderTarget): void {
    const { gl } = this;

    out.bindAsTarget();
    accum.bindAsTexture(0);

    gl.useProgram(this._program);
    gl.bindVertexArray(this._vao);
    gl.disable(gl.BLEND);

    uploadUniforms(gl, this._program, {
      uAccum:     0,
      uMaxRadius: deRadiusOf(genome),
      uCurve:     genome.deCurve     ?? DE_DEFAULTS.curve,
      uMinRadius: genome.deMinRadius ?? DE_DEFAULTS.minRadius,
    });

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.gl.deleteProgram(this._program);
    this.gl.deleteVertexArray(this._vao);
  }
}
