import type { GalleryStore } from '../ports.js';
import type { GallerySeries } from '../gallery.js';
import type { FractalPreset } from '../preset.js';
import { loadPreset, serialize } from '../../schema/migrations.js';

// HttpGalleryStore — talks to /api/gallery on the same origin.
// Treats every server payload as untrusted (validates presets through loadPreset)
// and never throws from submit() so local downloads still succeed offline.
export class HttpGalleryStore implements GalleryStore {
  constructor(private readonly endpoint = '/api/gallery') {}

  async list(): Promise<GallerySeries[]> {
    const res = await fetch(this.endpoint, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Gallery unavailable (${res.status})`);
    const data = await res.json() as { series?: unknown };
    if (!Array.isArray(data.series)) return [];

    const valid: GallerySeries[] = [];
    for (const raw of data.series) {
      const s = this._parseSeries(raw);
      if (s) valid.push(s);
    }
    return valid;
  }

  async submit(seriesId: string, preset: FractalPreset): Promise<GallerySeries | null> {
    try {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId,
          preset: JSON.parse(serialize(preset)) as unknown,
        }),
      });
      if (!res.ok) return null;
      const data = await res.json() as { series?: unknown };
      return this._parseSeries(data.series);
    } catch {
      return null;
    }
  }

  private _parseSeries(raw: unknown): GallerySeries | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj['seriesId'] !== 'string' || !Array.isArray(obj['items'])) return null;
    const items: GallerySeries['items'] = [];
    for (const entry of obj['items']) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      if (typeof e['id'] !== 'string' || typeof e['createdAt'] !== 'string') continue;
      try {
        const preset = loadPreset(e['preset']);
        items.push({ id: e['id'], createdAt: e['createdAt'], preset });
      } catch {
        // Ignore invalid or incompatible entries.
      }
    }
    if (items.length === 0) return null;
    return {
      seriesId: obj['seriesId'],
      createdAt: typeof obj['createdAt'] === 'string' ? obj['createdAt'] : items[0].createdAt,
      updatedAt: typeof obj['updatedAt'] === 'string' ? obj['updatedAt'] : items[items.length - 1].createdAt,
      items,
    };
  }
}
