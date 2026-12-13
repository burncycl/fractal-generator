import { defineConfig } from '@playwright/test';
import { cpus } from 'node:os';
import { APP_ORIGIN, returningVisitor } from './tests/golden/app.js';

// How many tests run at once. Not "as many as there are cores": the bottleneck is
// software GL, not the tests. SwiftShader spreads every frame over up to 16 threads,
// and the app redraws on every animation frame, so a single 800×600 page keeps about
// thirteen cores busy even when its picture is finished. A handful of pages already
// saturate a 24-core machine; every worker beyond that only stretches each test
// (clicks, screenshots and renders all wait on frames) towards its timeout. Measured
// here, the whole suite takes the same ~5 minutes with 4, 6 or 8 workers, and tests
// start timing out at 8. `--workers=N` on the command line overrides this.
const WORKERS = Math.max(2, Math.min(4, Math.floor(cpus().length / 6)));

export default defineConfig({
  testDir: 'tests/golden',
  // Tests are independent (each gets its own page and browser storage; the only thing
  // shared is the dev server's in-memory gallery, which gallery.spec.ts allows for), so
  // they are spread over the workers one by one rather than file by file: the long
  // files no longer decide how long the run takes.
  fullyParallel: true,
  workers: WORKERS,
  // Everything renders through software GL, several tests at a time. On a busy
  // machine an ordinary click or drag can wait longer than Playwright's default 30 s
  // for the page to answer, which fails tests that pass on their own.
  timeout: 120_000,
  use: {
    baseURL: APP_ORIGIN,
    // Every test starts as a returning visitor on the built-in default image, not on
    // the random flame a first visit generates — see tests/golden/app.ts.
    storageState: returningVisitor(),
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
    url: APP_ORIGIN,
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
