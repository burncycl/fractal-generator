import { describe, it, expect } from 'vitest';
import { flameProgress, RENDER_DONE } from '../src/renderer/renderProgress.js';
import { describeProgress } from '../src/ui/progressIndicator.js';

describe('flameProgress — pipeline counters → coarse RenderProgress', () => {
  const BASE = 1_000_000;
  const REFINE = 8_000_000;

  it('is converging from zero up to the base target', () => {
    expect(flameProgress(0, BASE, REFINE)).toEqual({ phase: 'converging', fraction: 0 });
    expect(flameProgress(250_000, BASE, REFINE)).toEqual({ phase: 'converging', fraction: 0.25 });
    const justBelow = flameProgress(BASE - 1, BASE, REFINE);
    expect(justBelow.phase).toBe('converging');
    expect(justBelow.fraction).toBeLessThan(1);
  });

  it('switches to refining exactly at the base target and restarts the fraction', () => {
    expect(flameProgress(BASE, BASE, REFINE)).toEqual({ phase: 'refining', fraction: 0 });
    expect(flameProgress(4_500_000, BASE, REFINE)).toEqual({ phase: 'refining', fraction: 0.5 });
  });

  it('is done at and beyond the refine target', () => {
    expect(flameProgress(REFINE, BASE, REFINE)).toBe(RENDER_DONE);
    expect(flameProgress(REFINE * 2, BASE, REFINE)).toBe(RENDER_DONE);
    expect(RENDER_DONE).toEqual({ phase: 'done', fraction: 1 });
  });

  it('goes straight from converging to done when there is no refinement range', () => {
    expect(flameProgress(BASE - 1, BASE, BASE).phase).toBe('converging');
    expect(flameProgress(BASE, BASE, BASE)).toBe(RENDER_DONE);
  });

  it('stays in converging at a low fraction for a drag-capped accumulation', () => {
    // Pipeline caps drag frames at 5% of the base target.
    expect(flameProgress(50_000, BASE, REFINE)).toEqual({ phase: 'converging', fraction: 0.05 });
  });

  it('never leaves [0, 1] and never moves backwards as samples accumulate', () => {
    const rank = { converging: 0, refining: 1, done: 2 } as const;
    let prev = -1;
    for (let n = 0; n <= REFINE + BASE; n += 125_000) {
      const p = flameProgress(n, BASE, REFINE);
      expect(p.fraction).toBeGreaterThanOrEqual(0);
      expect(p.fraction).toBeLessThanOrEqual(1);
      const overall = rank[p.phase] + (p.phase === 'done' ? 0 : p.fraction);
      expect(overall).toBeGreaterThanOrEqual(prev);
      prev = overall;
    }
  });

  it('treats degenerate inputs as nothing to render', () => {
    expect(flameProgress(0, 0, 0)).toBe(RENDER_DONE);
    expect(flameProgress(10, NaN, NaN)).toBe(RENDER_DONE);
    expect(flameProgress(-5, BASE, REFINE)).toEqual({ phase: 'converging', fraction: 0 });
  });

  it('cannot be mutated through the shared done value', () => {
    expect(Object.isFrozen(RENDER_DONE)).toBe(true);
  });
});

describe('describeProgress — RenderProgress → what the indicator shows', () => {
  it('is hidden when done', () => {
    expect(describeProgress({ phase: 'done', fraction: 1 }).visible).toBe(false);
  });

  it('labels the two working phases differently', () => {
    expect(describeProgress({ phase: 'converging', fraction: 0.42 }))
      .toEqual({ visible: true, label: 'Rendering 42%', percent: 42 });
    expect(describeProgress({ phase: 'refining', fraction: 0.07 }))
      .toEqual({ visible: true, label: 'Refining 7%', percent: 7 });
  });

  it('never shows 100% while a phase still has work left', () => {
    expect(describeProgress({ phase: 'converging', fraction: 0.9999 }).percent).toBe(99);
    expect(describeProgress({ phase: 'refining', fraction: 1 }).label).toBe('Refining 99%');
  });

  it('clamps out-of-range and non-finite fractions', () => {
    expect(describeProgress({ phase: 'converging', fraction: -0.5 }).percent).toBe(0);
    expect(describeProgress({ phase: 'converging', fraction: 7 }).percent).toBe(99);
    expect(describeProgress({ phase: 'converging', fraction: NaN }).percent).toBe(0);
  });

  it('changes at most once per whole percent (what gates DOM writes per frame)', () => {
    const labels = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      labels.add(describeProgress({ phase: 'converging', fraction: i / 10_000 }).label);
    }
    expect(labels.size).toBe(100);
  });
});
