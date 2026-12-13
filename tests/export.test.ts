import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { ExportSizeError } from '../src/app/ports.js';
import { buildFilename } from '../src/utils/download.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { randomizeFlamePreset } from '../src/flame/randomizeFlame.js';

const ROOT = join(import.meta.dirname, '..');

function grep(pattern: string, dir: string): string[] {
  try {
    const out = execSync(`grep -rn ${JSON.stringify(pattern)} ${dir}`, {
      cwd: ROOT, encoding: 'utf8',
    });
    return out.trim().split('\n').filter(Boolean);
  } catch {
    // grep exits non-zero when there are no matches
    return [];
  }
}

// ---------------------------------------------------------------------------
// Source-level assertions (Phase 9 Verify)
// ---------------------------------------------------------------------------

describe('renderToBuffer source-level', () => {
  it('renderToBuffer is defined exactly once — in WebGL2Renderer.ts (shared with golden harness)', () => {
    const hits = grep('async renderToBuffer', 'src/');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toContain('WebGL2Renderer.ts');
  });
});

// ---------------------------------------------------------------------------
// ExportSizeError — typed error from ports (Phase 9 Verify)
// ---------------------------------------------------------------------------

describe('ExportSizeError', () => {
  it('is an instance of Error with name ExportSizeError', () => {
    const e = new ExportSizeError('test limit');
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('ExportSizeError');
    expect(e.message).toBe('test limit');
  });
});

// ---------------------------------------------------------------------------
// buildFilename stem match: image and .json stems must be identical (B-R8)
// This is already tested in schema.test.ts — kept here as an explicit Phase 9 gate.
// ---------------------------------------------------------------------------

describe('buildFilename sidecar stem match (Phase 9 / B-R8)', () => {
  const DATE = '2026-06-17';

  it('png stem and json stem are identical', () => {
    const png  = buildFilename(DEFAULT_PRESET, 'png',  DATE);
    const json = buildFilename(DEFAULT_PRESET, 'json', DATE);
    expect(png.replace(/\.png$/, '')).toBe(json.replace(/\.json$/, ''));
  });

  it('jpeg stem and json stem are identical', () => {
    const jpeg = buildFilename(DEFAULT_PRESET, 'jpeg', DATE);
    const json = buildFilename(DEFAULT_PRESET, 'json', DATE);
    expect(jpeg).toMatch(/\.jpg$/);
    expect(jpeg.replace(/\.jpg$/, '')).toBe(json.replace(/\.json$/, ''));
  });
});

// ---------------------------------------------------------------------------
// ExportService source-level: verify it imports ExportSizeError from ports (AD-9)
// ---------------------------------------------------------------------------

