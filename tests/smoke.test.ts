import { describe, it, expect } from 'vitest';

// Phase 0 smoke test: proves the vitest toolchain runs. Real unit tests
// (preset parse/migrate, PRNG determinism, hash, uniform mapping, G3) land
// from Phase 6 onward.
describe('toolchain smoke', () => {
  it('runs vitest', () => {
    expect(1 + 1).toBe(2);
  });
});
