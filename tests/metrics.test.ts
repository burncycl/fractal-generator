import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createMetrics, type MetricsSnapshot } from '../server/metricsApi.mjs';

function mockCall(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>,
  method: string,
  url: string,
  opts: { body?: unknown; headers?: Record<string, string> } = {},
) {
  return new Promise<{ handled: boolean; status: number; contentType: string; text: string }>((resolve, reject) => {
    const req = Object.assign(new EventEmitter(), {
      method,
      url,
      headers: opts.headers ?? {},
      socket: { remoteAddress: '127.0.0.1' },
      destroy() {},
    }) as unknown as IncomingMessage;
    let status = 200;
    let contentType = '';
    let text = '';
    const res = {
      writeHead(code: number, headers?: Record<string, string | number>) {
        status = code;
        contentType = String(headers?.['Content-Type'] ?? '');
        return res;
      },
      end(chunk?: Buffer | string) {
        if (chunk) text += chunk.toString();
        resolve({ handled: true, status, contentType, text });
      },
    } as unknown as ServerResponse;

    handler(req, res).then(handled => {
      if (!handled) resolve({ handled: false, status: 0, contentType: '', text: '' });
    }).catch(reject);

    queueMicrotask(() => {
      if (opts.body !== undefined) {
        req.emit('data', Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body), 'utf8'));
      }
      req.emit('end');
    });
  });
}

describe('server/metricsApi.mjs', () => {
  it('tracks visits (desktop/mobile/unique), events, gallery stats, and persists to disk', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fg-metrics-'));
    const filePath = path.join(dir, 'metrics.json');
    try {
      const m1 = await createMetrics({
        filePath,
        rateLimit: false,
        getGalleryStats: () => ({ seriesCount: 3, itemCount: 7 }),
      });

      const desktopReq = { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64)', 'x-real-ip': '10.0.0.1' } } as unknown as IncomingMessage;
      const mobileReq  = { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 'x-real-ip': '10.0.0.2' } } as unknown as IncomingMessage;

      m1.recordVisit(desktopReq);
      m1.recordVisit(desktopReq); // same visitor -> 2 total, 1 unique
      m1.recordVisit(mobileReq);  // new mobile visitor -> 3 total, 2 unique

      const post1 = await mockCall(m1.handleMetrics, 'POST', '/api/metrics', { body: { event: 'generate_fractal' } });
      expect(post1.status).toBe(204);
      const post2 = await mockCall(m1.handleMetrics, 'POST', '/api/metrics', { body: { event: 'download_png' } });
      expect(post2.status).toBe(204);
      const post3 = await mockCall(m1.handleMetrics, 'POST', '/api/metrics', { body: { event: 'gallery_open' } });
      expect(post3.status).toBe(204);
      const bad = await mockCall(m1.handleMetrics, 'POST', '/api/metrics', { body: { event: 'bogus_event' } });
      expect(bad.status).toBe(400);

      await m1.flushNow();

      // Reload from disk in a fresh instance.
      const m2 = await createMetrics({
        filePath,
        rateLimit: false,
        getGalleryStats: () => ({ seriesCount: 3, itemCount: 7 }),
      });
      const getJson = await mockCall(m2.handleMetrics, 'GET', '/metrics');
      expect(getJson.status).toBe(200);
      expect(getJson.contentType).toContain('application/json');
      const snap = JSON.parse(getJson.text) as MetricsSnapshot;

      expect(snap.visits.total).toBe(3);
      expect(snap.visits.desktop).toBe(2);
      expect(snap.visits.mobile).toBe(1);
      expect(snap.visits.uniqueVisitors).toBe(2);
      expect(snap.generates).toEqual({ total: 1, fractal: 1, flame: 0 });
      expect(snap.downloads).toEqual({ total: 1, image: 1, imagePng: 1, imageJpeg: 0, design: 0 });
      expect(snap.gallery).toEqual({
        seriesCount: 3, itemCount: 7, opens: 1, loads: 0, jsonDownloads: 0, submissions: 0,
      });

      // Prometheus text format via ?format=prometheus
      const getProm = await mockCall(m2.handleMetrics, 'GET', '/metrics?format=prometheus');
      expect(getProm.status).toBe(200);
      expect(getProm.contentType).toContain('text/plain');
      expect(getProm.text).toContain('fractal_visits_total 3');
      expect(getProm.text).toContain('fractal_generates_total{kind="fractal"} 1');
      expect(getProm.text).toContain('fractal_downloads_total{kind="png"} 1');
      expect(getProm.text).toContain('fractal_gallery_series 3');

      // HTML dashboard when opened in a browser (Accept: text/html)
      const getHtml = await mockCall(m2.handleMetrics, 'GET', '/metrics', {
        headers: { accept: 'text/html,application/xhtml+xml' },
      });
      expect(getHtml.status).toBe(200);
      expect(getHtml.contentType).toContain('text/html');
      expect(getHtml.text).toContain('Fractal Generator Metrics');
      expect(getHtml.text).toContain('Daily Visits');
      expect(getHtml.text).toContain('Visits by Device');
      expect(getHtml.text).toContain('Downloads by Format');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
