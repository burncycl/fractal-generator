import { describe, it, expect } from 'vitest';
import {
  generateFractalPreset, probeView, scoreView, paletteDensity, smoothEscape, escapeDe,
  findIsland, exposure, fallbackScore, fractalStyleForSeed,
  FRACTAL_STYLES, FRACTAL_STYLE_INFO, FRACTAL_STYLE_WEIGHTS, EDGE_WIDTH,
  type FractalStyle,
} from '../src/randomizer/generateFractal.js';
import { PresetSchema } from '../src/schema/preset.js';
import { presetToUniforms } from '../src/renderer/uniforms.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import type { FractalPreset } from '../src/app/preset.js';

const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);

// Generating a preset probes many candidate views (~65 ms a call), and most tests
// below look at the same thirty seeds, so each preset is generated once and shared.
// That is sound because the generator is a pure function of (seed, options) — which
// 'is deterministic' pins with direct calls, as does every test that compares two
// ways of asking for the same image (the side under test is always generated afresh).
const plainCache = new Map<number, FractalPreset>();
/** `generateFractalPreset(seed)`, generated once per seed. */
const plain = (seed: number): FractalPreset => {
  let p = plainCache.get(seed);
  if (!p) { p = generateFractalPreset(seed); plainCache.set(seed, p); }
  return p;
};
const styledCache = new Map<string, FractalPreset>();
/** `generateFractalPreset(seed, { style })`, generated once per (seed, style). */
const styled = (seed: number, style: FractalStyle): FractalPreset => {
  const key = `${style}:${seed}`;
  let p = styledCache.get(key);
  if (!p) { p = generateFractalPreset(seed, { style }); styledCache.set(key, p); }
  return p;
};

