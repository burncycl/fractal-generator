import type { GeneratorSettingsStore } from '../ports.js';
import { parseGeneratorSettings, type GeneratorSettings } from '../generatorSettings.js';

// GeneratorSettingsStore adapter. Like localStoragePresetStore, this is one of the
// only two files that touch localStorage (AD-9); everything else goes through the port.
const STORAGE_KEY = 'fractal-generator:generator-settings';

export class LocalStorageGeneratorSettingsStore implements GeneratorSettingsStore {
  load(): GeneratorSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return parseGeneratorSettings(raw ? (JSON.parse(raw) as unknown) : null);
    } catch {
      return parseGeneratorSettings(null);
    }
  }

  save(settings: GeneratorSettings): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Quota exceeded or private-browsing restriction — silently skip.
    }
  }
}
