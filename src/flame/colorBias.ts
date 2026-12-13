// Palette-swatch color biasing for flame genomes (UI feature — no render code).
//
// The flame palette [0,1] is quantized into FLAME_SWATCH_COUNT equal cells —
// 256, matching the palette LUT resolution, so every LUT entry is individually
// tunable. The user paints cells on/off; biasFlameColors() remaps each xform's
// color coordinate into the union of the ON cell intervals, order-preserving:
// the original coordinate's position in [0,1] becomes the same fractional
// position along the *concatenation* of the ON intervals. Structure is
// untouched (only xform.color moves), color variety survives (distinct inputs
// stay distinct), and the all-ON default is the identity map (untouched flame).
//
// Pure functions of (base colors, selection) — always applied to the flame's
// ORIGINAL colors, never cumulatively, so toggling is lossless and
// deterministic (G4: no rng, no time).

import type { FlamePaletteName } from '../app/preset.js';
import { isLutPaletteName, getFlamePaletteBytes } from './flamePalettes.js';
import { PALETTES } from '../shaders/palettes.js';

export const FLAME_SWATCH_COUNT = 256;

// Sample a flame palette at t ∈ [0,1] → [r,g,b] bytes (0–255).
// Mirrors FlamePass._getPaletteLUT: LUT palettes (cmap / gradient) use their
// 256-entry LUT; IQ-cosine palettes use the canonical formula from palettes.ts.
export function flamePaletteRgb(name: FlamePaletteName, t: number): [number, number, number] {
  const tc = Math.min(Math.max(t, 0), 1);
  if (isLutPaletteName(name)) {
    const bytes = getFlamePaletteBytes(name);   // 768 bytes = 256 × RGB
    const i = Math.min(255, Math.floor(tc * 256)) * 3;
    return [bytes[i], bytes[i + 1], bytes[i + 2]];
  }
  const pal = PALETTES[name as keyof typeof PALETTES];
  const chan = (j: 0 | 1 | 2): number => {
    const v = pal.a[j] + pal.b[j] * Math.cos(2 * Math.PI * (pal.c[j] * tc + pal.d[j]));
    return Math.round(Math.min(Math.max(v, 0), 1) * 255);
  };
  return [chan(0), chan(1), chan(2)];
}

// Remap base color coordinates into the union of selected swatch intervals.
// No selection → base colors unchanged. See module header for semantics.
export function biasFlameColors(
  base: readonly number[],
  selected: readonly boolean[],
): number[] {
  const n = selected.length;
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    if (selected[i]) intervals.push([i / n, (i + 1) / n]);
  }
  if (intervals.length === 0) return [...base];

  const total = intervals.length / n;  // concatenated length of selected spans
  return base.map(b => {
    let t = Math.min(Math.max(b, 0), 1) * total;
    for (const [start, end] of intervals) {
      const len = end - start;
      if (t <= len) return start + t;
      t -= len;
    }
    return intervals[intervals.length - 1][1];  // t == total (b == 1) fp edge
  });
}
