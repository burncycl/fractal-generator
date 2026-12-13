// FlameDePass — flam3-style density-estimation filter over the flame histogram.
// RT_accum (raw) → RT_accumDE (smoothed); FlameTonemapPass reads the DE output.
//
// Kernel width per *source* cell: r = deRadius / d^deCurve, clamped to
// [deMinRadius, deRadius] (flam3 estimator_radius / estimator_curve /
// estimator_minimum) — scatter semantics, see flameDe.frag. deRadius = 0
// disables the pass — the Pipeline then tonemaps RT_accum directly.

import type { FlameGenome } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram, createQuadVAO, uploadUniforms } from '../glUtils.js';
import fullscreenVert from '../../shaders/fullscreen.vert';
import flameDeFrag from '../../shaders/flameDe.frag';

// flam3 defaults (estimator_radius=9, estimator_curve=0.4, estimator_minimum=0).
// Applied when the genome omits the optional de* fields.
export const DE_DEFAULTS = { radius: 9, curve: 0.4, minRadius: 0 } as const;

// Hard cap on the kernel radius the shader will loop over (cost is (2R+1)² taps).
const DE_MAX_RADIUS = 12;
// Pixels per scissor strip for large targets (see apply()).
const DE_STRIP_PIXELS = 1_500_000;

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
      uMaxRadius: Math.min(deRadiusOf(genome), DE_MAX_RADIUS),
      uCurve:     genome.deCurve     ?? DE_DEFAULTS.curve,
      uMinRadius: genome.deMinRadius ?? DE_DEFAULTS.minRadius,
    });

    // The scatter-form kernel reads (2R+1)² texels per pixel. On a large target
    // (4K export × SSAA) one full-screen draw can run long enough to trip the
    // GPU watchdog, so big targets are drawn in horizontal scissor strips with a
    // flush between them. Strips partition the target exactly — the output is
    // identical to a single draw.
    const { width, height } = out;
    const stripRows = Math.max(1, Math.floor(DE_STRIP_PIXELS / Math.max(1, width)));
    if (stripRows >= height) {
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      gl.enable(gl.SCISSOR_TEST);
      for (let y0 = 0; y0 < height; y0 += stripRows) {
        gl.scissor(0, y0, width, Math.min(stripRows, height - y0));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.flush();
      }
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.gl.deleteProgram(this._program);
    this.gl.deleteVertexArray(this._vao);
  }
}
