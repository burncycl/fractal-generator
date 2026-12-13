import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { PresetSchema, CURRENT_VERSION } from '../src/schema/preset.js';
import { migrate, loadPreset, serialize } from '../src/schema/migrations.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { BUILTIN_PRESETS } from '../src/presets/builtins.js';
import { hashPreset } from '../src/utils/hash.js';
import { buildFilename } from '../src/utils/download.js';
import { presetToUniforms } from '../src/renderer/uniforms.js';

const FIXTURES = join(import.meta.dirname, 'fixtures');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
}

// ---------------------------------------------------------------------------
// (a) Every built-in parses clean through Zod
// ---------------------------------------------------------------------------
describe('BUILTIN_PRESETS', () => {
  it('all built-ins parse through PresetSchema without throwing', () => {
    for (const p of BUILTIN_PRESETS) {
      expect(() => PresetSchema.parse(p)).not.toThrow();
    }
  });

  it('all built-ins have version = CURRENT_VERSION', () => {
    for (const p of BUILTIN_PRESETS) {
      expect(p.version).toBe(CURRENT_VERSION);
    }
  });
});

// ---------------------------------------------------------------------------
// (b) Class A — structurally invalid: fractal.type = "plasma" → ZodError
// ---------------------------------------------------------------------------
describe('loadPreset — Class A (reject)', () => {
  it('throws ZodError on unknown fractal type "plasma"', () => {
    const raw = loadFixture('bad-unknown-type.json');
    expect(() => loadPreset(raw)).toThrow(ZodError);
  });

  it('does not modify the current preset on failure', () => {
    const before = structuredClone(DEFAULT_PRESET);
    try { loadPreset(loadFixture('bad-unknown-type.json')); } catch { /* expected */ }
    expect(DEFAULT_PRESET).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// (c) Class B — version:1 missing effects.bloomIntensity → migrated to v2
// ---------------------------------------------------------------------------
describe('loadPreset — Class B (migrate)', () => {
  it('migrates v1 preset to CURRENT_VERSION', () => {
    const result = loadPreset(loadFixture('v1-missing-bloomIntensity.json'));
    expect(result.version).toBe(CURRENT_VERSION);
  });

  it('fills missing bloomIntensity from DEFAULT_PRESET', () => {
    const result = loadPreset(loadFixture('v1-missing-bloomIntensity.json'));
    expect(result.effects.bloomIntensity).toBe(DEFAULT_PRESET.effects.bloomIntensity);
  });

  it('parses cleanly (no ZodError)', () => {
    expect(() => loadPreset(loadFixture('v1-missing-bloomIntensity.json'))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// (c2) Class C — orbitTrap → smoothIter (inside migrate, before parse)
// ---------------------------------------------------------------------------
describe('loadPreset — Class C (coerce orbitTrap)', () => {
  it('coerces orbitTrap to smoothIter', () => {
    const result = loadPreset(loadFixture('orbittrap-mode.json'));
    expect(result.color.mode).toBe('smoothIter');
  });

  it('does not throw ZodError', () => {
    expect(() => loadPreset(loadFixture('orbittrap-mode.json'))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// (c2b) Class C — retired export.format 'webp' → 'png' (inside migrate, before parse)
// ---------------------------------------------------------------------------
describe('loadPreset — Class C (coerce legacy webp export format)', () => {
  const legacy = (): unknown => ({
    ...DEFAULT_PRESET,
    export: { ...DEFAULT_PRESET.export, format: 'webp' },
  });

  it('loads a legacy format: "webp" preset with format "png"', () => {
    const result = loadPreset(legacy());
    expect(result.export.format).toBe('png');
  });

  it('does not throw ZodError, and keeps the other export fields', () => {
    const raw = { ...DEFAULT_PRESET, export: { width: 1280, height: 720, format: 'webp', timeSample: 2.5 } };
    expect(() => loadPreset(raw)).not.toThrow();
    expect(loadPreset(raw).export).toEqual({ width: 1280, height: 720, format: 'png', timeSample: 2.5 });
  });

  it('does not mutate the raw input', () => {
    const raw = legacy() as { export: { format: string } };
    loadPreset(raw);
    expect(raw.export.format).toBe('webp');
  });

  it('accepts jpeg and still rejects an unknown export format', () => {
    const jpeg = { ...DEFAULT_PRESET, export: { ...DEFAULT_PRESET.export, format: 'jpeg' } };
    expect(loadPreset(jpeg).export.format).toBe('jpeg');
    const bogus = { ...DEFAULT_PRESET, export: { ...DEFAULT_PRESET.export, format: 'gif' } };
    expect(() => loadPreset(bogus)).toThrow(ZodError);
  });

  it('the schema itself no longer accepts webp (coercion happens in migrate)', () => {
    const raw = { ...DEFAULT_PRESET, export: { ...DEFAULT_PRESET.export, format: 'webp' } };
    expect(PresetSchema.safeParse(raw).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// (c3) Unknown-field strip-always
// ---------------------------------------------------------------------------
describe('loadPreset — strip unknown fields', () => {
  it('strips unknown top-level key "wat"', () => {
    const raw = { ...DEFAULT_PRESET, wat: 123 };
    const result = loadPreset(raw);
    expect('wat' in result).toBe(false);
  });

  it('loaded preset matches canonical shape (no extras)', () => {
    const raw = { ...DEFAULT_PRESET, extra: 'yes' };
    const result = loadPreset(raw);
    expect(result).toEqual(DEFAULT_PRESET);
  });
});

// ---------------------------------------------------------------------------
// (d) G3 — serialize never contains RuntimeState keys
// ---------------------------------------------------------------------------
describe('serialize — G3 (no RuntimeState leakage)', () => {
  const RUNTIME_KEYS = [
    'isDragging', 'previewScale', 'previewSsaa', 'previewMaxIterations',
    'bloomEnabled', 'panelOpen', 'selectedTab', 'fps', 'simTime', 'backend',
  ];

  it('does not contain any RuntimeState key', () => {
    const out = serialize(DEFAULT_PRESET);
    for (const key of RUNTIME_KEYS) {
      expect(out).not.toContain(`"${key}"`);
    }
  });
});

// ---------------------------------------------------------------------------
// (e) Save → load round-trip is deep-equal
// ---------------------------------------------------------------------------
describe('serialize round-trip', () => {
  it('JSON round-trips to deep-equal preset', () => {
    const serialized = serialize(DEFAULT_PRESET);
    const restored   = loadPreset(JSON.parse(serialized));
    expect(restored).toEqual(DEFAULT_PRESET);
  });
});

// ---------------------------------------------------------------------------
// (f) FNV-1a hash is key-order-independent
// ---------------------------------------------------------------------------
describe('hashPreset — key-order independence', () => {
  it('two presets differing only in key insertion order hash identically', () => {
    const a = { ...DEFAULT_PRESET };
    const b: typeof DEFAULT_PRESET = {} as typeof DEFAULT_PRESET;
    // Insert keys in reverse order
    for (const k of Object.keys(DEFAULT_PRESET).reverse()) {
      (b as Record<string, unknown>)[k] = (DEFAULT_PRESET as Record<string, unknown>)[k];
    }
    expect(hashPreset(a)).toBe(hashPreset(b));
  });

  it('different presets produce different hashes', () => {
    const other = { ...DEFAULT_PRESET, name: 'Something Else', seed: 999 };
    expect(hashPreset(DEFAULT_PRESET)).not.toBe(hashPreset(other));
  });

  it('hash is a non-empty hex string', () => {
    const h = hashPreset(DEFAULT_PRESET);
    expect(h).toMatch(/^[0-9a-f]{8}$/);
  });
});

// ---------------------------------------------------------------------------
// buildFilename (pure — AD-9 purity test also covers download.ts)
// ---------------------------------------------------------------------------
describe('buildFilename', () => {
  const TEST_DATE = '2026-01-15';

  it('produces spec format: ${name}_${date}_${seed}.${ext}', () => {
    const result = buildFilename(DEFAULT_PRESET, 'png', TEST_DATE);
    expect(result).toMatch(/\.png$/);
    expect(result).toContain(TEST_DATE);
    expect(result).toContain(String(DEFAULT_PRESET.seed));
    expect(result).toMatch(/^[^_]+_\d{4}-\d{2}-\d{2}_\d+\.png$/);
  });

  it('supports json format for sidecar (Phase 9)', () => {
    const result = buildFilename(DEFAULT_PRESET, 'json', TEST_DATE);
    expect(result).toMatch(/\.json$/);
    const stem = result.replace(/\.json$/, '');
    expect(buildFilename(DEFAULT_PRESET, 'png', TEST_DATE).replace(/\.png$/, '')).toBe(stem);
  });

  it('replaces unsafe characters with hyphens', () => {
    const p = { ...DEFAULT_PRESET, name: 'Hello World! @2024' };
    expect(buildFilename(p, 'jpeg', TEST_DATE)).not.toMatch(/[ !@]/);
  });

  it('writes a jpeg export with the .jpg extension', () => {
    const result = buildFilename(DEFAULT_PRESET, 'jpeg', TEST_DATE);
    expect(result).toMatch(/^[^_]+_\d{4}-\d{2}-\d{2}_\d+\.jpg$/);
    expect(result).not.toMatch(/\.jpeg$/);
  });
});

// ---------------------------------------------------------------------------
// AD-9 purity — schema/migrations/hash/download have no DOM/GL/localStorage
// ---------------------------------------------------------------------------
describe('AD-9 purity (no DOM/GL/localStorage references)', () => {
  // These modules are already imported above in a node environment.
  // If they imported window/document/localStorage/WebGLRenderingContext they
  // would have thrown on import. Reaching here proves node-safety.
  it('schema/preset imports without DOM errors', () => {
    expect(CURRENT_VERSION).toBe(3);
  });

  it('schema/migrations imports without DOM errors', () => {
    expect(typeof loadPreset).toBe('function');
    expect(typeof serialize).toBe('function');
  });

  it('utils/hash imports without DOM errors', () => {
    expect(typeof hashPreset).toBe('function');
  });

  it('utils/download imports without DOM errors', () => {
    expect(typeof buildFilename).toBe('function');
  });

  it('renderer/uniforms imports without DOM errors (AD-9)', () => {
    expect(typeof presetToUniforms).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// Phase 1 — Flame genome schema (accept valid, reject malformed, v2→v3 migration)
// ---------------------------------------------------------------------------
const VALID_FLAME_GENOME = {
  xforms: [
    {
      weight: 0.6, color: 0.0, colorSpeed: 0.5,
      coefs: [0.5, 0.0, 0.0, 0.5, 0.2, 0.1],
      variations: [{ name: 'spherical', amount: 1.0 }],
    },
    {
      weight: 0.4, color: 1.0, colorSpeed: 0.5,
      coefs: [0.5, 0.0, 0.0, 0.5, -0.2, 0.4],
      variations: [{ name: 'swirl', amount: 1.0 }],
    },
  ],
  palette: 'aurora',
  brightness: 2.3,
  gamma: 2.2,
  gammaThreshold: 0.01,
  vibrancy: 1.0,
  sampleBudget: 200000,
};

const VALID_FLAME_PRESET = {
  ...DEFAULT_PRESET,
  version: 3,
  renderer: 'flame',
  flame: VALID_FLAME_GENOME,
};

describe('Phase 1 — FlameGenome schema', () => {
  it('accepts a valid flame genome', () => {
    expect(() => PresetSchema.parse(VALID_FLAME_PRESET)).not.toThrow();
  });

  it("rejects renderer:'flame' with no flame genome (must not fall through to escape-time)", () => {
    const bad: Record<string, unknown> = { ...VALID_FLAME_PRESET };
    delete bad['flame'];
    expect(() => PresetSchema.parse(bad)).toThrow(ZodError);
    // loadPreset (migrate→parse) must also reject it rather than silently rendering a fractal.
    expect(() => loadPreset(bad)).toThrow(ZodError);
  });

  it("accepts renderer:'shader-fractal' with no flame genome", () => {
    const ok: Record<string, unknown> = { ...VALID_FLAME_PRESET, renderer: 'shader-fractal' };
    delete ok['flame'];
    expect(() => PresetSchema.parse(ok)).not.toThrow();
  });

  it('rejects zero total xform weight', () => {
    const bad = {
      ...VALID_FLAME_PRESET,
      flame: {
        ...VALID_FLAME_GENOME,
        xforms: [
          { ...VALID_FLAME_GENOME.xforms[0], weight: 0 },
          { ...VALID_FLAME_GENOME.xforms[1], weight: 0 },
        ],
      },
    };
    expect(() => PresetSchema.parse(bad)).toThrow(ZodError);
  });

  it('rejects gamma below 1.0', () => {
    const bad = { ...VALID_FLAME_PRESET, flame: { ...VALID_FLAME_GENOME, gamma: 0.5 } };
    expect(() => PresetSchema.parse(bad)).toThrow(ZodError);
  });

  it('rejects gamma above 6.0', () => {
    const bad = { ...VALID_FLAME_PRESET, flame: { ...VALID_FLAME_GENOME, gamma: 7.0 } };
    expect(() => PresetSchema.parse(bad)).toThrow(ZodError);
  });

  it('rejects out-of-range juliascope power', () => {
    const bad = {
      ...VALID_FLAME_PRESET,
      flame: {
        ...VALID_FLAME_GENOME,
        xforms: [{
          ...VALID_FLAME_GENOME.xforms[0],
          variations: [{ name: 'juliascope', amount: 1.0, params: { power: 10, dist: 1 } }],
        }, VALID_FLAME_GENOME.xforms[1]],
      },
    };
    expect(() => PresetSchema.parse(bad)).toThrow(ZodError);
  });

  it('accepts juliascope with valid params', () => {
    const good = {
      ...VALID_FLAME_PRESET,
      flame: {
        ...VALID_FLAME_GENOME,
        xforms: [{
          ...VALID_FLAME_GENOME.xforms[0],
          variations: [{ name: 'juliascope', amount: 1.0, params: { power: 3, dist: 1 } }],
        }, VALID_FLAME_GENOME.xforms[1]],
      },
    };
    expect(() => PresetSchema.parse(good)).not.toThrow();
  });

  it('flame genome round-trips through serialize/loadPreset', () => {
    const preset = PresetSchema.parse(VALID_FLAME_PRESET);
    const restored = loadPreset(JSON.parse(serialize(preset)));
    expect(restored).toEqual(preset);
  });
});

describe('Phase 1 — v2→v3 migration', () => {
  it('v2 preset loads as version 3', () => {
    const result = loadPreset(loadFixture('v2-shader-fractal.json'));
    expect(result.version).toBe(3);
  });

  it('v2 preset keeps renderer = shader-fractal', () => {
    const result = loadPreset(loadFixture('v2-shader-fractal.json'));
    expect(result.renderer).toBe('shader-fractal');
  });

  it('v2 preset has no flame block after migration', () => {
    const result = loadPreset(loadFixture('v2-shader-fractal.json'));
    expect(result.flame).toBeUndefined();
  });

  it('v2 image fields (fractal/view/color/effects) are preserved unchanged', () => {
    const raw = loadFixture('v2-shader-fractal.json') as Record<string, unknown>;
    const result = loadPreset(raw);
    expect(result.fractal.type).toBe((raw['fractal'] as Record<string, unknown>)['type']);
    expect(result.fractal.iterations).toBe((raw['fractal'] as Record<string, unknown>)['iterations']);
    expect(result.view.zoom).toBe((raw['view'] as Record<string, unknown>)['zoom']);
    expect(result.color.palette).toBe((raw['color'] as Record<string, unknown>)['palette']);
    expect(result.effects.tonemap).toBe((raw['effects'] as Record<string, unknown>)['tonemap']);
  });
});

// ---------------------------------------------------------------------------
// migrate alone — coercion and defaults tested directly
// ---------------------------------------------------------------------------
describe('migrate', () => {
  it('handles a completely empty object by returning all DEFAULT_PRESET fields', () => {
    const result = migrate({});
    expect(result.version).toBe(CURRENT_VERSION);
    expect(result.renderer).toBe('shader-fractal');
    expect(result.fractal.type).toBe(DEFAULT_PRESET.fractal.type);
    expect(result.effects.bloomIntensity).toBe(DEFAULT_PRESET.effects.bloomIntensity);
  });

  it('handles null input gracefully', () => {
    const result = migrate(null);
    expect(result.version).toBe(CURRENT_VERSION);
  });

  it('coerces orbitTrap on raw input before parse', () => {
    const raw = { color: { mode: 'orbitTrap' } };
    const result = migrate(raw);
    expect(result.color.mode).toBe('smoothIter');
  });

  it('coerces the legacy webp export format on raw input before parse', () => {
    const result = migrate({ export: { format: 'webp' } });
    expect(result.export.format).toBe('png');
    expect(result.export.width).toBe(DEFAULT_PRESET.export.width);
  });
});
