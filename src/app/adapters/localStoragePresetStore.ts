import type { PresetStore } from '../ports.js';
import type { FractalPreset } from '../preset.js';
import { loadPreset } from '../../schema/migrations.js';

// One of the only two files that access localStorage directly (AD-9); the other is
// localStorageGeneratorSettingsStore. Everything else goes through a port.
const STORAGE_KEY = 'fractal-generator:preset';

export class LocalStoragePresetStore implements PresetStore {
  load(): FractalPreset | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return loadPreset(JSON.parse(raw) as unknown);
    } catch {
      return null;
    }
  }

  save(preset: FractalPreset): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preset));
    } catch {
      // Quota exceeded or private-browsing restriction — silently skip.
    }
  }
}
