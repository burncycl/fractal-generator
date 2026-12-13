// Named flame styles: the `style` / `styles` generator options. (See
// flameStyles.shared.ts for how the flame-style tests are split over files.)

import { describe, it, expect } from 'vitest';
import {
  randomizeFlameGenomeWithView, randomizeFlamePreset, flameStyleOrder,
  FLAME_STYLES, FLAME_STYLE_INFO,
} from '../src/flame/randomizeFlame.js';
import type { FlameStyle } from '../src/flame/randomizeFlame.js';
import { forced, presetJson as json } from './flameStyles.shared.js';

describe('flame styles — choosing a set of styles', () => {
  it('`styles: [s]` is the same as `style: s`', () => {
    for (const style of FLAME_STYLES) {
      expect(json({ styles: [style] })(7), style).toBe(json({ style })(7));
    }
  });

  // 'listing every style is the same as passing no option, seed for seed' is in
  // flameStyles.everyStyle.test.ts: on its own it takes as long as this whole file.

  it('draws only from the allowed set', () => {
    const allowed: FlameStyle[] = ['nebula', 'shell', 'plume'];
    const seen = new Set<string>();
    for (let seed = 40; seed < 64; seed++) {
      const p = randomizeFlameGenomeWithView(seed, { styles: allowed });
      expect(allowed as string[]).toContain(p.style);
      seen.add(p.style);
    }
    expect(seen.size).toBe(allowed.length);
  });

  it('names the preset after the style actually drawn from the set', () => {
    const allowed: FlameStyle[] = ['aurora', 'rosette'];
    for (let seed = 70; seed < 76; seed++) {
      const { style } = randomizeFlameGenomeWithView(seed, { styles: allowed });
      const preset = randomizeFlamePreset(seed, { styles: allowed });
      expect(preset.name).toBe(`${FLAME_STYLE_INFO[style as FlameStyle].label} #${seed}`);
    }
  });

  it('`style` wins over `styles`; unknown ids are ignored', () => {
    expect(json({ style: 'shell', styles: ['silk', 'veil'] })(9)).toBe(json({ style: 'shell' })(9));
    const withJunk = ['no-such-style', 'nebula'] as unknown as FlameStyle[];
    expect(json({ styles: withJunk })(9)).toBe(json({ style: 'nebula' })(9));
    const onlyJunk = ['no-such-style'] as unknown as FlameStyle[];
    expect(json({ styles: onlyJunk })(9)).toBe(json()(9));
  });

  it('spends the same structural draws whatever the restriction (palette and rotation match)', () => {
    // style → palette → rotation: the two draws after the style are untouched by
    // which styles were allowed.
    for (const seed of [3, 8, 15]) {
      const plain = randomizeFlameGenomeWithView(seed);
      for (const style of ['silk', 'nebula', 'shell'] as const) {
        const g = forced(style, seed);
        expect(g.genome.palette).toBe(plain.genome.palette);
        expect(g.view.rotation).toBe(plain.view.rotation);
      }
    }
  });

  it('falls back through the other allowed styles before any that was excluded', () => {
    expect(flameStyleOrder('shell', ['plume', 'shell', 'nebula'])).toEqual([
      'shell', 'plume', 'nebula', 'silk', 'fan', 'foam', 'veil', 'rosette', 'aurora',
    ]);
    const any = flameStyleOrder('veil', FLAME_STYLES);
    expect(any[0]).toBe('veil');
    expect([...any].sort()).toEqual([...FLAME_STYLES].sort());
    expect(new Set(any).size).toBe(FLAME_STYLES.length);
  });
});
