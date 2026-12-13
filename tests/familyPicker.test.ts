import { describe, it, expect } from 'vitest';
import { summariseFamilies, type Family } from '../src/ui/familyPicker.js';

// The picker's DOM behaviour is covered end to end in tests/golden/families.spec.ts;
// this pins the one pure piece — the text shown on its button.

const FAMILIES: Family<'a' | 'b' | 'c'>[] = [
  { id: 'a', label: 'Alpha', hint: '' },
  { id: 'b', label: 'Beta',  hint: '' },
  { id: 'c', label: 'Gamma', hint: '' },
];

describe('summariseFamilies', () => {
  it('says "All families" when every family is enabled', () => {
    expect(summariseFamilies(FAMILIES, ['a', 'b', 'c'])).toBe('All families');
  });

  it('names the family when exactly one is enabled', () => {
    expect(summariseFamilies(FAMILIES, ['b'])).toBe('Beta');
  });

  it('counts the families otherwise', () => {
    expect(summariseFamilies(FAMILIES, ['a', 'c'])).toBe('2 families');
  });

  it('says "No families" when nothing is enabled', () => {
    expect(summariseFamilies(FAMILIES, [])).toBe('No families');
  });

  it('does not throw on an id it does not know', () => {
    expect(summariseFamilies(FAMILIES, ['zzz' as 'a'])).toBe('1 family');
  });
});