const styleOf = (p: FractalPreset): FractalStyle => {
  const label = p.name.replace(/ #\d+$/, '');
  const style = FRACTAL_STYLES.find(s => FRACTAL_STYLE_INFO[s].label === label);
  if (!style) throw new Error(`no style labelled "${label}"`);
  return style;
};

const reprobe = (p: FractalPreset) => probeView(
  p.fractal.type === 'julia' ? p.fractal.juliaConstant : null,
  p.view.center, p.view.zoom, p.view.rotation,
);

describe('smoothEscape / escapeDe — CPU twins of the shader escape loop', () => {
  it('reports interior points as -1', () => {
    expect(smoothEscape(0, 0, null, 500)).toBe(-1);          // Mandelbrot main cardioid
    expect(smoothEscape(-1, 0, null, 500)).toBe(-1);         // period-2 bulb
    expect(smoothEscape(-0.12, 0.75, null, 500)).toBe(-1);   // period-3 bulb (no closed form)
  });

  it('escapes quickly far outside and slowly near the boundary', () => {
    const far  = smoothEscape(2, 2, null, 500);
    const near = smoothEscape(-0.7453, 0.1127, null, 500);   // seahorse valley
    expect(far).toBeGreaterThanOrEqual(0);
    expect(near).toBeGreaterThan(far + 10);
  });

  it('uses the Julia constant when one is given', () => {
    // z0 = 0 with constant k is the Mandelbrot orbit of k.
    expect(smoothEscape(0, 0, [0, 0], 500)).toBe(-1);
    expect(smoothEscape(0, 0, [2, 2], 500)).toBeCloseTo(smoothEscape(2, 2, null, 500), 10);
  });

  it('gives a distance estimate that never exceeds the true distance', () => {
    // On the real axis the nearest points of the set are the cusp at 0.25 (from the
    // right) and the antenna tip at −2 (from the left).
    for (const [x, d] of [[0.3, 0.05], [0.5, 0.25], [1.0, 0.75], [-2.05, 0.05], [-2.5, 0.5], [-3, 1]]) {
      const { count, de } = escapeDe(x, 0, null, 5000);
      expect(count).toBeGreaterThanOrEqual(0);
      expect(de, `x = ${x}`).toBeGreaterThan(0);
      expect(de, `x = ${x}`).toBeLessThanOrEqual(d * 1.0001);
    }
    // Away from the cusp it is close to the true distance, not merely below it.
    expect(escapeDe(-2.5, 0, null, 5000).de).toBeGreaterThan(0.5 * 0.9);
    expect(escapeDe(-2.05, 0, null, 5000).de).toBeGreaterThan(0.05 * 0.9);
    expect(escapeDe(0, 0, null, 500).de).toBe(0);            // interior
  });

  it('shrinks the distance estimate toward the boundary', () => {
    const a = escapeDe(0.26, 0, null, 2000).de;
    const b = escapeDe(0.30, 0, null, 2000).de;
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(b);
  });
});

describe('probeView / scoreView — rejects bad frames', () => {
  it('scores a frame that is all interior as 0', () => {
    const probe = probeView(null, [-0.2, 0], 40, 0);         // deep inside the cardioid
    expect(probe.interior).toBe(1);
    expect(scoreView(probe, 0.05)).toBe(0);
  });

  it('scores a featureless exterior frame as 0', () => {
    const probe = probeView(null, [3, 3], 200, 0);           // far from the set
    expect(probe.interior).toBe(0);
    expect(probe.edge).toBe(0);
    expect(scoreView(probe, 0.05)).toBe(0);
  });

  it('counts points inside the boundary line as dark, not lit', () => {
    // A seahorse-valley view: besides true interior there is a band the shader
    // draws in the interior colour, and the probe must see it the same way.
    const probe = probeView(null, [-0.7453, 0.1127], 60, 0);
    expect(probe.edge).toBeGreaterThan(0.01);
    const dark = Array.from(probe.grid).filter(v => v < 0).length / probe.grid.length;
    expect(dark).toBeCloseTo(probe.interior + probe.edge, 10);
    expect(probe.maxCount).toBeGreaterThanOrEqual(probe.p99);
  });

  it('scores a composed boundary view well above a rejected one', () => {
    const probe = probeView(null, [-1.354, 0.052], 13, 0);   // the shore of the period-2 disc
    expect(scoreView(probe, paletteDensity(probe, 1.5))).toBeGreaterThan(0.45);
  });

  it('rejects a view whose lit points need more iterations than the renderer spends', () => {
    const probe = probeView(null, [-1.354, 0.052], 13, 0);
    const scale = paletteDensity(probe, 1.5);
    expect(scoreView(probe, scale)).toBeGreaterThan(0);
    expect(scoreView({ ...probe, maxCount: 1400 }, scale)).toBe(0);
  });

  it('honours the dark-share band it is given', () => {
    const probe = probeView(null, [-1.354, 0.052], 13, 0);
    const scale = paletteDensity(probe, 1.5);
    const dark = probe.interior + probe.edge;
    expect(scoreView(probe, scale)).toBeGreaterThan(0);
    expect(scoreView(probe, scale, [0, 0, dark / 4, dark / 2])).toBe(0);      // too dark for this band
    expect(scoreView(probe, scale, [dark * 2, dark * 3, 0.9, 1])).toBe(0);    // not dark enough
  });

  it('paletteDensity spreads the requested passes over the visible escape counts', () => {
    const probe = probeView(null, [-0.7453, 0.1127], 60, 0);
    const scale = paletteDensity(probe, 3);
    expect(scale).toBeGreaterThanOrEqual(0.004);
    expect(scale).toBeLessThanOrEqual(0.5);
    expect(scale * Math.max(probe.p90 - probe.p10, 4)).toBeCloseTo(3, 5);
  });
});

describe('findIsland — miniature sets by Newton iteration', () => {
  it('finds the period-3 island on the antenna from a nearby point', () => {
    for (const start of [[-1.76, 0.004], [-1.7549, 0.001], [-1.752, -0.003]] as [number, number][]) {
      const island = findIsland(start);
      expect(island, `from ${start}`).not.toBeNull();
      // A start inside the island comes closest to closing at 6 or 9; the real period is 3.
      expect(island!.period).toBe(3);
      expect(island!.center[0]).toBeCloseTo(-1.7548776662, 8);
      expect(island!.center[1]).toBeCloseTo(0, 8);
      // The island is roughly 1/50 the size of the whole set.
      expect(island!.size).toBeGreaterThan(0.01);
      expect(island!.size).toBeLessThan(0.03);
    }
  });

  it('does not mistake the main cardioid or the period-2 disc for an island', () => {
    expect(findIsland([0.01, 0.01])).toBeNull();
    expect(findIsland([-1.01, 0.01])).toBeNull();
  });

  it('lands on a centre: the critical orbit returns to 0 after `period` steps', () => {
    const island = findIsland([-0.16, 1.03]);
    expect(island).not.toBeNull();
    let zx = 0, zy = 0;
    for (let n = 0; n < island!.period; n++) {
      const nx = zx * zx - zy * zy + island!.center[0];
      zy = 2 * zx * zy + island!.center[1];
      zx = nx;
    }
    expect(Math.hypot(zx, zy)).toBeLessThan(1e-7);
    expect(smoothEscape(island!.center[0], island!.center[1], null, 2000)).toBe(-1);
  });

  it('returns null where there is nothing to find', () => {
    expect(findIsland([3, 3])).toBeNull();                   // escapes at once: no period
  });
});

describe('styles', () => {
  it('have a menu label and a one-line hint each', () => {
    expect(FRACTAL_STYLES.length).toBeGreaterThanOrEqual(3);
    const labels = new Set<string>();
    for (const s of FRACTAL_STYLES) {
      expect(s).toMatch(/^[a-z]+$/);
      const info = FRACTAL_STYLE_INFO[s];
      expect(info.label).toMatch(/^[A-Z][A-Za-z ]{2,14}$/);
      expect(info.hint.length).toBeGreaterThan(10);
      expect(info.hint).not.toContain('\n');
      labels.add(info.label);
    }
    expect(labels.size).toBe(FRACTAL_STYLES.length);
  });

  it('are all in the default draw, none of them rare (weights within 2×)', () => {
    const w = FRACTAL_STYLES.map(s => FRACTAL_STYLE_WEIGHTS[s]);
    expect(Math.min(...w)).toBeGreaterThan(0);
    expect(Math.max(...w) / Math.min(...w)).toBeLessThanOrEqual(2);
  });

  it('all turn up when the seed chooses', () => {
    const seen = new Set(SEEDS.map(s => styleOf(plain(s))));
    expect(seen).toEqual(new Set(FRACTAL_STYLES));
  });

  it('name the preset after the style', () => {
    for (const style of FRACTAL_STYLES) {
      const p = generateFractalPreset(0xdeadbeef, { style });
      expect(p.name).toBe(`${FRACTAL_STYLE_INFO[style].label} #${0xdeadbeef}`);
      expect('style' in p).toBe(false);                      // no style field in the preset
    }
  });

  it('have a fallback view that composes', () => {
    for (const style of FRACTAL_STYLES) {
      expect(fallbackScore(style), style).toBeGreaterThan(0.3);
    }
  });
});

describe('style selection options', () => {
  it('{ style } and { styles: [style] } give the same preset', () => {
    for (const style of FRACTAL_STYLES) {
      for (const seed of [1, 7, 42]) {
        expect(generateFractalPreset(seed, { styles: [style] }))
          .toEqual(generateFractalPreset(seed, { style }));
      }
    }
  });

  it('a seed\'s image for a style does not depend on how the style was selected', () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const free = plain(seed);
      const style = styleOf(free);
      expect(generateFractalPreset(seed, { style })).toEqual(free);
      expect(generateFractalPreset(seed, { styles: [style] })).toEqual(free);
    }
  });

  it('with `styles`, the result is always one of them', () => {
    const subset: FractalStyle[] = [FRACTAL_STYLES[0], FRACTAL_STYLES[FRACTAL_STYLES.length - 1]];
    const seen = new Set<FractalStyle>();
    for (const seed of SEEDS) {
      const style = styleOf(generateFractalPreset(seed, { styles: subset }));
      expect(subset).toContain(style);
      expect(fractalStyleForSeed(seed, { styles: subset })).toBe(style);
      seen.add(style);
    }
    expect(seen.size).toBe(2);                               // and both are reachable
  });

  it('listing every style is exactly the same as giving no option', () => {
    const all = [...FRACTAL_STYLES];
    const shuffled = [...FRACTAL_STYLES].reverse();
    for (const seed of SEEDS.slice(0, 20)) {
      const free = plain(seed);
      expect(generateFractalPreset(seed, { styles: all })).toEqual(free);
      expect(generateFractalPreset(seed, { styles: shuffled })).toEqual(free);
    }
  });

  it('an empty list means all, and unknown ids are ignored', () => {
    for (const seed of [3, 11, 29]) {
      const free = plain(seed);
      expect(generateFractalPreset(seed, { styles: [] })).toEqual(free);
      expect(generateFractalPreset(seed, { styles: ['nope' as FractalStyle] })).toEqual(free);
      expect(generateFractalPreset(seed, { styles: ['nope' as FractalStyle, 'julia'] }))
        .toEqual(generateFractalPreset(seed, { style: 'julia' }));
    }
  });

  it('`style` wins when both are given', () => {
    expect(generateFractalPreset(5, { style: 'coast', styles: ['julia'] }))
      .toEqual(generateFractalPreset(5, { style: 'coast' }));
  });
});

