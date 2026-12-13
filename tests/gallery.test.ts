import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  upsertGallerySeries, SeriesTracker, isValidSeriesId, findMatchingSeriesId,
  MAX_ITEMS_PER_SERIES, type GallerySeries,
} from '../src/app/gallery.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { generateFractalPreset } from '../src/randomizer/generateFractal.js';
import { createGalleryHandler, isValidPresetPayload, type GalleryHandler } from '../server/galleryApi.mjs';
import type { IncomingMessage, ServerResponse } from 'node:http';

describe('upsertGallerySeries (pure series grouping)', () => {
  it('creates a new series and appends tweaked presets within the same seriesId', () => {
    const p1 = generateFractalPreset(11, { style: 'coast' });
    const p2 = { ...p1, color: { ...p1.color, hueShift: 45 } };

    const r1 = upsertGallerySeries([], 'series-aaa', p1, '2026-12-13T01:00:00.000Z');
    expect(r1.list).toHaveLength(1);
    expect(r1.series.items).toHaveLength(1);

    const r2 = upsertGallerySeries(r1.list, 'series-aaa', p2, '2026-12-13T01:01:00.000Z');
    expect(r2.list).toHaveLength(1);
    expect(r2.series.items).toHaveLength(2);
    expect(r2.series.items[0].preset).toEqual(p1);
    expect(r2.series.items[1].preset).toEqual(p2);
    expect(r2.series.updatedAt).toBe('2026-12-13T01:01:00.000Z');
  });

  it('deduplicates identical presets downloaded twice in the same series', () => {
    const p1 = generateFractalPreset(12, { style: 'spirals' });
    const r1 = upsertGallerySeries([], 'series-bbb', p1, '2026-12-13T01:00:00.000Z');
    const r2 = upsertGallerySeries(r1.list, 'series-bbb', { ...p1 }, '2026-12-13T01:05:00.000Z');
    expect(r2.series.items).toHaveLength(1);
    expect(r2.series.updatedAt).toBe('2026-12-13T01:00:00.000Z');
  });

  it('keeps distinct series separate and sorted newest-updated first', () => {
    const p1 = generateFractalPreset(1, { style: 'coast' });
    const p2 = generateFractalPreset(2, { style: 'julia' });
    let list: GallerySeries[] = [];
    list = upsertGallerySeries(list, 'series-1', p1, '2026-12-13T01:00:00.000Z').list;
    list = upsertGallerySeries(list, 'series-2', p2, '2026-12-13T01:02:00.000Z').list;
    expect(list.map(s => s.seriesId)).toEqual(['series-2', 'series-1']);

    // Updating series-1 brings it back to the top.
    const p1b = { ...p1, color: { ...p1.color, saturation: 1.5 } };
    list = upsertGallerySeries(list, 'series-1', p1b, '2026-12-13T01:05:00.000Z').list;
    expect(list.map(s => s.seriesId)).toEqual(['series-1', 'series-2']);
  });

  it('caps items per series at MAX_ITEMS_PER_SERIES', () => {
    let list: GallerySeries[] = [];
    for (let i = 0; i < MAX_ITEMS_PER_SERIES + 5; i++) {
      const p = { ...DEFAULT_PRESET, seed: i + 1 };
      list = upsertGallerySeries(list, 'series-cap', p, `2026-12-13T01:${String(i).padStart(2, '0')}:00.000Z`).list;
    }
    expect(list[0].items).toHaveLength(MAX_ITEMS_PER_SERIES);
  });
});

describe('SeriesTracker', () => {
  it('holds one seriesId until startNew() is called', () => {
    const tracker = new SeriesTracker();
    const first = tracker.current();
    expect(isValidSeriesId(first)).toBe(true);
    expect(tracker.current()).toBe(first);

    const second = tracker.startNew();
    expect(isValidSeriesId(second)).toBe(true);
    expect(second).not.toBe(first);
    expect(tracker.current()).toBe(second);

    expect(tracker.resume('series-from-gallery')).toBe('series-from-gallery');
    expect(tracker.current()).toBe('series-from-gallery');
  });
});

