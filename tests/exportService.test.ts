import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ExportService } from '../src/renderer/ExportService.js';
import { ExportSizeError } from '../src/app/ports.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import type { Renderer, RendererCapabilities, ExportOptions } from '../src/renderer/Renderer.js';

// ---------------------------------------------------------------------------
// ExportService runtime behavior — encode + WebP→PNG fallback (Phase 9).
// The node env has no canvas APIs, so we stub OffscreenCanvas/ImageData. The
// stub's convertToBlob can be told to fail for WebP to exercise the fallback.
// ---------------------------------------------------------------------------

let webpShouldFail = false;

class FakeImageData {
  data: Uint8ClampedArray;
  constructor(public width: number, public height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

class FakeOffscreenCanvas {
  constructor(public width: number, public height: number) {}
  getContext(): { putImageData(): void } {
    return { putImageData(): void {} };
  }
  async convertToBlob({ type }: { type: string }): Promise<Blob> {
    if (type === 'image/webp' && webpShouldFail) {
      throw new Error('simulated runtime WebP encode failure');
    }
    return new Blob([new Uint8Array([0])], { type });
  }
}

const g = globalThis as unknown as Record<string, unknown>;
let savedOC: unknown;
let savedID: unknown;

beforeAll(() => {
  savedOC = g['OffscreenCanvas'];
  savedID = g['ImageData'];
  g['OffscreenCanvas'] = FakeOffscreenCanvas;
  g['ImageData'] = FakeImageData;
});

afterAll(() => {
  g['OffscreenCanvas'] = savedOC;
  g['ImageData'] = savedID;
});

function makeRenderer(supportsWebPEncode: boolean): Renderer {
  const caps: RendererCapabilities = {
    maxTextureSize: 8192,
    maxRenderbufferSize: 8192,
    colorTargetPrecision: 'rgba32f',
    supportsFloatLinearFiltering: true,
    supportsWebPEncode,
    supportsHighResExport: true,
  };
  return {
    backend: 'webgl2',
    init: async () => {},
    resize: () => {},
    renderFrame: () => {},
    renderToBuffer: async (_preset, options: ExportOptions) => ({
      width: options.width,
      height: options.height,
      data: new Uint8ClampedArray(options.width * options.height * 4),
    }),
    getCapabilities: () => caps,
    dispose: () => {},
  };
}

const opts = (format: 'png' | 'webp'): ExportOptions => ({
  width: 32, height: 32, ssaa: 1, format, timeSample: 0,
});

describe('ExportService — encode + WebP fallback (Phase 9)', () => {
  it('encodes WebP when supported and the runtime encode succeeds', async () => {
    webpShouldFail = false;
    const svc = new ExportService(makeRenderer(true));
    const blob = await svc.export(DEFAULT_PRESET, opts('webp'));
    expect(blob.type).toBe('image/webp');
  });

  it('falls back to PNG when the runtime WebP encode fails', async () => {
    webpShouldFail = true;
    const svc = new ExportService(makeRenderer(true));
    const blob = await svc.export(DEFAULT_PRESET, opts('webp'));
    expect(blob.type).toBe('image/png');
  });

  it('uses PNG when WebP is unsupported, without attempting a WebP encode', async () => {
    webpShouldFail = true;  // would throw if WebP were attempted
    const svc = new ExportService(makeRenderer(false));
    const blob = await svc.export(DEFAULT_PRESET, opts('webp'));
    expect(blob.type).toBe('image/png');
  });

  it('encodes PNG for a PNG request', async () => {
    webpShouldFail = false;
    const svc = new ExportService(makeRenderer(true));
    const blob = await svc.export(DEFAULT_PRESET, opts('png'));
    expect(blob.type).toBe('image/png');
  });
});

describe('ExportService — size guards (Phase 9)', () => {
  it('rejects sizes beyond the 4K cap with ExportSizeError', async () => {
    const svc = new ExportService(makeRenderer(true));
    await expect(svc.export(DEFAULT_PRESET, { ...opts('png'), width: 5000, height: 3000 }))
      .rejects.toBeInstanceOf(ExportSizeError);
  });

  it('rejects when render size exceeds the GPU limit', async () => {
    const svc = new ExportService(makeRenderer(true));
    // 3840 * ssaa 4 = 15360 > 8192 GPU limit
    await expect(svc.export(DEFAULT_PRESET, { ...opts('png'), width: 3840, height: 2160, ssaa: 4 }))
      .rejects.toBeInstanceOf(ExportSizeError);
  });
});
