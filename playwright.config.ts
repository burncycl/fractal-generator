import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/golden',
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
