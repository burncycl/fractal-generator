import { describe, it, expect } from 'vitest';
import { selectRTPrecision, selectRTFilter } from '../src/renderer/RenderTarget.js';
import type { RendererCapabilities } from '../src/renderer/Renderer.js';

function mockCaps(
  precision: RendererCapabilities['colorTargetPrecision'],
  floatLinear = true,
): RendererCapabilities {
  return {
    maxTextureSize: 4096,
    maxRenderbufferSize: 4096,
    colorTargetPrecision: precision,
    supportsFloatLinearFiltering: floatLinear,
    supportsWebPEncode: false,
    supportsHighResExport: true,
  };
}

describe('selectRTPrecision', () => {
  it('uses rgba32f when float targets are available', () => {
    expect(selectRTPrecision(mockCaps('rgba32f'))).toBe('rgba32f');
  });

  it('uses rgba16f when only half-float is available', () => {
    expect(selectRTPrecision(mockCaps('rgba16f'))).toBe('rgba16f');
  });

  it('falls back to rgba8 when float targets are unavailable (mocked)', () => {
    expect(selectRTPrecision(mockCaps('rgba8', false))).toBe('rgba8');
  });

  it('allocates the precision tier reported by capabilities', () => {
    // The RT must use exactly the tier capabilities say — no override or promotion.
    const caps = mockCaps('rgba8', false);
    expect(selectRTPrecision(caps)).toBe(caps.colorTargetPrecision);
  });
});

describe('selectRTFilter', () => {
  it('returns linear for rgba16f (always safe)', () => {
    expect(selectRTFilter('rgba16f', mockCaps('rgba16f'))).toBe('linear');
  });

  it('returns linear for rgba8', () => {
    expect(selectRTFilter('rgba8', mockCaps('rgba8', false))).toBe('linear');
  });

  it('returns linear for rgba32f when float linear is supported', () => {
    expect(selectRTFilter('rgba32f', mockCaps('rgba32f', true))).toBe('linear');
  });

  it('returns nearest for rgba32f when float linear is NOT supported', () => {
    expect(selectRTFilter('rgba32f', mockCaps('rgba32f', false))).toBe('nearest');
  });
});
