import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectCapabilities } from '../src/renderer/capabilities.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Mock WebGL2 context helpers
// ---------------------------------------------------------------------------

const GL_MAX_TEXTURE_SIZE      = 0x0D33;
const GL_MAX_RENDERBUFFER_SIZE = 0x84E8;

function makeGl(extensions: string[], maxSize = 16384): WebGL2RenderingContext {
  return {
    getExtension: (name: string) => (extensions.includes(name) ? {} : null),
    getParameter: (param: number) => {
      if (param === GL_MAX_TEXTURE_SIZE)      return maxSize;
      if (param === GL_MAX_RENDERBUFFER_SIZE) return maxSize;
      return null;
    },
    MAX_TEXTURE_SIZE:      GL_MAX_TEXTURE_SIZE,
    MAX_RENDERBUFFER_SIZE: GL_MAX_RENDERBUFFER_SIZE,
  } as unknown as WebGL2RenderingContext;
}

// ---------------------------------------------------------------------------
// Precision tier selection
// ---------------------------------------------------------------------------

describe('detectCapabilities — precision tier', () => {
  it('selects rgba32f when EXT_color_buffer_float is available', async () => {
    const caps = await detectCapabilities(makeGl(['EXT_color_buffer_float']));
    expect(caps.colorTargetPrecision).toBe('rgba32f');
  });

  it('selects rgba16f when only EXT_color_buffer_half_float is available', async () => {
    const caps = await detectCapabilities(makeGl(['EXT_color_buffer_half_float']));
    expect(caps.colorTargetPrecision).toBe('rgba16f');
  });

  it('falls back to rgba8 when no float extensions are available', async () => {
    const caps = await detectCapabilities(makeGl([]));
    expect(caps.colorTargetPrecision).toBe('rgba8');
  });

  it('rgba32f beats rgba16f when both extensions present', async () => {
    const caps = await detectCapabilities(
      makeGl(['EXT_color_buffer_float', 'EXT_color_buffer_half_float']),
    );
    expect(caps.colorTargetPrecision).toBe('rgba32f');
  });
});

// ---------------------------------------------------------------------------
// supportsHighResExport
// ---------------------------------------------------------------------------

// makeGlAsymmetric: maxTextureSize and maxRenderbufferSize can differ.
function makeGlAsymmetric(
  texSize: number,
  rbSize: number,
): WebGL2RenderingContext {
  return {
    getExtension: () => null,
    getParameter: (param: number) => {
      if (param === GL_MAX_TEXTURE_SIZE)      return texSize;
      if (param === GL_MAX_RENDERBUFFER_SIZE) return rbSize;
      return null;
    },
    MAX_TEXTURE_SIZE:      GL_MAX_TEXTURE_SIZE,
    MAX_RENDERBUFFER_SIZE: GL_MAX_RENDERBUFFER_SIZE,
  } as unknown as WebGL2RenderingContext;
}

describe('detectCapabilities — supportsHighResExport', () => {
  it('is true when both limits >= 3840', async () => {
    const caps = await detectCapabilities(makeGl([], 4096));
    expect(caps.supportsHighResExport).toBe(true);
  });

  it('is false when maxTextureSize < 3840', async () => {
    const caps = await detectCapabilities(makeGl([], 2048));
    expect(caps.supportsHighResExport).toBe(false);
  });

  it('is false when maxRenderbufferSize < 3840 even if maxTextureSize is sufficient', async () => {
    // The old check (maxTextureSize>=3840 && maxRenderbufferSize>=2160) would have
    // returned true here, but a 3840-wide renderbuffer can't be allocated.
    const caps = await detectCapabilities(makeGlAsymmetric(4096, 2500));
    expect(caps.supportsHighResExport).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Capability shape — no encoder probe (JPEG/PNG encode needs no capability gate)
// ---------------------------------------------------------------------------

describe('detectCapabilities — shape', () => {
  it('still returns a Promise (async signature kept for callers)', () => {
    expect(detectCapabilities(makeGl([]))).toBeInstanceOf(Promise);
  });

  it('reports exactly the GL-derived fields, with no image-encoder probe field', async () => {
    const caps = await detectCapabilities(makeGl(['OES_texture_float_linear']));
    expect(Object.keys(caps).sort()).toEqual([
      'colorTargetPrecision',
      'maxRenderbufferSize',
      'maxTextureSize',
      'supportsFloatLinearFiltering',
      'supportsHighResExport',
    ]);
    expect(caps.supportsFloatLinearFiltering).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// AD-10: getContext('webgl2') must appear in exactly one source file
// ---------------------------------------------------------------------------

describe('AD-10 — single getContext call', () => {
  it("getContext('webgl2') appears in exactly one file (src/main.ts)", () => {
    const srcDir = resolve(__dirname, '../src');
    const files  = collectTsFiles(srcDir);
    const matches = files.filter(f =>
      readFileSync(f, 'utf8').includes("getContext('webgl2')"),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].replace(/\\/g, '/')).toContain('main.ts');
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function collectTsFiles(dir: string): string[] {
  const result: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = `${d}/${entry.name}`;
      if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'dist') {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        result.push(full);
      }
    }
  };
  walk(dir);
  return result;
}
