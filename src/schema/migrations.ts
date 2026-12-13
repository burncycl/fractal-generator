import { PresetSchema, CURRENT_VERSION } from './preset.js';
import { DEFAULT_PRESET } from '../app/preset.js';
import type { FractalPreset } from '../app/preset.js';

// migrate() — operates on RAW input (unknown shape), BEFORE PresetSchema.parse.
// 1. Coerces deprecated enum values (Class C): orbitTrap → smoothIter,
//    export.format 'webp' → 'png'.
// 2. Deep-merges raw fields over DEFAULT_PRESET so missing fields get defaults (Class B).
// 3. Stamps version = CURRENT_VERSION.
export function migrate(raw: unknown): FractalPreset {
  const obj: Record<string, unknown> =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};

  // Class C — coerce orbitTrap before parse (decision #9, version-independent).
  const colorRaw: Record<string, unknown> =
    typeof obj['color'] === 'object' && obj['color'] !== null
      ? { ...(obj['color'] as Record<string, unknown>) }
      : {};
  if (colorRaw['mode'] === 'orbitTrap') {
    colorRaw['mode'] = 'smoothIter';
  }

  const fractalRaw: Record<string, unknown> =
    typeof obj['fractal'] === 'object' && obj['fractal'] !== null
      ? (obj['fractal'] as Record<string, unknown>)
      : {};
  const viewRaw: Record<string, unknown> =
    typeof obj['view'] === 'object' && obj['view'] !== null
      ? (obj['view'] as Record<string, unknown>)
      : {};
  const effectsRaw: Record<string, unknown> =
    typeof obj['effects'] === 'object' && obj['effects'] !== null
      ? (obj['effects'] as Record<string, unknown>)
      : {};
  const animationRaw: Record<string, unknown> =
    typeof obj['animation'] === 'object' && obj['animation'] !== null
      ? (obj['animation'] as Record<string, unknown>)
      : {};
  const qualityRaw: Record<string, unknown> =
    typeof obj['quality'] === 'object' && obj['quality'] !== null
      ? (obj['quality'] as Record<string, unknown>)
      : {};
  // Class C — coerce the retired 'webp' export format before parse (version-independent).
  // WebP export was replaced by JPEG; PNG is the lossless stand-in for old presets.
  const exportRaw: Record<string, unknown> =
    typeof obj['export'] === 'object' && obj['export'] !== null
      ? { ...(obj['export'] as Record<string, unknown>) }
      : {};
  if (exportRaw['format'] === 'webp') {
    exportRaw['format'] = 'png';
  }

  // v2→v3: preserve renderer when present; default to 'shader-fractal'.
  // Never fabricate a flame block for non-flame presets.
  const renderer: 'shader-fractal' | 'flame' =
    obj['renderer'] === 'flame' ? 'flame' : 'shader-fractal';
  const flameRaw =
    renderer === 'flame' &&
    typeof obj['flame'] === 'object' && obj['flame'] !== null
      ? obj['flame']
      : undefined;

  // Class B — fill missing fields from DEFAULT_PRESET, field-by-field deep merge.
  const merged: FractalPreset = {
    version:  CURRENT_VERSION,
    name:     typeof obj['name']   === 'string' ? obj['name']   : DEFAULT_PRESET.name,
    seed:     typeof obj['seed']   === 'number' ? obj['seed']   : DEFAULT_PRESET.seed,
    renderer,
    ...(flameRaw !== undefined ? { flame: flameRaw as FractalPreset['flame'] } : {}),
    fractal: {
      ...DEFAULT_PRESET.fractal,
      ...fractalRaw,
    } as FractalPreset['fractal'],
    view: {
      ...DEFAULT_PRESET.view,
      ...viewRaw,
    } as FractalPreset['view'],
    color: {
      ...DEFAULT_PRESET.color,
      ...colorRaw,
    } as FractalPreset['color'],
    effects: {
      ...DEFAULT_PRESET.effects,
      ...effectsRaw,
    } as FractalPreset['effects'],
    animation: {
      ...DEFAULT_PRESET.animation,
      ...animationRaw,
    } as FractalPreset['animation'],
    quality: {
      ...DEFAULT_PRESET.quality,
      ...qualityRaw,
    } as FractalPreset['quality'],
    export: {
      ...DEFAULT_PRESET.export,
      ...exportRaw,
    } as FractalPreset['export'],
  };

  return merged;
}

// loadPreset — canonical entry point for loading a preset from unknown input.
// Always: migrate first, then parse (order is normative per spec).
export function loadPreset(raw: unknown): FractalPreset {
  const migrated = migrate(raw);
  return PresetSchema.parse(migrated);
}

// serialize — canonical serialization for export/hash/golden tests (G3).
// Operates on FractalPreset only; RuntimeState fields never appear in output.
export function serialize(preset: FractalPreset): string {
  return JSON.stringify(preset);
}
