import { describe, it, expect } from 'vitest';
import {
  isMobileViewport, detectDeviceExportSize, resolutionPresetsFor,
  EXPORT_LONG_MAX, EXPORT_SHORT_MAX,
} from '../src/app/viewport.js';

describe('isMobileViewport', () => {
  it('detects narrow phone viewports regardless of pointer type', () => {
    expect(isMobileViewport(390, 844, false)).toBe(true);
    expect(isMobileViewport(640, 900, false)).toBe(true);
    expect(isMobileViewport(1280, 720, false)).toBe(false);
  });

  it('detects landscape phones / touch devices with coarse pointer', () => {
    expect(isMobileViewport(844, 390, true)).toBe(true);
    expect(isMobileViewport(1280, 720, false)).toBe(false);
  });
});

describe('detectDeviceExportSize', () => {
  it('computes native physical resolution for portrait phones', () => {
    expect(detectDeviceExportSize(393, 852, 3)).toEqual({ width: 1179, height: 2556 });
    expect(detectDeviceExportSize(412, 915, 2.625)).toEqual({ width: 1082, height: 2402 });
  });

  it('clamps extreme resolutions to the orientation-agnostic 4K cap', () => {
    const portrait = detectDeviceExportSize(1000, 2000, 3);
    expect(Math.max(portrait.width, portrait.height)).toBeLessThanOrEqual(EXPORT_LONG_MAX);
    expect(Math.min(portrait.width, portrait.height)).toBeLessThanOrEqual(EXPORT_SHORT_MAX);
    expect(portrait.height).toBeGreaterThan(portrait.width);
  });
});

describe('resolutionPresetsFor', () => {
  it('puts This device and portrait phone presets first on mobile', () => {
    const presets = resolutionPresetsFor(true, { width: 1170, height: 2532 });
    expect(presets[0]).toEqual(['This device (1170×2532)', '1170x2532']);
    // Deduplicates matching portrait preset
    expect(presets.filter(([, v]) => v === '1170x2532')).toHaveLength(1);
    expect(presets[1][1]).toBe('1080x2400');
    expect(presets[presets.length - 1][1]).toBe('custom');
  });

  it('keeps desktop sizes first on desktop while still offering phone sizes', () => {
    const presets = resolutionPresetsFor(false);
    expect(presets[0][1]).toBe('1920x1080');
    expect(presets.some(([, v]) => v === '1080x2400')).toBe(true);
    expect(presets[presets.length - 1][1]).toBe('custom');
  });
});
