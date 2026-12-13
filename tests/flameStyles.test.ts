// Named flame styles: the menu table, and what each of the styles added with the
// larger reference set is built from. The rest of the flame-style tests are in the
// sibling files listed in flameStyles.shared.ts.

import { describe, it, expect } from 'vitest';
import {
  randomizeFlameGenomeWithView,
  FLAME_STYLES, FLAME_STYLE_INFO, FLAME_STYLE_WEIGHTS,
} from '../src/flame/randomizeFlame.js';
import { iterate } from '../src/flame/chaosGame.js';
import { forced, SEEDS, describeSeedRange } from './flameStyles.shared.js';

const NEW_STYLES = ['rosette', 'nebula', 'aurora', 'shell'] as const;

describe('flame styles — the menu table', () => {
  it('keeps the original five ids first and in order (ids are appended, never reordered)', () => {
    expect(FLAME_STYLES.slice(0, 5)).toEqual(['silk', 'fan', 'plume', 'foam', 'veil']);
    expect(new Set(FLAME_STYLES).size).toBe(FLAME_STYLES.length);
  });

  it('names every style: a short Title-case label and a one-line hint', () => {
    const labels = new Set<string>();
    for (const style of FLAME_STYLES) {
      const info = FLAME_STYLE_INFO[style];
      expect(info.label).toMatch(/^[A-Z][a-z]+$/);
      expect(info.hint.length).toBeGreaterThan(10);
      expect(info.hint).not.toMatch(/\n/);
      labels.add(info.label);
    }
    expect(labels.size).toBe(FLAME_STYLES.length);
    expect(Object.keys(FLAME_STYLE_INFO).sort()).toEqual([...FLAME_STYLES].sort());
  });

  it('puts every style in the default draw, none of them rare', () => {
    const weights = FLAME_STYLES.map(s => FLAME_STYLE_WEIGHTS[s]);
    expect(Math.min(...weights)).toBeGreaterThan(0);
    expect(Math.max(...weights) / Math.min(...weights)).toBeLessThanOrEqual(2);
  });

  it('a plain generate reaches every style', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 90 && seen.size < FLAME_STYLES.length; seed++) {
      seen.add(randomizeFlameGenomeWithView(seed).style);
    }
    expect([...seen].sort()).toEqual([...FLAME_STYLES].sort());
  });
});

// The first five styles are in flameStyles.original.test.ts. These share the
// generated flames with the construction tests below.
describeSeedRange(FLAME_STYLES.slice(5));

describe('flame styles — construction of the new styles', () => {
  it('rosette: exactly symmetric about the centre, and framed on it', () => {
    for (const seed of SEEDS) {
      const g = forced('rosette', seed);
      expect(g.view.center).toEqual([0, 0]);
      // An n-fold symmetric density has its centroid at the centre. (One rotation
      // xform instead of rotated seeds gives one bright arm and fails this.)
      // Many samples: an orbit rides the flow for ~50–100 steps between seeds, so
      // consecutive samples are far from independent.
      const n = 400_000;
      const s = iterate(g.genome, seed, n);
      let mx = 0, my = 0, r2 = 0, used = 0;
      for (let i = 0; i < n; i++) {
        const x = s[i * 3], y = s[i * 3 + 1];
        if (x * x + y * y > 100) continue;          // an inverting lens throws a few far out
        mx += x; my += y; r2 += x * x + y * y; used++;
      }
      const offCentre = Math.hypot(mx / used, my / used) / Math.sqrt(r2 / used);
      expect(offCentre, `seed ${seed}`).toBeLessThan(0.04);
    }
  });

  it('rosette: every seed xform comes in equal-weight rotated copies', () => {
    for (const seed of SEEDS) {
      const { genome } = forced('rosette', seed);
      const byWeight = new Map<string, number>();
      for (const xf of genome.xforms) {
        const det = xf.coefs[0] * xf.coefs[4] - xf.coefs[1] * xf.coefs[3];
        if (det > 0.5) continue;                     // the shared flow xforms
        const key = xf.weight.toPrecision(10);
        byWeight.set(key, (byWeight.get(key) ?? 0) + 1);
      }
      const copies = [...byWeight.values()];
      expect(copies.length).toBeGreaterThan(0);
      expect(Math.min(...copies), `seed ${seed}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('nebula: a few overlapping, mostly linear contractions that fill the frame', () => {
    for (const seed of SEEDS) {
      const { genome, composition } = forced('nebula', seed);
      expect(genome.xforms.length).toBeGreaterThanOrEqual(3);
      expect(genome.xforms.length).toBeLessThanOrEqual(5);
      expect(genome.finalXform).toBeUndefined();
      for (const xf of genome.xforms) {
        expect(xf.variations[0].name).toBe('linear');
        expect(xf.variations[0].amount).toBeGreaterThan(0.6);
        // Rings and loops belong to veil, not to a cloud.
        expect(['spherical', 'spiral', 'polar', 'handkerchief']).not.toContain(xf.variations[1].name);
      }
      expect(composition!.coverage, `seed ${seed}`).toBeGreaterThan(0.6);
    }
  });

  it('aurora: soft line seeds (gaussian blur shaped by a post-affine) on a continuous flow', () => {
    for (const seed of SEEDS) {
      const { genome } = forced('aurora', seed);
      const curtains = genome.xforms.filter(xf => xf.variations[0].name === 'gaussian_blur');
      expect(curtains.length).toBeGreaterThanOrEqual(2);
      for (const c of curtains) {
        expect(c.post).toBeDefined();
        const [a, b, , d, e] = c.post!;
        const along  = Math.hypot(a, d);
        const across = Math.hypot(b, e);
        expect(across).toBeLessThan(along);          // a line, not a blob
        expect(across).toBeGreaterThanOrEqual(0.05); // thick enough to start softly
      }
      // Light, not line: the colours are gathered into one stretch of the palette
      // (the brightest), never spread to its dark end.
      const colours = genome.xforms.map(xf => xf.color);
      expect(Math.max(...colours) - Math.min(...colours)).toBeLessThanOrEqual(0.4 + 1e-9);
      // The flow: five commuting near-identity powers per layer.
      const flows = genome.xforms.filter(xf => {
        const det = xf.coefs[0] * xf.coefs[4] - xf.coefs[1] * xf.coefs[3];
        return xf.variations[0].name === 'linear' && det > 0.9;
      });
      expect(flows.length % 5).toBe(0);
      expect(flows.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('shell: one stepped flow with a real turn per step, fed by blurred petals; no lens', () => {
    for (const seed of SEEDS) {
      const { genome } = forced('shell', seed);
      const flow = [...genome.xforms].sort((a, b) => b.weight - a.weight)[0];
      expect(flow.variations).toEqual([{ name: 'linear', amount: 1 }]);
      expect(flow.weight).toBeGreaterThan(0.85);
      const petals = genome.xforms.filter(xf => ['blur', 'gaussian_blur'].includes(xf.variations[0].name));
      expect(petals.length).toBeGreaterThanOrEqual(1);
      for (const p of petals) expect(p.post).toBeDefined();
      expect(genome.finalXform).toBeUndefined();
    }
  });

  it('the new styles all carry the flam3 render defaults and a designed gradient', () => {
    for (const style of NEW_STYLES) {
      const { genome } = forced(style, 1);
      expect(genome.deRadius).toBeCloseTo(9);
      expect(genome.deMinRadius).toBe(0);
      expect(genome.palette.startsWith('grad-')).toBe(true);
      expect(genome.gamma).toBeGreaterThanOrEqual(2.2);
      expect(genome.gamma).toBeLessThanOrEqual(4);
    }
  });
});
