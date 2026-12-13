import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PALETTES } from '../src/shaders/palettes.js';

const EXPECTED_KEYS = [
  'spectral', 'neon', 'aurora', 'fire', 'ice', 'monochrome',
  'cyberpunk', 'deep-space', 'pastel', 'high-contrast', 'aurora-fire',
] as const;

describe('PALETTES', () => {
  it('has the 11 classic palettes plus the 8 designed gradients', () => {
    expect(Object.keys(PALETTES)).toHaveLength(19);
  });

  it('includes aurora-fire', () => {
    expect(PALETTES['aurora-fire']).toBeDefined();
  });

  it('contains all expected named palettes', () => {
    for (const name of EXPECTED_KEYS) {
      expect(PALETTES[name], `missing palette: ${name}`).toBeDefined();
    }
  });

  it('every palette has vec3 a, b, c, d', () => {
    for (const [name, pal] of Object.entries(PALETTES)) {
      for (const key of ['a', 'b', 'c', 'd'] as const) {
        expect(pal[key], `${name}.${key}`).toHaveLength(3);
        for (const v of pal[key]) {
          expect(typeof v, `${name}.${key} element`).toBe('number');
        }
      }
    }
  });
});

describe('coloring.glsl DE gating (source-level assertion — B1/decision #9b)', () => {
  it('gates distanceEstimate branch on res.de > 0.0', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../src/shaders/core/coloring.glsl'),
      'utf8',
    );
    // The DE branch must check res.de > 0.0 so Burning Ship (de==0) falls back to smoothIter.
    expect(src).toMatch(/res\.de\s*>\s*0\.0/);
  });

  it('uses uColorMode to select mode', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../src/shaders/core/coloring.glsl'),
      'utf8',
    );
    expect(src).toMatch(/uColorMode/);
  });

  it('does NOT implement orbitTrap branch (decision #9)', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../src/shaders/core/coloring.glsl'),
      'utf8',
    );
    expect(src).not.toMatch(/orbitTrap/i);
  });
});
