import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { ExportSizeError } from '../src/app/ports.js';
import { buildFilename } from '../src/utils/download.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';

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

  it('webp stem and json stem are identical', () => {
    const webp = buildFilename(DEFAULT_PRESET, 'webp', DATE);
    const json = buildFilename(DEFAULT_PRESET, 'json', DATE);
    expect(webp.replace(/\.webp$/, '')).toBe(json.replace(/\.json$/, ''));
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
