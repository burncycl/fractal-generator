import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/golden',
  // Everything renders through software GL, several spec files at a time. On a busy
  // machine an ordinary click or drag can wait longer than Playwright's default 30 s
  // for the page to answer, which fails tests that pass on their own.
  timeout: 120_000,
  use: {
    baseURL: 'http://localhost:5173',
    // Deterministic software GL — identical pixels across machines/CI.
    // If SwiftShader is unavailable on a machine, substitute --use-gl=swiftshader
    // and document the change in tests/golden/golden.spec.ts header.
    // Deterministic software GL — identical pixels across machines/CI.
    // Primary: --use-gl=angle --use-angle=swiftshader-webgl (ANGLE + SwiftShader backend).
    // Fallback (headless/no-display environments): --use-gl=swiftshader (Vulkan+SwiftShader).
    // If neither works, document the substitution in tests/golden/golden.spec.ts header.
    launchOptions: {
      args: [
        '--use-gl=swiftshader', '--ignore-gpu-blocklist',
        '--enable-webgl', '--hide-scrollbars',
        '--no-sandbox', '--disable-setuid-sandbox',
      ],
    },
    viewport: { width: 800, height: 600 },
    deviceScaleFactor: 1,
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
