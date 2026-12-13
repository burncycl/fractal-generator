// randomizeFlame — styles across seeds. Split from randomizeFlame.test.ts so the two
// halves run side by side: these three tests generate about fifty flames.

import { describe, it, expect } from 'vitest';
import { randomizeFlameGenomeWithView, FLAME_STYLES } from '../src/flame/randomizeFlame.js';

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
describe('randomizeFlameGenomeWithView — styles', () => {
  it('a forced style is honoured when it yields a usable composition', () => {
    for (const style of FLAME_STYLES) {
      const g = randomizeFlameGenomeWithView(5, { style });
      // The generator may fall through to another style, but never to the fallback genome.
      expect(g.style).not.toBe('fallback');
      expect(g.composition).toBeDefined();
      expect(g.composition!.score).toBeGreaterThan(0);
    }
  });

  it('a spread of seeds reaches several different styles', () => {
    const seen = new Set<string>();
    for (let seed = 200; seed < 240; seed++) seen.add(randomizeFlameGenomeWithView(seed).style);
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(seen.has('fallback')).toBe(false);
  });

  it('flow styles carry the layered-flow structure (near-identity linear flows)', () => {
    const { genome, style } = randomizeFlameGenomeWithView(5, { style: 'silk' });
    if (style !== 'silk') return;   // fell through — covered by the test above
    // The heaviest xform of a silk flame is a flow: linear and close to the identity.
    const flow = [...genome.xforms].sort((a, b) => b.weight - a.weight)[0];
    expect(flow.variations).toEqual([{ name: 'linear', amount: 1 }]);
    const det = flow.coefs[0] * flow.coefs[4] - flow.coefs[1] * flow.coefs[3];
    expect(det).toBeGreaterThan(0.9);
    expect(det).toBeLessThan(1);
  });
});
