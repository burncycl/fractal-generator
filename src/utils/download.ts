import type { FractalPreset } from '../app/preset.js';

// Pure filename builder — no browser download side-effects (AD-9).
// Browser download adapter lives in app/adapters/fileDownload.ts (Phase 9).
// `date` must be provided by the caller (ISO YYYY-MM-DD) so this stays pure/deterministic.
export function buildFilename(preset: FractalPreset, format: 'png' | 'webp' | 'json', date: string): string {
  const safeName = preset.name.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase();
  return `${safeName}_${date}_${preset.seed}.${format}`;
}