describe('ExportService boundary (AD-9)', () => {
  it('ExportService imports ExportSizeError from ports.ts (not defined locally)', () => {
    const src = readFileSync(join(ROOT, 'src/renderer/ExportService.ts'), 'utf8');
    expect(src).toContain("from '../app/ports.js'");
    expect(src).not.toMatch(/^class ExportSizeError/m);
  });

  it('fileDownload.ts is the only file that calls URL.createObjectURL', () => {
    const hits = grep('URL.createObjectURL', 'src/');
    const nonAdapter = hits.filter(h => !h.includes('fileDownload.ts'));
    expect(nonAdapter).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// G-FILENAME (Phase 8) — exact format: ${name}_${YYYY-MM-DD}_${seed}.${ext}
// No 'fractal-' prefix; underscores between name/date/seed.
// ---------------------------------------------------------------------------
describe('G-FILENAME — exact format (Phase 8)', () => {
  const DATE = '2026-06-18';
  const SEED = 42;
  const flamePreset = randomizeFlamePreset(SEED);

  it('flame preset: format is name_YYYY-MM-DD_seed.png (no fractal- prefix)', () => {
    const result = buildFilename(flamePreset, 'png', DATE);
    // Must match the exact three-part stem pattern
    expect(result).toMatch(/^[^_]+_\d{4}-\d{2}-\d{2}_\d+\.png$/);
    // Must NOT start with 'fractal-'
    expect(result).not.toMatch(/^fractal-/);
    // Must contain the seed
    expect(result).toContain(String(SEED));
    // Must contain the date
    expect(result).toContain(DATE);
  });

  it('flame preset: sidecar JSON has the same stem as the image', () => {
    const png  = buildFilename(flamePreset, 'png',  DATE);
    const json = buildFilename(flamePreset, 'json', DATE);
    expect(png.replace(/\.png$/, '')).toBe(json.replace(/\.json$/, ''));
  });

  it('escape-time preset: format is name_YYYY-MM-DD_seed.png (no fractal- prefix)', () => {
    const result = buildFilename(DEFAULT_PRESET, 'png', DATE);
    expect(result).toMatch(/^[^_]+_\d{4}-\d{2}-\d{2}_\d+\.png$/);
    expect(result).not.toMatch(/^fractal-/);
  });

  it('exactly three underscore-separated parts before extension', () => {
    const result = buildFilename(flamePreset, 'png', DATE);
    const stem = result.replace(/\.png$/, '');
    const parts = stem.split('_');
    // name_date_seed → name part may contain no underscores (safeName replaces non-alnum with '-')
    // The last part is the seed (digits only), second-to-last is date (YYYY-MM-DD).
    expect(parts.at(-1)).toMatch(/^\d+$/);          // seed is all digits
    expect(parts.at(-2)).toMatch(/^\d{4}-\d{2}-\d{2}$/); // date
  });

  it('jpeg format: .jpg extension, still no fractal- prefix', () => {
    const result = buildFilename(flamePreset, 'jpeg', DATE);
    expect(result).toMatch(/^[^_]+_\d{4}-\d{2}-\d{2}_\d+\.jpg$/);
    expect(result).not.toMatch(/^fractal-/);
  });
});

// ---------------------------------------------------------------------------
// G-EXPORT-PARITY (Phase 8) — flame export uses renderToBuffer (not a second path).
// ---------------------------------------------------------------------------
describe('G-EXPORT-PARITY — flame export path (source-level, Phase 8)', () => {
  it('Pipeline.renderOffscreen handles renderer="flame" (not delegated elsewhere)', () => {
    const src = readFileSync(join(ROOT, 'src/renderer/Pipeline.ts'), 'utf8');
    // Must contain the flame branch inside renderOffscreen
    expect(src).toContain("preset.renderer === 'flame'");
    // Export streams the full budget in bounded batches (flame-v2 review fix:
    // one-shot iterate(sampleBudget) allocated ~360 MB at the 30M default).
    // Batch-concat is byte-identical to one-shot, so output is unchanged.
    expect(src).toContain('createChaosIterator(genome, preset.seed)');
    expect(src).toContain('FLAME_EXPORT_BATCH');
    // No one-shot full-budget allocation anywhere in the pipeline.
    expect(src).not.toContain('iterate(genome, preset.seed, genome.sampleBudget)');
  });

  it('flame export fails loudly on rgba8 hardware (no silent black download)', () => {
    const src = readFileSync(join(ROOT, 'src/renderer/Pipeline.ts'), 'utf8');
    // renderOffscreen must throw when float RTs are unavailable — a black
    // export that "succeeds" is silent data corruption from the user's side.
    expect(src).toContain('Flame export requires float render-target support');
  });

  it('renderOffscreen exists exactly once in WebGL2Renderer.ts and delegates to Pipeline', () => {
    const src = readFileSync(join(ROOT, 'src/renderer/backends/WebGL2Renderer.ts'), 'utf8');
    expect(src).toContain('renderOffscreen(');
    // Renderer calls pipeline.renderOffscreen (not its own flame code)
    expect(src).toContain('this._pipeline.renderOffscreen(preset');
  });

  it('there is no separate flame export path outside Pipeline.renderOffscreen', () => {
    const hits = grep("renderer.*===.*'flame'", 'src/renderer/');
    // Only Pipeline.ts should branch on renderer==='flame' (not a second path in Renderer.ts etc.)
    const pipelineHits = hits.filter(h => h.includes('Pipeline.ts'));
    const otherHits    = hits.filter(h => !h.includes('Pipeline.ts'));
    expect(pipelineHits.length).toBeGreaterThanOrEqual(1);
    expect(otherHits).toHaveLength(0);
  });
});
