// Shared by the flameStyles*.test.ts files.
//
// The flame-style tests are spread over several files because vitest runs files side
// by side but the tests inside one file one after another, and nearly all of their
// time is the generator probing the chaos game (~0.2 s a call):
//   flameStyles.test.ts            the menu table; the styles added after the first
//                                  five on a seed range, and what they are built from
//   flameStyles.original.test.ts   the first five styles on a seed range
//   flameStyles.sets.test.ts       choosing a set of styles
//   flameStyles.everyStyle.test.ts listing every style = no option (one long test)

import { describe, it, expect } from 'vitest';
import {
  randomizeFlameGenomeWithView, randomizeFlamePreset, FLAME_STYLE_INFO,
} from '../src/flame/randomizeFlame.js';
import type { FlameStyle, GeneratedFlame } from '../src/flame/randomizeFlame.js';
import { PresetSchema } from '../src/schema/preset.js';

// Generation probes the chaos game (~0.2 s a call): build each (style, seed) once.
const cache = new Map<string, GeneratedFlame>();
export function forced(style: FlameStyle, seed: number): GeneratedFlame {
  const key = `${style}:${seed}`;
  let g = cache.get(key);
  if (!g) { g = randomizeFlameGenomeWithView(seed, { style }); cache.set(key, g); }
  return g;
}

export const SEEDS = [1, 2, 3, 4, 5, 6];

/** Stringified preset for a seed, under one set of generator options. */
export const presetJson = (opts?: Parameters<typeof randomizeFlamePreset>[1]) =>
  (seed: number): string => JSON.stringify(randomizeFlamePreset(seed, opts));

/**
 * The per-style checks, for some of the styles. Two files call this, with
 * `FLAME_STYLES.slice(0, 5)` and `FLAME_STYLES.slice(5)`: between them every
 * style is covered, including any appended later.
 */
export function describeSeedRange(styles: readonly FlameStyle[]): void {
  describe('flame styles — every style on a seed range', () => {
    for (const style of styles) {
      it(`"${style}" is honoured, scores above the floor and stays a sane size`, () => {
        for (const seed of SEEDS) {
          const g = forced(style, seed);
          expect(g.style, `seed ${seed}`).toBe(style);
          expect(g.composition!.score, `seed ${seed}`).toBeGreaterThan(0.22);
          expect(g.genome.xforms.length, `seed ${seed}`).toBeLessThanOrEqual(96);
          const total = g.genome.xforms.reduce((sum, xf) => sum + xf.weight, 0);
          expect(total).toBeCloseTo(1, 5);
        }
      });

      it(`"${style}" is deterministic and names the preset after its label`, () => {
        const a = randomizeFlamePreset(11, { style });
        const b = randomizeFlamePreset(11, { style });
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
        expect(a.name).toBe(`${FLAME_STYLE_INFO[style].label} #11`);
        expect(PresetSchema.safeParse(a).success).toBe(true);
        // The style is a generator input, not part of the saved design.
        expect((a as unknown as Record<string, unknown>)['style']).toBeUndefined();
        expect((a.flame as unknown as Record<string, unknown>)['style']).toBeUndefined();
      });
    }
  });
}