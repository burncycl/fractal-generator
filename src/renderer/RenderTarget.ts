import type { RendererCapabilities } from './Renderer.js';

// Returns the precision tier to use for render targets (the tier already selected by capabilities).
// Exported for unit testing — the actual fallback logic lives in detectCapabilities().
export function selectRTPrecision(
  caps: RendererCapabilities,
): 'rgba32f' | 'rgba16f' | 'rgba8' {
  return caps.colorTargetPrecision;
}

// Determine the appropriate texture filter for a given precision tier.
// rgba32f requires OES_texture_float_linear for bilinear filtering; rgba16f/rgba8 always support it.
export function selectRTFilter(
  precision: 'rgba32f' | 'rgba16f' | 'rgba8',
  caps: RendererCapabilities,
): 'linear' | 'nearest' {
  return precision === 'rgba32f' && !caps.supportsFloatLinearFiltering ? 'nearest' : 'linear';
}

type GLFormatSpec = {
  internalFormat: GLenum;
  format: GLenum;
  type: GLenum;
};

function formatSpec(
  gl: WebGL2RenderingContext,
  precision: 'rgba32f' | 'rgba16f' | 'rgba8',
): GLFormatSpec {
  switch (precision) {
    case 'rgba32f': return { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
    case 'rgba16f': return { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    case 'rgba8':   return { internalFormat: gl.RGBA8,   format: gl.RGBA, type: gl.UNSIGNED_BYTE };
  }
}

// Wraps a WebGL2 FBO + texture pair at a fixed resolution.
// Passes bind/unbind to target or read from the texture.
export class RenderTarget {
  readonly fbo: WebGLFramebuffer;
  readonly texture: WebGLTexture;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    public readonly width: number,
    public readonly height: number,
    public readonly precision: 'rgba32f' | 'rgba16f' | 'rgba8',
    filter: 'linear' | 'nearest' = 'linear',
  ) {
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error('gl.createFramebuffer returned null');
    this.fbo = fbo;

    const tex = gl.createTexture();
    if (!tex) {
      gl.deleteFramebuffer(fbo);
      throw new Error('gl.createTexture returned null');
    }
    this.texture = tex;

    const { internalFormat, format, type } = formatSpec(gl, precision);
    const glFilter = filter === 'linear' ? gl.LINEAR : gl.NEAREST;

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, glFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, glFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      this.dispose();
      throw new Error(`RenderTarget framebuffer incomplete: 0x${status.toString(16)}`);
    }
  }

  bindAsTarget(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbo);
    this.gl.viewport(0, 0, this.width, this.height);
  }

  bindAsTexture(unit: number): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
  }

  dispose(): void {
    this.gl.deleteFramebuffer(this.fbo);
    this.gl.deleteTexture(this.texture);
  }
}
