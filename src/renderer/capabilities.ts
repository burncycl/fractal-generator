import type { RendererCapabilities } from './Renderer.js';

// detectCapabilities — receives the injected gl by parameter; never acquires a context (AD-10).
// Stays async (it once awaited an encoder probe) so callers keep a stable signature.
export async function detectCapabilities(gl: WebGL2RenderingContext): Promise<RendererCapabilities> {
  const maxTextureSize      = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const maxRenderbufferSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;

  const hasFloat      = gl.getExtension('EXT_color_buffer_float')      !== null;
  const hasHalfFloat  = gl.getExtension('EXT_color_buffer_half_float') !== null;
  const hasFloatLinear = gl.getExtension('OES_texture_float_linear')   !== null;

  let colorTargetPrecision: RendererCapabilities['colorTargetPrecision'];
  if (hasFloat) {
    colorTargetPrecision = 'rgba32f';
  } else if (hasHalfFloat) {
    colorTargetPrecision = 'rgba16f';
  } else {
    colorTargetPrecision = 'rgba8';
  }

  // 4K export fits when BOTH texture and renderbuffer can hold the larger dimension (3840).
  // Using min() so a GPU with maxRenderbufferSize=2500 doesn't get a false positive —
  // that limit would block the 3840-wide render target even if maxTextureSize=4096.
  const supportsHighResExport =
    Math.min(maxTextureSize, maxRenderbufferSize) >= 3840;

  return {
    maxTextureSize,
    maxRenderbufferSize,
    colorTargetPrecision,
    supportsFloatLinearFiltering: hasFloatLinear,
    supportsHighResExport,
  };
}
