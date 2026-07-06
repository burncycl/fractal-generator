// Visual calibration harness: renders randomizeFlamePreset(seed) at a chosen
// size/budget through the real pipeline and saves PNGs for eyeballing vs
// tests/quality-refs/. Usage: node calibrate.mjs [seed ...]
import { chromium } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

const OUT = process.env.OUT_DIR ?? path.dirname(new URL(import.meta.url).pathname);
const SEEDS = process.argv.slice(2).map(Number);
if (SEEDS.length === 0) SEEDS.push(1, 7, 13, 42, 99);
const W = Number(process.env.W ?? 960);
const H = Number(process.env.H ?? 540);
const BUDGET = Number(process.env.BUDGET ?? 10_000_000);

const browser = await chromium.launch({
  args: ['--use-gl=swiftshader', '--no-sandbox', '--enable-webgl'],
});
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') console.error('[page]', m.text()); });
await page.goto('http://localhost:5173/');
await page.waitForFunction(() => typeof window.__renderToPngSized === 'function', undefined, { timeout: 30_000 });

for (const seed of SEEDS) {
  const t0 = Date.now();
  const bytes = await page.evaluate(async ({ seed, W, H, BUDGET }) => {
    const { randomizeFlamePreset } = await import('/src/flame/randomizeFlame.ts');
    const preset = randomizeFlamePreset(seed);
    preset.flame.sampleBudget = BUDGET;
    const png = await window.__renderToPngSized(preset, W, H, 1);
    return Array.from(png);
  }, { seed, W, H, BUDGET });
  const file = path.join(OUT, `flame-seed${seed}.png`);
  fs.writeFileSync(file, Buffer.from(bytes));
  console.log(`seed ${seed}: ${file} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}
await browser.close();
