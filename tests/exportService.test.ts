import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ExportService, JPEG_QUALITY } from '../src/renderer/ExportService.js';
import { ExportSizeError } from '../src/app/ports.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import type { Renderer, RendererCapabilities, ExportOptions } from '../src/renderer/Renderer.js';

// ---------------------------------------------------------------------------
// ExportService runtime behavior — encode + JPEG→PNG fallback (Phase 9).
// The node env has no canvas APIs, so we stub OffscreenCanvas/ImageData. The
// stub's convertToBlob records every encode request and can be told to make the
// JPEG encode throw, or to silently hand back a PNG blob (what an engine without
// a JPEG encoder does), to exercise the fallback.
// ---------------------------------------------------------------------------

type JpegBehaviour = 'ok' | 'throw' | 'silent-png';
let jpegBehaviour: JpegBehaviour = 'ok';
let encodeCalls: Array<{ type: string; quality?: number }> = [];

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
  async convertToBlob({ type, quality }: { type: string; quality?: number }): Promise<Blob> {
    encodeCalls.push({ type, quality });
    if (type === 'image/jpeg' && jpegBehaviour === 'throw') {
      throw new Error('simulated runtime JPEG encode failure');
    }
    if (type === 'image/jpeg' && jpegBehaviour === 'silent-png') {
      return new Blob([new Uint8Array([0])], { type: 'image/png' });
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

beforeEach(() => {
  jpegBehaviour = 'ok';
  encodeCalls = [];
});

function makeRenderer(): Renderer {
  const caps: RendererCapabilities = {
    maxTextureSize: 8192,
    maxRenderbufferSize: 8192,
    colorTargetPrecision: 'rgba32f',
    supportsFloatLinearFiltering: true,
    supportsHighResExport: true,
  };
  return {
    backend: 'webgl2',
    init: async () => {},
    resize: () => {},
    renderFrame: () => {},
    getRenderProgress: () => ({ phase: 'done', fraction: 1 }),
    renderToBuffer: async (_preset, options: ExportOptions) => ({
      width: options.width,
      height: options.height,
      data: new Uint8ClampedArray(options.width * options.height * 4),
    }),
    getCapabilities: () => caps,
    dispose: () => {},
  };
}

const opts = (format: 'png' | 'jpeg'): ExportOptions => ({
  width: 32, height: 32, ssaa: 1, format, timeSample: 0,
});

describe('ExportService — encode + JPEG fallback (Phase 9)', () => {
  it('encodes JPEG when the runtime encode succeeds', async () => {
    const svc = new ExportService(makeRenderer());
    const blob = await svc.export(DEFAULT_PRESET, opts('jpeg'));
    expect(blob.type).toBe('image/jpeg');
  });

  it('requests the JPEG encode at quality 0.95', async () => {
    expect(JPEG_QUALITY).toBe(0.95);
    const svc = new ExportService(makeRenderer());
    await svc.export(DEFAULT_PRESET, opts('jpeg'));
    expect(encodeCalls).toEqual([{ type: 'image/jpeg', quality: 0.95 }]);
  });

  it('falls back to PNG when the runtime JPEG encode fails', async () => {
    jpegBehaviour = 'throw';
    const svc = new ExportService(makeRenderer());
    const blob = await svc.export(DEFAULT_PRESET, opts('jpeg'));
    expect(blob.type).toBe('image/png');
    expect(encodeCalls.map(c => c.type)).toEqual(['image/jpeg', 'image/png']);
  });

  it('falls back to PNG when the JPEG encode returns a non-JPEG blob', async () => {
    jpegBehaviour = 'silent-png';
    const svc = new ExportService(makeRenderer());
    const blob = await svc.export(DEFAULT_PRESET, opts('jpeg'));
    expect(blob.type).toBe('image/png');
    expect(encodeCalls.map(c => c.type)).toEqual(['image/jpeg', 'image/png']);
  });

  it('encodes PNG for a PNG request, without attempting a JPEG encode', async () => {
    jpegBehaviour = 'throw';  // would throw if JPEG were attempted
    const svc = new ExportService(makeRenderer());
    const blob = await svc.export(DEFAULT_PRESET, opts('png'));
    expect(blob.type).toBe('image/png');
    expect(encodeCalls).toEqual([{ type: 'image/png', quality: undefined }]);
  });
});

describe('ExportService — size guards (Phase 9)', () => {
  it('allows portrait phone wallpaper sizes up to 2160×3840', async () => {
    const svc = new ExportService(makeRenderer());
    const blob = await svc.export(DEFAULT_PRESET, { ...opts('png'), width: 1170, height: 2532 });
    expect(blob.type).toBe('image/png');
  });

  it('rejects sizes beyond the 4K cap with ExportSizeError', async () => {
    const svc = new ExportService(makeRenderer());
    await expect(svc.export(DEFAULT_PRESET, { ...opts('png'), width: 5000, height: 3000 }))
      .rejects.toBeInstanceOf(ExportSizeError);
  });

  it('applies the same size guard to a JPEG request, before any encode', async () => {
    const svc = new ExportService(makeRenderer());
    await expect(svc.export(DEFAULT_PRESET, { ...opts('jpeg'), width: 5000, height: 3000 }))
      .rejects.toBeInstanceOf(ExportSizeError);
    expect(encodeCalls).toEqual([]);
  });

  it('rejects when render size exceeds the GPU limit', async () => {
    const svc = new ExportService(makeRenderer());
    // 3840 * ssaa 4 = 15360 > 8192 GPU limit
    await expect(svc.export(DEFAULT_PRESET, { ...opts('png'), width: 3840, height: 2160, ssaa: 4 }))
      .rejects.toBeInstanceOf(ExportSizeError);
  });
});
