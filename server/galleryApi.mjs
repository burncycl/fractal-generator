// Dependency-free Node HTTP handler for /api/gallery.
// Shared by toprod/server.mjs (file-backed) and vite.config.ts (in-memory dev/test).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_SERIES = 200;
const MAX_ITEMS_PER_SERIES = 20;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const SERIES_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
// Generated designs are named "<Family> #<32-bit seed>". Matching on (renderer, seed, name)
// ensures tweaks to the same generated design still join its series even after a page reload,
// local JSON re-open, or cross-device edit. Non-generated names (e.g. "Default") only group
// by explicit seriesId.
const GENERATED_NAME_RE = /^.+ #\d+$/;

function canonicalJSON(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJSON).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJSON(val[k])).join(',') + '}';
}

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function isPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Lightweight structural validation for untrusted preset JSON on the server. */
export function isValidPresetPayload(p) {
  if (!isPlainObj(p)) return false;
  if (p.version !== 3) return false;
  if (typeof p.name !== 'string' || p.name.length === 0 || p.name.length > 120) return false;
  if (typeof p.seed !== 'number' || !Number.isFinite(p.seed)) return false;
  if (p.renderer !== 'shader-fractal' && p.renderer !== 'flame') return false;
  if (!isPlainObj(p.fractal) || !isPlainObj(p.view) || !isPlainObj(p.color)) return false;
  if (!isPlainObj(p.effects) || !isPlainObj(p.animation) || !isPlainObj(p.quality) || !isPlainObj(p.export)) return false;
  if (p.renderer === 'flame' && !isPlainObj(p.flame)) return false;
  return true;
}

/**
 * Creates a /api/gallery handler.
 * @param {{ filePath?: string | null, securityHeaders?: Record<string, string>, rateLimit?: boolean }} [opts]
 */
