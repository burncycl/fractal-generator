// One lookup for every flame palette family → a 256-entry RGB LUT.
//
// Flame palettes come in three families (FlamePaletteName):
//   IQ-cosine   — baked from the a + b·cos(2π(c·t + d)) formula (palettes.ts)
//   cmap-<n>    — Apophysis colour maps (cmapPalettes.ts)
//   grad-<name> — designed gradients (gradientPalettes.ts)
// All three are display-referred sRGB bytes. FlamePass uploads the LUT as an
// sRGB texture, so samples are linearised on the GPU and the colour the user
// sees in the palette strip is the colour the flame renders with.

import type { FlamePaletteName } from '../app/preset.js';
import { PALETTES } from '../shaders/palettes.js';
import { CMAP_NAMES, isCmapName, getCmapBytes } from './cmapPalettes.js';
import { GRADIENT_NAMES, isGradientName, getGradientBytes } from './gradientPalettes.js';

// Every LUT-backed (non-IQ) flame palette name.
export const LUT_PALETTE_NAMES: readonly string[] = [...GRADIENT_NAMES, ...CMAP_NAMES];

// True for palettes stored as a 256-entry LUT (cmap or gradient), false for IQ-cosine.
export function isLutPaletteName(name: string): boolean {
  return isCmapName(name) || isGradientName(name);
}

const _iqCache = new Map<string, Uint8Array>();

// 768 bytes (256 × RGB, sRGB-encoded) for any flame palette name.
// Throws on an unknown name.
export function getFlamePaletteBytes(name: FlamePaletteName): Uint8Array {
  if (isGradientName(name)) return getGradientBytes(name);
  if (isCmapName(name))     return getCmapBytes(name);

  let bytes = _iqCache.get(name);
  if (bytes) return bytes;
  const pal = PALETTES[name as keyof typeof PALETTES];
  if (pal === undefined) throw new Error(`Unknown flame palette: ${name}`);
  bytes = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    for (let c = 0; c < 3; c++) {
      const v = pal.a[c] + pal.b[c] * Math.cos(2 * Math.PI * (pal.c[c] * t + pal.d[c]));
      bytes[i * 3 + c] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
  }
  _iqCache.set(name, bytes);
  return bytes;
}
