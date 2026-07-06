import type { FractalPreset } from '../app/preset.js';

function canonicalJSON(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJSON).join(',') + ']';
  const keys = Object.keys(val as object).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJSON((val as Record<string, unknown>)[k])).join(',') + '}';
}

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function hashPreset(preset: FractalPreset): string {
  return fnv1a32(canonicalJSON(preset)).toString(16).padStart(8, '0');
}

// computeFlameKey — FNV-1a dirty key over the flame-relevant preset fields
// (renderer, seed, flame genome, view).  Changes to color/effects/animation/export
// do NOT change the key and therefore do NOT reset accumulation.
// Excludes undefined flame block to keep the key stable when renderer='shader-fractal'.
export function computeFlameKey(preset: FractalPreset): string {
  const relevant: Record<string, unknown> = {
    renderer: preset.renderer,
    seed:     preset.seed,
    view:     preset.view,
  };
  if (preset.flame !== undefined) relevant['flame'] = preset.flame;
  return fnv1a32(canonicalJSON(relevant)).toString(16).padStart(8, '0');
}
