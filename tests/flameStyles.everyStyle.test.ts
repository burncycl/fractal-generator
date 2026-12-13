// Named flame styles: allowing every style is the same as not restricting the draw.
// One test, in a file of its own because it is the longest of the flame-style tests
// (see flameStyles.shared.ts for the split).

import { describe, it, expect } from 'vitest';
import { FLAME_STYLES } from '../src/flame/randomizeFlame.js';
import { presetJson as json } from './flameStyles.shared.js';

describe('flame styles — choosing a set of styles', () => {
  it('listing every style is the same as passing no option, seed for seed', () => {
    const all      = [...FLAME_STYLES];
    const shuffled = [...all].reverse();
    for (let seed = 20; seed < 32; seed++) {
      const plain = json()(seed);
      expect(json({ styles: all })(seed)).toBe(plain);
      expect(json({ styles: shuffled })(seed)).toBe(plain);   // order of the list is irrelevant
      expect(json({})(seed)).toBe(plain);
      expect(json({ styles: [] })(seed)).toBe(plain);         // empty = Any
    }
  });
});
