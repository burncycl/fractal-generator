// FlamePass — GPU additive accumulation of chaos-game samples into a float histogram.
//
// API (spec Phase 4):
//   accumulate(samples, count, palette, target) — additively blends one batch into target.
//   clear(target)                               — zeros the accumulator (on reset).
//   dispose()                                   — frees GPU resources.
//
// Call site is Pipeline (Phase 6); the pipeline calls setView() before the first
// accumulate each frame to keep the IFS→clip mapping in sync with preset.view.

import type { FlamePaletteName } from '../../app/preset.js';
import type { RenderTarget } from '../RenderTarget.js';
import { compileProgram } from '../glUtils.js';
import { getFlamePaletteBytes } from '../../flame/flamePalettes.js';
import flameAccumVert from '../../shaders/flameAccum.vert';
import flameAccumFrag from '../../shaders/flameAccum.frag';

export class FlamePass {
  private readonly _program: WebGLProgram;
  private readonly _vao: WebGLVertexArrayObject;
  private readonly _vbo: WebGLBuffer;

  // Cached uniform locations (set at construction; never change)
  private readonly _uCenter:   WebGLUniformLocation | null;
  private readonly _uZoom:     WebGLUniformLocation | null;
  private readonly _uAspect:   WebGLUniformLocation | null;
  private readonly _uRotation: WebGLUniformLocation | null;
  private readonly _uPalette:  WebGLUniformLocation | null;

  // 256×1 RGB LUT textures, built lazily per palette name and cached.
  private readonly _lutCache = new Map<string, WebGLTexture>();

  // Current view state — updated by Pipeline via setView() before accumulate()
  private _center: [number, number] = [0, 0];
  private _zoom: number = 0.5; // IFS coords / 2 ≈ [-1,1] clip
  private _rotation = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this._program = compileProgram(gl, flameAccumVert, flameAccumFrag);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('gl.createVertexArray returned null');
    this._vao = vao;

    const vbo = gl.createBuffer();
    if (!vbo) throw new Error('gl.createBuffer returned null');
    this._vbo = vbo;

    // Wire VAO: attribute 0 = vec3 (x, y, colorIndex), stride 12 bytes
    gl.bindVertexArray(this._vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this._uCenter   = gl.getUniformLocation(this._program, 'uFlameCenter');
    this._uZoom     = gl.getUniformLocation(this._program, 'uFlameZoom');
    this._uAspect   = gl.getUniformLocation(this._program, 'uAspect');
    this._uRotation = gl.getUniformLocation(this._program, 'uFlameRotation');
    this._uPalette  = gl.getUniformLocation(this._program, 'uPalette');
  }

  // Build (or fetch from cache) the 256×1 RGB LUT texture for a palette name
  // (any family — see flame/flamePalettes.ts).
  private _getPaletteLUT(name: FlamePaletteName): WebGLTexture {
    const cached = this._lutCache.get(name);
    if (cached) return cached;

    const { gl } = this;
    const bytes = getFlamePaletteBytes(name); // 768 bytes (256×RGB, sRGB-encoded)
    const rgba  = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      rgba[i * 4]     = bytes[i * 3];
      rgba[i * 4 + 1] = bytes[i * 3 + 1];
      rgba[i * 4 + 2] = bytes[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }

    const tex = gl.createTexture();
    if (!tex) throw new Error('gl.createTexture returned null');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // SRGB8_ALPHA8: palette bytes are display-referred sRGB; the GPU linearises
    // on sampling, so the histogram accumulates linear light and the final sRGB
    // encode (PresentPass) reproduces the palette colour instead of a washed-out
    // version of it (flame-v2 treated the bytes as linear → pastel output).
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this._lutCache.set(name, tex);
    return tex;
  }

  // Update the IFS→clip-space mapping; called by Pipeline before accumulate().
  setView(center: readonly [number, number], zoom: number, rotation = 0): void {
    this._center   = [center[0], center[1]];
    this._zoom     = zoom;
    this._rotation = rotation;
  }

  // Additively accumulate ONE batch of samples into `target` (does NOT clear it).
  // samples layout: (x, y, colorIndex) × count, i.e. samples.length === count * 3.
  accumulate(
    samples: Float32Array,
    count: number,
    palette: FlamePaletteName,
    target: RenderTarget,
  ): void {
    if (count === 0) return;
    const { gl } = this;

    // Upload batch to the reusable VBO
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.bufferData(gl.ARRAY_BUFFER, samples, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // Bind the accumulator as render target
    target.bindAsTarget();

    // Pure additive blend: dst += src (both RGB and A)
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(this._program);
    gl.uniform2fv(this._uCenter, this._center);
    gl.uniform1f(this._uZoom,     this._zoom);
    gl.uniform1f(this._uAspect,   target.height > 0 ? target.width / target.height : 1.0);
    gl.uniform1f(this._uRotation, this._rotation);

    // Bind the palette LUT to texture unit 0.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this._getPaletteLUT(palette));
    gl.uniform1i(this._uPalette, 0);

    gl.bindVertexArray(this._vao);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.bindVertexArray(null);

    // Restore default blend state
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }

  // Zero the accumulator render target.
  clear(target: RenderTarget): void {
    const { gl } = this;
    target.bindAsTarget();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteProgram(this._program);
    gl.deleteVertexArray(this._vao);
    gl.deleteBuffer(this._vbo);
    for (const tex of this._lutCache.values()) gl.deleteTexture(tex);
    this._lutCache.clear();
  }
}
