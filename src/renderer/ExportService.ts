import type { Exporter } from '../app/ports.js';
import type { Renderer, ExportOptions } from './Renderer.js';
import type { FractalPreset } from '../app/preset.js';
import { ExportSizeError } from '../app/ports.js';

// Encoder quality for JPEG export (0..1). High enough that fine flame filaments and
// smooth gradients survive without visible blocking.
export const JPEG_QUALITY = 0.95;

// ExportService — Exporter port adapter (AD-9).
// Wraps Renderer.renderToBuffer (Phase 6) and encodes the result to a Blob via OffscreenCanvas.
// This is the ONLY place that calls renderToBuffer for export; Phase 9 introduces no new pixel path.
export class ExportService implements Exporter {
  constructor(private readonly renderer: Renderer) {}

  async export(preset: FractalPreset, options: ExportOptions): Promise<Blob> {
    const caps = this.renderer.getCapabilities();
    const { width, height, ssaa, format } = options;

    // ssaa must be ≥ 1; ssaa=0 would bypass the GPU limit check and produce a 1-pixel super-sample.
    if (!Number.isFinite(ssaa) || ssaa < 1) {
      throw new ExportSizeError(`Invalid export SSAA value (${ssaa}); must be ≥ 1.`);
    }

    // 4K hard cap — orientation-agnostic so both landscape (3840×2160) and
    // portrait phone wallpapers (up to 2160×3840) are supported.
    const longSide  = Math.max(width, height);
    const shortSide = Math.min(width, height);
    if (longSide > 3840 || shortSide > 2160) {
      throw new ExportSizeError('Export size exceeds the 4K (3840×2160 or 2160×3840) maximum.');
    }

    // GPU size limit — check BEFORE allocating (G7)
    const renderW = width  * ssaa;
    const renderH = height * ssaa;
    const gpuLimit = Math.min(caps.maxTextureSize, caps.maxRenderbufferSize);
    if (renderW > gpuLimit || renderH > gpuLimit) {
      throw new ExportSizeError(
        `Export size exceeds this GPU's limit of ${gpuLimit}×${gpuLimit}`,
      );
    }

    const buf = await this.renderer.renderToBuffer(preset, options);

    const oc  = new OffscreenCanvas(buf.width, buf.height);
    const ctx = oc.getContext('2d');
    if (!ctx) throw new Error('ExportService: failed to get 2d context from OffscreenCanvas');
    const id = new ImageData(buf.width, buf.height);
    id.data.set(buf.data);
    ctx.putImageData(id, 0, 0);

    // Encode: JPEG at JPEG_QUALITY when requested. An engine that cannot encode JPEG
    // either throws or silently hands back a blob of another type (PNG), so both are
    // treated as failure and the export falls back to PNG. The UI inspects the
    // returned blob.type and notifies the user when a fallback occurred.
    if (format === 'jpeg') {
      try {
        const blob = await oc.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
        if (blob.type === 'image/jpeg') return blob;
      } catch {
        // fall through to PNG
      }
    }

    return oc.convertToBlob({ type: 'image/png' });
  }
}
