import { defineConfig } from 'vitest/config';

// Unit tests (preset/schema/PRNG/hash/uniform mapping) are pure TS and run in
// the `node` environment. DOM/WebGL-dependent checks (capability probe, golden
// images) are handled separately via Playwright (see Phase 6 golden harness).
// The GLSL import plugin is intentionally NOT registered here: vitest does not
// execute shader entry points, and registering it interferes with test
// collection. If a future unit test needs to import a .glsl string, add the
// plugin back behind a narrow include.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Playwright specs live under tests/golden/ and are NOT run by vitest.
    exclude: ['node_modules', 'dist', 'tests/golden/**'],
  },
});
