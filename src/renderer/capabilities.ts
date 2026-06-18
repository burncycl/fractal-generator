import type { RendererCapabilities } from './Renderer.js';

// detectCapabilities — receives the injected gl by parameter; never acquires a context (AD-10).
// Returns a Promise because the WebP probe is async (convertToBlob / toBlob).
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

  const supportsWebPEncode = await probeWebP();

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
    supportsWebPEncode,
    supportsHighResExport,
  };
}

// Probe WebP encode support per decision #5:
// encode a 1×1 OffscreenCanvas (fallback HTMLCanvasElement) to WebP and
// assert the returned Blob type. Engines that don't support WebP silently
// return a PNG blob, so the type check is the gate.
async function probeWebP(): Promise<boolean> {
  try {
    let blob: Blob | null = null;

    if (typeof OffscreenCanvas !== 'undefined') {
      const oc = new OffscreenCanvas(1, 1);
      const ctx = oc.getContext('2d');
      if (ctx) {
        ctx.fillRect(0, 0, 1, 1);
        blob = await oc.convertToBlob({ type: 'image/webp' });
      }
    } else if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillRect(0, 0, 1, 1);
        blob = await new Promise<Blob | null>(resolve =>
          c.toBlob(resolve, 'image/webp'),
        );
      }
    }

    return blob?.type === 'image/webp';
  } catch {
    return false;
  }
}
