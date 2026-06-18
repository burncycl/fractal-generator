import type { PresetStore } from '../ports.js';
import type { FractalPreset } from '../preset.js';

// Phase 1 stub. Replaced by localStoragePresetStore in Phase 6.
export class NoopPresetStore implements PresetStore {
  load(): FractalPreset | null {
    return null;
  }
  save(_preset: FractalPreset): void {
    // no-op until Phase 6
  }
}