export async function createGalleryHandler(opts = {}) {
  const { filePath = null, securityHeaders = {}, rateLimit = true, onSubmit = null } = opts;

  /** @type {Array<{ seriesId: string, createdAt: string, updatedAt: string, items: Array<{ id: string, createdAt: string, preset: unknown }> }>} */
  let seriesList = [];

  let mergedOnBoot = false;
  if (filePath) {
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.series)) {
        const loaded = parsed.series.filter(
          s => isPlainObj(s) && typeof s.seriesId === 'string' && Array.isArray(s.items) && s.items.length > 0,
        );
        // Auto-merge any existing separate series that share the same generated
        // (renderer, seed, name) so legacy splits heal automatically on restart.
        for (const s of loaded) {
          const genItem = s.items.find(it => it?.preset && GENERATED_NAME_RE.test(String(it.preset.name ?? '')));
          const existing = genItem
            ? seriesList.find(t => t.items.some(it =>
                it?.preset
                && it.preset.renderer === genItem.preset.renderer
                && it.preset.seed === genItem.preset.seed
                && it.preset.name === genItem.preset.name,
              ))
            : null;
          if (existing) {
            mergedOnBoot = true;
            const seen = new Set(existing.items.map(it => it.id));
            for (const it of s.items) {
              if (!seen.has(it.id)) { existing.items.push(it); seen.add(it.id); }
            }
            existing.items.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
            existing.items = existing.items.slice(-MAX_ITEMS_PER_SERIES);
            existing.createdAt = existing.items[0].createdAt;
            existing.updatedAt = existing.items[existing.items.length - 1].createdAt;
          } else {
            seriesList.push({ ...s, items: [...s.items] });
          }
        }
        seriesList.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      }
    } catch {
      // Missing or unreadable file on first boot — start empty.
      seriesList = [];
    }
  }

  let writeChain = Promise.resolve();
  const persist = () => {
    if (!filePath) return Promise.resolve();
    const payload = JSON.stringify({ version: 1, series: seriesList });
    const tmp = `${filePath}.tmp`;
    writeChain = writeChain.then(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(tmp, payload, 'utf8');
      await rename(tmp, filePath);
    }).catch(err => {
      console.error('[gallery] persist failed:', err);
    });
    return writeChain;
  };

  if (mergedOnBoot) await persist();

  /** @type {Map<string, number[]>} */
  const rateBuckets = new Map();
  const allowPost = (ip) => {
    if (!rateLimit) return true;
    const now = Date.now();
    const prev = (rateBuckets.get(ip) ?? []).filter(t => now - t < RATE_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX) {
      rateBuckets.set(ip, prev);
      return false;
    }
    prev.push(now);
    rateBuckets.set(ip, prev);
    return true;
  };

  const sendJson = (res, status, data) => {
    const body = Buffer.from(JSON.stringify(data), 'utf8');
    res.writeHead(status, {
      ...securityHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

  /**
   * Handles /api/gallery requests. Returns true if handled, false otherwise.
   */
  async function handleGallery(req, res) {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/api/gallery') return false;

    if (req.method === 'GET' || req.method === 'HEAD') {
      const payload = Buffer.from(JSON.stringify({ series: seriesList }), 'utf8');
      res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': payload.length,
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : payload);
      return true;
    }

    if (req.method === 'POST') {
      const ip = String(req.headers['x-real-ip'] ?? req.socket?.remoteAddress ?? 'local');
      if (!allowPost(ip)) {
        sendJson(res, 429, { error: 'Too many submissions; try again in a minute.' });
        return true;
      }

      let body;
      try {
        const text = await readBody(req);
        body = JSON.parse(text);
      } catch (err) {
        const status = err?.status === 413 ? 413 : 400;
        sendJson(res, status, { error: status === 413 ? 'Payload too large' : 'Invalid JSON' });
        return true;
      }

      if (!isPlainObj(body) || typeof body.seriesId !== 'string' || !SERIES_ID_RE.test(body.seriesId)) {
        sendJson(res, 400, { error: 'Invalid seriesId' });
        return true;
      }
      if (!isValidPresetPayload(body.preset)) {
        sendJson(res, 400, { error: 'Invalid preset payload' });
        return true;
      }

      const nowIso = new Date().toISOString();
      const id = fnv1a32(canonicalJSON(body.preset));
      let idx = seriesList.findIndex(s => s.seriesId === body.seriesId);
      if (idx < 0 && GENERATED_NAME_RE.test(body.preset.name)) {
        idx = seriesList.findIndex(s => s.items.some(item =>
          item.preset
          && item.preset.renderer === body.preset.renderer
          && item.preset.seed === body.preset.seed
          && item.preset.name === body.preset.name,
        ));
      }
      let updated;

      if (idx >= 0) {
        const prev = seriesList[idx];
        const already = prev.items.some(item => item.id === id);
        const items = already
          ? prev.items
          : [...prev.items, { id, createdAt: nowIso, preset: body.preset }].slice(-MAX_ITEMS_PER_SERIES);
        updated = {
          seriesId: prev.seriesId,
          createdAt: prev.createdAt,
          updatedAt: already ? prev.updatedAt : nowIso,
          items,
        };
      } else {
        updated = {
          seriesId: body.seriesId,
          createdAt: nowIso,
          updatedAt: nowIso,
          items: [{ id, createdAt: nowIso, preset: body.preset }],
        };
      }

      const targetSeriesId = updated.seriesId;
      seriesList = [updated, ...seriesList.filter(s => s.seriesId !== targetSeriesId)]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, MAX_SERIES);

      await persist();
      if (typeof onSubmit === 'function') onSubmit();
      sendJson(res, 201, { series: updated });
      return true;
    }

    res.writeHead(405, { ...securityHeaders, Allow: 'GET, HEAD, POST' }).end();
    return true;
  }

  handleGallery.getStats = () => ({
    seriesCount: seriesList.length,
    itemCount: seriesList.reduce((n, s) => n + s.items.length, 0),
  });

  return handleGallery;
}
