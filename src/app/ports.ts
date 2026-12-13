import type { FractalPreset } from './preset.js';
import type { ExportOptions } from '../renderer/Renderer.js';
import type { GeneratorSettings } from './generatorSettings.js';
import type { GallerySeries } from './gallery.js';

export type { FractalPreset, ExportOptions, GallerySeries };

// Typed error thrown by the Exporter when the requested render size exceeds GPU limits
// or the 4K cap. The UI catches this and shows a non-blocking message (Phase 9).
export class ExportSizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportSizeError';
  }
}

// PresetStore — local persistence. Adapter: localStorage (key by name or hash).
export interface PresetStore {
  load(): FractalPreset | null;
  save(preset: FractalPreset): void;
  list?(): string[];
  remove?(name: string): void;
}

// GeneratorSettingsStore — the user's generator preferences (which families the
// Generate buttons may draw from). Separate from PresetStore on purpose: these
// are preferences, never image state. Adapter: localStorage.
// `load` never fails: unreadable storage yields the defaults.
export interface GeneratorSettingsStore {
  load(): GeneratorSettings;
  save(settings: GeneratorSettings): void;
}

// Exporter — turn a preset into an encoded image Blob.
// Adapter: ExportService (uses Renderer.renderToBuffer internally).
// Triggering the browser file download is a SEPARATE adapter (app/adapters/fileDownload.ts).
export interface Exporter {
  export(preset: FractalPreset, options: ExportOptions): Promise<Blob>;
}

// Clock — injectable time source so animation is deterministically testable (B2).
// Adapter: requestAnimationFrame.
export interface Clock {
  now(): number;
  onFrame(cb: (dtSeconds: number) => void): () => void;
}

// GalleryStore — shared community gallery of downloaded designs, grouped into
// series by Generate run. Adapter: HttpGalleryStore (/api/gallery).
export interface GalleryStore {
  list(): Promise<GallerySeries[]>;
  submit(seriesId: string, preset: FractalPreset): Promise<GallerySeries | null>;
}
