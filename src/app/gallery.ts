// Gallery domain types, series grouping, and session series tracker.
// Pure module (AD-9): no DOM, no fetch, no gl.

import type { FractalPreset } from './preset.js';
import { hashPreset } from '../utils/hash.js';

export type GalleryItem = {
  /** Content hash of `preset` (deduplicates identical downloads within a series). */
  id: string;
  createdAt: string;
  preset: FractalPreset;
};

export type GallerySeries = {
  seriesId: string;
  createdAt: string;
  updatedAt: string;
  /** Chronological order: index 0 is the first download in the Generate run. */
  items: GalleryItem[];
};

export const MAX_SERIES = 200;
export const MAX_ITEMS_PER_SERIES = 20;

const SERIES_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export function isValidSeriesId(id: unknown): id is string {
  return typeof id === 'string' && SERIES_ID_RE.test(id);
}

/**
 * Pure insert/update of a preset into a gallery series list.
 * - Downloads with the same `seriesId` append to that series.
 * - Identical presets (same `hashPreset`) within the same series are deduplicated.
 * - Series are ordered newest-`updatedAt` first, bounded to `MAX_SERIES`.
 */
export function upsertGallerySeries(
  existing: readonly GallerySeries[],
  seriesId: string,
  preset: FractalPreset,
  nowIso: string,
): { list: GallerySeries[]; series: GallerySeries } {
  const id = hashPreset(preset);
  const idx = existing.findIndex(s => s.seriesId === seriesId);
  let series: GallerySeries;

  if (idx >= 0) {
    const prev = existing[idx];
    const already = prev.items.some(item => item.id === id);
    const items = already
      ? prev.items
      : [...prev.items, { id, createdAt: nowIso, preset }].slice(-MAX_ITEMS_PER_SERIES);
    series = {
      seriesId: prev.seriesId,
      createdAt: prev.createdAt,
      updatedAt: already ? prev.updatedAt : nowIso,
      items,
    };
  } else {
    series = {
      seriesId,
      createdAt: nowIso,
      updatedAt: nowIso,
      items: [{ id, createdAt: nowIso, preset }],
    };
  }

  const others = existing.filter(s => s.seriesId !== seriesId);
  const list = [series, ...others]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_SERIES);

  return { list, series };
}

/** Generates a URL-safe random series identifier for a single Generate run. */
export function makeSeriesId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Finds the gallery series that an opened preset belongs to:
 * 1. Exact content-hash match (`item.id === hashPreset(preset)`).
 * 2. Fallback: same `(renderer, seed, name)` (e.g. a saved design whose export size
 *    was edited, or an earlier download from the same Generate run).
 * Returns null if the preset is not in the gallery yet.
 */
export function findMatchingSeriesId(
  seriesList: readonly GallerySeries[],
  preset: FractalPreset,
): string | null {
  const id = hashPreset(preset);
  for (const s of seriesList) {
    if (s.items.some(item => item.id === id)) return s.seriesId;
  }
  for (const s of seriesList) {
    if (s.items.some(item =>
      item.preset.renderer === preset.renderer
      && item.preset.seed === preset.seed
      && item.preset.name === preset.name,
    )) {
      return s.seriesId;
    }
  }
  return null;
}

/**
 * Tracks the active Generate-run series ID for the current browser session.
 * Every Generate Fractal / Generate Flame starts a new series; loading a design
 * from the gallery (or opening a local .json that matches an existing gallery
 * series) resumes that series so subsequent downloads continue it.
 */
export class SeriesTracker {
  private _seriesId: string;

  constructor(initialId: string = makeSeriesId()) {
    this._seriesId = initialId;
  }

  current(): string {
    return this._seriesId;
  }

  startNew(): string {
    this._seriesId = makeSeriesId();
    return this._seriesId;
  }

  resume(seriesId: string): string {
    if (isValidSeriesId(seriesId)) {
      this._seriesId = seriesId;
      return this._seriesId;
    }
    return this.startNew();
  }
}