describe('findMatchingSeriesId', () => {
  it('matches by exact preset hash or falls back to (renderer, seed, name)', () => {
    const p1 = generateFractalPreset(77, { style: 'spirals' });
    const p2 = generateFractalPreset(88, { style: 'julia' });
    const list = upsertGallerySeries([], 'series-spirals', p1, '2026-12-13T01:00:00.000Z').list;

    // Exact match
    expect(findMatchingSeriesId(list, p1)).toBe('series-spirals');
    // Fallback: same seed/name/renderer with different export dimensions
    expect(findMatchingSeriesId(list, { ...p1, export: { ...p1.export, width: 1080, height: 2400 } })).toBe('series-spirals');
    // Unrelated preset returns null
    expect(findMatchingSeriesId(list, p2)).toBeNull();
  });
});

describe('server/galleryApi.mjs', () => {
  function mockCall(handler: GalleryHandler, method: string, url: string, body?: unknown) {
    return new Promise<{ handled: boolean; status: number; json: unknown }>((resolve, reject) => {
      const req = Object.assign(new EventEmitter(), {
        method,
        url,
        headers: {},
        socket: { remoteAddress: '127.0.0.1' },
        destroy() {},
      }) as unknown as IncomingMessage;
      let status = 200;
      let raw = '';
      const res = {
        writeHead(code: number) { status = code; return res; },
        end(chunk?: Buffer | string) {
          if (chunk) raw += chunk.toString();
          resolve({ handled: true, status, json: raw ? JSON.parse(raw) : null });
        },
      } as unknown as ServerResponse;
      handler(req, res).then(handled => {
        if (!handled) resolve({ handled: false, status: 0, json: null });
      }).catch(reject);
      queueMicrotask(() => {
        if (body !== undefined) {
          req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8'));
        }
        req.emit('end');
      });
    });
  }

  it('validates presets and rejects malformed payloads', () => {
    expect(isValidPresetPayload(DEFAULT_PRESET)).toBe(true);
    expect(isValidPresetPayload({ ...DEFAULT_PRESET, version: 2 })).toBe(false);
    expect(isValidPresetPayload({ ...DEFAULT_PRESET, renderer: 'flame' })).toBe(false); // missing flame block
    expect(isValidPresetPayload(null)).toBe(false);
  });

  it('persists series to disk and reloads across restarts', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fg-gallery-'));
    const filePath = path.join(dir, 'gallery.json');
    try {
      const h1 = await createGalleryHandler({ filePath, rateLimit: false });
      const p1 = generateFractalPreset(3, { style: 'islands' });
      const p2 = { ...p1, color: { ...p1.color, hueShift: -30 } };

      const post1 = await mockCall(h1, 'POST', '/api/gallery', { seriesId: 'run-alpha', preset: p1 });
      expect(post1.status).toBe(201);
      const post2 = await mockCall(h1, 'POST', '/api/gallery', { seriesId: 'run-alpha', preset: p2 });
      expect(post2.status).toBe(201);

      const bad = await mockCall(h1, 'POST', '/api/gallery', { seriesId: 'bad id!', preset: p1 });
      expect(bad.status).toBe(400);

      // Fresh handler instance reading the same file on disk.
      const h2 = await createGalleryHandler({ filePath, rateLimit: false });
      const get = await mockCall(h2, 'GET', '/api/gallery');
      expect(get.status).toBe(200);
      const data = get.json as { series: GallerySeries[] };
      expect(data.series).toHaveLength(1);
      expect(data.series[0].seriesId).toBe('run-alpha');
      expect(data.series[0].items).toHaveLength(2);

      // Submitting another tweak of the same generated preset under a DIFFERENT seriesId
      // (e.g. after a page reload or cross-device edit) merges into the existing series.
      const p3 = { ...p1, color: { ...p1.color, hueShift: 90 } };
      const post3 = await mockCall(h2, 'POST', '/api/gallery', { seriesId: 'run-reloaded-tab', preset: p3 });
      expect(post3.status).toBe(201);
      const get2 = await mockCall(h2, 'GET', '/api/gallery');
      const data2 = get2.json as { series: GallerySeries[] };
      expect(data2.series).toHaveLength(1);
      expect(data2.series[0].seriesId).toBe('run-alpha');
      expect(data2.series[0].items).toHaveLength(3);

      // Non-generated presets ("Default") with different seriesIds stay separate.
      await mockCall(h2, 'POST', '/api/gallery', { seriesId: 'def-1', preset: DEFAULT_PRESET });
      await mockCall(h2, 'POST', '/api/gallery', { seriesId: 'def-2', preset: { ...DEFAULT_PRESET, view: { ...DEFAULT_PRESET.view, zoom: 2 } } });
      const get3 = await mockCall(h2, 'GET', '/api/gallery');
      expect((get3.json as { series: GallerySeries[] }).series).toHaveLength(3);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