describe('generateFractalPreset', () => {
  it('is deterministic: same seed ⇒ deep-equal preset', () => {
    for (const seed of [1, 7, 42, 0xdeadbeef]) {
      expect(generateFractalPreset(seed)).toEqual(generateFractalPreset(seed));
    }
  });

  it('different seeds give different images', () => {
    const views = new Set(SEEDS.map(s => JSON.stringify(plain(s).view)));
    expect(views.size).toBe(SEEDS.length);
  });

  it('always produces a schema-valid escape-time preset', () => {
    for (const seed of SEEDS) {
      const p = plain(seed);
      expect(() => PresetSchema.parse(p)).not.toThrow();
      expect(PresetSchema.parse(p)).toEqual(p);              // nothing stripped or defaulted
      expect(p.renderer).toBe('shader-fractal');
      expect(p.flame).toBeUndefined();
      expect(['mandelbrot', 'julia']).toContain(p.fractal.type);
      expect(p.color.mode).toBe('smoothIter');
      expect(() => presetToUniforms(p)).not.toThrow();
    }
  });

  it('produces both fractal types across seeds', () => {
    const types = new Set(SEEDS.map(s => plain(s).fractal.type));
    expect(types).toEqual(new Set(['mandelbrot', 'julia']));
  });

  it('turns on the grain-free rendering for every image', () => {
    for (const seed of SEEDS) {
      const p = plain(seed);
      expect(p.color.edgeWidth).toBe(EDGE_WIDTH);            // boundary line: no speckle band
      expect(p.color.paletteWrap).toBe('mirror');            // no contour at the palette wrap
      expect(p.color.paletteSpace).toBe('display');
      expect(p.effects.grain).toBe(0);                       // no film grain on top
      expect(p.effects.warp).toBe(0);                        // the distance estimate assumes no warp
    }
  });

  it('never returns a dark, flat or under-iterated frame (re-probed independently)', () => {
    for (const style of FRACTAL_STYLES) {
      for (const seed of SEEDS.slice(0, 15)) {
        const p = styled(seed, style);
        const probe = reprobe(p);
        const where = `${style} seed ${seed}`;
        expect(probe.interior + probe.edge, `${where} dark share`).toBeLessThanOrEqual(0.6);
        expect(probe.interior + probe.edge, `${where} dark share`).toBeGreaterThan(0.01);
        expect(probe.p90 - probe.p10, `${where} spread`).toBeGreaterThan(2.5);
        // Every lit probe point escapes within the budget — else it would be drawn
        // as interior: a dark speck in a lit field.
        expect(p.fractal.iterations, `${where} iterations`).toBeGreaterThan(probe.maxCount);
      }
    }
  });

  it('exposes for a mid-dark frame, not a washed-out or empty one', () => {
    for (const seed of SEEDS) {
      const p = plain(seed);
      const e = exposure(reprobe(p), p.color.palette, p.color.gradientScale, p.color.gradientOffset);
      expect(e.mean, `seed ${seed} mean luminance`).toBeGreaterThan(0.08);
      expect(e.mean, `seed ${seed} mean luminance`).toBeLessThan(0.6);
      expect(e.blown, `seed ${seed} near-white share`).toBeLessThan(0.3);
    }
  });

  it('keeps the view inside the usable 32-bit zoom range and iterations in UI range', () => {
    for (const style of FRACTAL_STYLES) {
      for (const seed of SEEDS.slice(0, 15)) {
        const p = styled(seed, style);
        expect(p.view.zoom).toBeGreaterThan(0.5);
        expect(p.view.zoom).toBeLessThanOrEqual(2500);
        expect(p.fractal.iterations).toBeGreaterThanOrEqual(160);
        expect(p.fractal.iterations).toBeLessThanOrEqual(1500);
        expect(p.fractal.bailout).toBeGreaterThanOrEqual(256);
      }
    }
  });
});

describe('hue / saturation trim (optional colour fields)', () => {
  it('is neutral when the fields are absent', () => {
    const u = presetToUniforms(DEFAULT_PRESET);
    expect(u['uHueShift']).toBe(0);
    expect(u['uSaturation']).toBe(1);
  });

  it('maps degrees to radians and passes saturation through', () => {
    const u = presetToUniforms({
      ...DEFAULT_PRESET,
      color: { ...DEFAULT_PRESET.color, hueShift: 90, saturation: 1.5 },
    });
    expect(u['uHueShift']).toBeCloseTo(Math.PI / 2, 12);
    expect(u['uSaturation']).toBe(1.5);
  });

  it('validates the range and stays optional in the schema', () => {
    const withTrim = (color: object) =>
      PresetSchema.safeParse({ ...DEFAULT_PRESET, color: { ...DEFAULT_PRESET.color, ...color } });
    expect(withTrim({}).success).toBe(true);
    expect(withTrim({ hueShift: -180, saturation: 0 }).success).toBe(true);
    expect(withTrim({ hueShift: 181 }).success).toBe(false);
    expect(withTrim({ saturation: 2.5 }).success).toBe(false);
  });
});