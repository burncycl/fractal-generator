import type { Exporter } from '../ports.js';
import type { FractalPreset } from '../preset.js';
import type { ExportOptions } from '../../renderer/Renderer.js';

// Phase 1 stub. Replaced by ExportService wiring in Phase 9.
export class NoopExporter implements Exporter {
  export(_preset: FractalPreset, _options: ExportOptions): Promise<Blob> {
    return Promise.reject(new Error('export not implemented until Phase 9'));
  }
}
