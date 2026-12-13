import { describe, it, expect } from 'vitest';
import {
  DEFAULT_GENERATOR_SETTINGS,
  parseGeneratorSettings,
  resolveFamilies,
  familiesToStore,
} from '../src/app/generatorSettings.js';

const KNOWN = ['silk', 'plume', 'veil'] as const;

describe('generator settings — defaults', () => {
  it('default is every family for both generators', () => {
    expect(DEFAULT_GENERATOR_SETTINGS).toEqual({ fractalFamilies: null, flameFamilies: null });
  });
});

describe('parseGeneratorSettings — untrusted storage', () => {
  it.each([
    ['null', null],
    ['a string', 'nope'],
    ['a number', 7],
    ['an array', ['silk']],
    ['an empty object', {}],
  ])('%s gives the defaults', (_what, raw) => {
    expect(parseGeneratorSettings(raw)).toEqual(DEFAULT_GENERATOR_SETTINGS);
  });

  it('keeps a stored selection, per generator', () => {
    expect(parseGeneratorSettings({ fractalFamilies: ['spirals'], flameFamilies: ['silk', 'veil'] }))
      .toEqual({ fractalFamilies: ['spirals'], flameFamilies: ['silk', 'veil'] });
  });

  it('a damaged field falls back to "every family" without touching the other', () => {
    expect(parseGeneratorSettings({ fractalFamilies: 'spirals', flameFamilies: ['silk'] }))
      .toEqual({ fractalFamilies: null, flameFamilies: ['silk'] });
  });

  it('drops non-string and empty entries, and duplicates', () => {
    expect(parseGeneratorSettings({ flameFamilies: ['silk', 3, '', null, 'silk', 'veil'] }).flameFamilies)
      .toEqual(['silk', 'veil']);
  });

  it('an empty list means every family, never "nothing"', () => {
    expect(parseGeneratorSettings({ flameFamilies: [] }).flameFamilies).toBeNull();
  });

  it('returns a fresh object each time (the default is not shared)', () => {
    const a = parseGeneratorSettings(null);
    a.flameFamilies = ['silk'];
    expect(parseGeneratorSettings(null).flameFamilies).toBeNull();
    expect(DEFAULT_GENERATOR_SETTINGS.flameFamilies).toBeNull();
  });
});

describe('resolveFamilies — stored ids against the families that exist now', () => {
  it('null (never narrowed) is every family, including ones added later', () => {
    expect(resolveFamilies(null, KNOWN)).toEqual(['silk', 'plume', 'veil']);
  });

  it('keeps the stored subset, in the generator\'s order', () => {
    expect(resolveFamilies(['veil', 'silk'], KNOWN)).toEqual(['silk', 'veil']);
  });

  it('drops ids that no longer exist', () => {
    expect(resolveFamilies(['veil', 'retired-style'], KNOWN)).toEqual(['veil']);
  });

  it('falls back to every family when nothing stored still exists', () => {
    expect(resolveFamilies(['retired-style'], KNOWN)).toEqual(['silk', 'plume', 'veil']);
  });
});

describe('familiesToStore', () => {
  it('stores null when everything is selected, so new families join automatically', () => {
    expect(familiesToStore(['silk', 'plume', 'veil'], KNOWN)).toBeNull();
  });

  it('stores the subset in the generator\'s order', () => {
    expect(familiesToStore(['veil', 'silk'], KNOWN)).toEqual(['silk', 'veil']);
  });

  it('stores null for an empty selection', () => {
    expect(familiesToStore([], KNOWN)).toBeNull();
  });

  it('round-trips through parse and resolve', () => {
    const stored = familiesToStore(['plume'], KNOWN);
    const parsed = parseGeneratorSettings(JSON.parse(JSON.stringify({ flameFamilies: stored })));
    expect(resolveFamilies(parsed.flameFamilies, KNOWN)).toEqual(['plume']);
  });
});
