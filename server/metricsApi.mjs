// Dependency-free Node metrics collector & HTTP handler for /metrics and /api/metrics.
// Persists counters atomically to disk (data/metrics.json in prod; in-memory in dev).
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const MAX_BODY_BYTES = 1024;
const MAX_DAYS_KEPT = 30;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 120;

export const VALID_EVENTS = new Set([
  'generate_fractal',
  'generate_flame',
  'download_png',
  'download_jpeg',
  'download_design',
  'gallery_open',
  'gallery_load',
  'gallery_json',
  'gallery_submit',
]);

function todayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function defaultState() {
  return {
    version: 1,
    since: new Date().toISOString(),
    visits: {
      total: 0,
      mobile: 0,
      desktop: 0,
      uniqueCount: 0,
      /** @type {Record<string, number>} */
      byDay: {},
    },
    generates: { fractal: 0, flame: 0 },
    downloads: { png: 0, jpeg: 0, design: 0 },
    gallery: { opens: 0, loads: 0, jsonDownloads: 0, submissions: 0 },
  };
}

function isMobileUA(ua) {
  return /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua);
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function pct(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

function barRow(label, value, total, color) {
  const p = pct(value, total);
  return `
    <div class="bar-row">
      <div class="bar-head"><span>${escHtml(label)}</span><span><strong>${value.toLocaleString()}</strong> <span class="muted">(${p}%)</span></span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${p}%;background:${color}"></div></div>
    </div>`;
}

function formatDashboardHtml(snap) {
  const days = Object.entries(snap.visits.byDay).sort(([a], [b]) => a.localeCompare(b));
  const maxDay = Math.max(1, ...days.map(([, n]) => n));
  const chartBars = days.length === 0
    ? '<div class="empty">No visits recorded yet.</div>'
    : `<div class="chart">${days.map(([day, n]) => {
        const h = Math.max(4, Math.round((n / maxDay) * 100));
        return `<div class="col" title="${escHtml(day)}: ${n} visits">
          <div class="col-val">${n}</div>
          <div class="col-bar" style="height:${h}%"></div>
          <div class="col-lbl">${escHtml(day.slice(5))}</div>
        </div>`;
      }).join('')}</div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Metrics — Fractal Background Generator</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 24px 20px 48px;
      background: #0a0c12; color: #e9edf3;
      font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .wrap { max-width: 1040px; margin: 0 auto; }
    header {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      flex-wrap: wrap; margin-bottom: 22px; padding-bottom: 14px;
      border-bottom: 1px solid rgba(255,255,255,0.12);
    }
    h1 { margin: 0; font-size: 22px; letter-spacing: -0.01em; }
    .sub { color: rgba(255,255,255,0.62); font-size: 13px; margin-top: 2px; }
    .links { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      display: inline-block; padding: 6px 12px; border-radius: 6px; text-decoration: none;
      color: #e9edf3; background: rgba(255,255,255,0.07);
      border: 1px solid rgba(255,255,255,0.18); font-size: 13px;
    }
    .btn:hover { background: rgba(255,255,255,0.16); }
    .btn-primary { background: rgba(127,212,255,0.16); border-color: rgba(127,212,255,0.65); font-weight: 600; }
    .kpis {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px; margin-bottom: 20px;
    }
    .card {
      background: #111520; border: 1px solid rgba(255,255,255,0.1);
      border-radius: 10px; padding: 16px 18px;
    }
    .kpi-label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #9fdcff; }
    .kpi-val { font-size: 32px; font-weight: 700; margin: 4px 0 4px; line-height: 1.1; }
    .kpi-meta { font-size: 12px; color: rgba(255,255,255,0.65); }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin-bottom: 20px; }
    h2 { margin: 0 0 12px; font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #9fdcff; }
    .bar-row { margin-bottom: 11px; }
    .bar-row:last-child { margin-bottom: 0; }
    .bar-head { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }
    .muted { color: rgba(255,255,255,0.55); }
    .bar-track { height: 8px; background: rgba(255,255,255,0.08); border-radius: 999px; overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; }
    .chart {
      display: flex; align-items: flex-end; gap: 6px; height: 170px;
      padding: 18px 4px 0; overflow-x: auto;
    }
    .col {
      flex: 1 0 26px; max-width: 48px; height: 100%;
      display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px;
    }
    .col-val { font-size: 11px; color: rgba(255,255,255,0.7); }
    .col-bar { width: 100%; border-radius: 4px 4px 0 0; background: linear-gradient(180deg, #7fd4ff, #3b82f6); min-height: 4px; }
    .col-lbl { font-size: 10px; color: rgba(255,255,255,0.55); white-space: nowrap; }
    .empty { padding: 28px 0; text-align: center; color: rgba(255,255,255,0.5); }
    .stat-list { display: grid; grid-template-columns: 1fr auto; gap: 8px 16px; margin: 0; font-size: 13px; }
    .stat-list dt { color: rgba(255,255,255,0.75); }
    .stat-list dd { margin: 0; font-weight: 600; text-align: right; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Fractal Generator Metrics</h1>
        <div class="sub">
          Tracking since ${escHtml(snap.since.slice(0, 10))} · Server uptime ${escHtml(fmtUptime(snap.server.uptimeSeconds))}
        </div>
      </div>
      <div class="links">
        <a class="btn btn-primary" href="/metrics">Refresh</a>
        <a class="btn" href="/metrics?format=json">JSON</a>
        <a class="btn" href="/metrics?format=prometheus">Prometheus</a>
        <a class="btn" href="/">← App</a>
      </div>
    </header>

    <section class="kpis">
      <div class="card">
        <div class="kpi-label">Visits</div>
        <div class="kpi-val">${snap.visits.total.toLocaleString()}</div>
        <div class="kpi-meta">${snap.visits.today.toLocaleString()} today · ${snap.visits.uniqueVisitors.toLocaleString()} unique</div>
      </div>
      <div class="card">
        <div class="kpi-label">Generates</div>
        <div class="kpi-val">${snap.generates.total.toLocaleString()}</div>
        <div class="kpi-meta">${snap.generates.fractal.toLocaleString()} fractal · ${snap.generates.flame.toLocaleString()} flame</div>
      </div>
      <div class="card">
        <div class="kpi-label">Downloads</div>
        <div class="kpi-val">${snap.downloads.total.toLocaleString()}</div>
        <div class="kpi-meta">${snap.downloads.image.toLocaleString()} images · ${snap.downloads.design.toLocaleString()} designs</div>
      </div>
      <div class="card">
        <div class="kpi-label">Gallery</div>
        <div class="kpi-val">${snap.gallery.itemCount.toLocaleString()}</div>
        <div class="kpi-meta">${snap.gallery.seriesCount.toLocaleString()} series · ${snap.gallery.opens.toLocaleString()} opens · ${snap.gallery.loads.toLocaleString()} loads</div>
      </div>
    </section>

    <section class="card" style="margin-bottom:20px">
      <h2>Daily Visits (Last 30 Days)</h2>
      ${chartBars}
    </section>

    <section class="grid-2">
      <div class="card">
        <h2>Visits by Device</h2>
        ${barRow('Desktop', snap.visits.desktop, snap.visits.total, '#7fd4ff')}
        ${barRow('Mobile', snap.visits.mobile, snap.visits.total, '#a78bfa')}
      </div>
      <div class="card">
        <h2>Generates by Type</h2>
        ${barRow('Generate Fractal', snap.generates.fractal, snap.generates.total, '#38bdf8')}
        ${barRow('Generate Flame', snap.generates.flame, snap.generates.total, '#fb923c')}
      </div>
      <div class="card">
        <h2>Downloads by Format</h2>
        ${barRow('PNG Image', snap.downloads.imagePng, snap.downloads.total, '#34d399')}
        ${barRow('JPEG Image', snap.downloads.imageJpeg, snap.downloads.total, '#fbbf24')}
        ${barRow('Design JSON', snap.downloads.design, snap.downloads.total, '#818cf8')}
      </div>
      <div class="card">
        <h2>Gallery Activity</h2>
        <dl class="stat-list">
          <dt>Stored series</dt><dd>${snap.gallery.seriesCount.toLocaleString()}</dd>
          <dt>Stored designs</dt><dd>${snap.gallery.itemCount.toLocaleString()}</dd>
          <dt>Gallery opened</dt><dd>${snap.gallery.opens.toLocaleString()}</dd>
          <dt>Designs loaded into editor</dt><dd>${snap.gallery.loads.toLocaleString()}</dd>
          <dt>JSON downloaded from gallery</dt><dd>${snap.gallery.jsonDownloads.toLocaleString()}</dd>
          <dt>Total submissions</dt><dd>${snap.gallery.submissions.toLocaleString()}</dd>
        </dl>
      </div>
    </section>
  </div>
</body>
</html>`;
}

function formatPrometheus(snap) {
  const lines = [
    '# HELP fractal_visits_total Total page visits',
    '# TYPE fractal_visits_total counter',
    `fractal_visits_total ${snap.visits.total}`,
    `fractal_visits_mobile_total ${snap.visits.mobile}`,
    `fractal_visits_desktop_total ${snap.visits.desktop}`,
    `fractal_visits_unique_total ${snap.visits.uniqueVisitors}`,
    '# HELP fractal_generates_total Total fractal and flame generations',
    '# TYPE fractal_generates_total counter',
    `fractal_generates_total{kind="fractal"} ${snap.generates.fractal}`,
    `fractal_generates_total{kind="flame"} ${snap.generates.flame}`,
    '# HELP fractal_downloads_total Total image and design downloads',
    '# TYPE fractal_downloads_total counter',
    `fractal_downloads_total{kind="png"} ${snap.downloads.imagePng}`,
    `fractal_downloads_total{kind="jpeg"} ${snap.downloads.imageJpeg}`,
    `fractal_downloads_total{kind="design"} ${snap.downloads.design}`,
    '# HELP fractal_gallery_events_total Total gallery interactions',
    '# TYPE fractal_gallery_events_total counter',
    `fractal_gallery_events_total{action="open"} ${snap.gallery.opens}`,
    `fractal_gallery_events_total{action="load"} ${snap.gallery.loads}`,
    `fractal_gallery_events_total{action="json"} ${snap.gallery.jsonDownloads}`,
    `fractal_gallery_events_total{action="submit"} ${snap.gallery.submissions}`,
    '# HELP fractal_gallery_series Current series count in the gallery',
    '# TYPE fractal_gallery_series gauge',
    `fractal_gallery_series ${snap.gallery.seriesCount}`,
    '# HELP fractal_gallery_items Current design count in the gallery',
    '# TYPE fractal_gallery_items gauge',
    `fractal_gallery_items ${snap.gallery.itemCount}`,
    '# HELP fractal_uptime_seconds Server uptime in seconds',
    '# TYPE fractal_uptime_seconds gauge',
    `fractal_uptime_seconds ${snap.server.uptimeSeconds}`,
    '',
  ];
  return lines.join('\n');
}

/**
 * Creates a metrics store + HTTP handler for GET /metrics and POST /api/metrics.
 * @param {{
 *   filePath?: string | null,
 *   securityHeaders?: Record<string, string>,
 *   rateLimit?: boolean,
 *   getGalleryStats?: () => { seriesCount: number, itemCount: number },
 * }} [opts]
 */
export async function createMetrics(opts = {}) {
  const {
    filePath = null,
    securityHeaders = {},
    rateLimit = true,
    getGalleryStats = () => ({ seriesCount: 0, itemCount: 0 }),
  } = opts;

  const startedAt = Date.now();
  const startedAtIso = new Date(startedAt).toISOString();
  // Ephemeral salt per boot so visitor hashes are never reversible to IPs.
  const salt = randomBytes(16).toString('hex');
  /** @type {Set<string>} */
  const seenVisitors = new Set();

  let state = defaultState();
  if (filePath) {
    try {
      const raw = JSON.parse(await readFile(filePath, 'utf8'));
      if (raw && typeof raw === 'object') {
        state = {
          ...defaultState(),
          ...raw,
          visits:    { ...defaultState().visits,    ...(raw.visits    ?? {}) },
          generates: { ...defaultState().generates, ...(raw.generates ?? {}) },
          downloads: { ...defaultState().downloads, ...(raw.downloads ?? {}) },
          gallery:   { ...defaultState().gallery,   ...(raw.gallery   ?? {}) },
        };
      }
    } catch {
      // Missing or unreadable file on first boot — start fresh.
    }
  }

  let writeTimer = null;
  let writeChain = Promise.resolve();
  const flushNow = () => {
    if (!filePath) return Promise.resolve();
    const payload = JSON.stringify(state, null, 2);
    const tmp = `${filePath}.tmp`;
    writeChain = writeChain.then(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(tmp, payload, 'utf8');
      await rename(tmp, filePath);
    }).catch(err => {
      console.error('[metrics] persist failed:', err);
    });
    return writeChain;
  };

  const schedulePersist = () => {
    if (!filePath || writeTimer) return;
    writeTimer = setTimeout(() => {
      writeTimer = null;
      void flushNow();
    }, 1000);
    if (typeof writeTimer.unref === 'function') writeTimer.unref();
  };

  const pruneDays = () => {
    const keys = Object.keys(state.visits.byDay).sort();
    while (keys.length > MAX_DAYS_KEPT) {
      const oldest = keys.shift();
      if (oldest) delete state.visits.byDay[oldest];
    }
  };

  const recordVisit = (req) => {
    const day = todayKey();
    state.visits.total += 1;
    state.visits.byDay[day] = (state.visits.byDay[day] ?? 0) + 1;
    pruneDays();

    const ua = String(req?.headers?.['user-agent'] ?? '');
    if (isMobileUA(ua)) state.visits.mobile += 1;
    else state.visits.desktop += 1;

    const ip = String(req?.headers?.['x-real-ip'] ?? req?.socket?.remoteAddress ?? '');
    const key = createHash('sha256').update(`${salt}:${day}:${ip}:${ua}`).digest('hex').slice(0, 16);
    if (!seenVisitors.has(key)) {
      seenVisitors.add(key);
      if (seenVisitors.size > 20_000) seenVisitors.clear();
      state.visits.uniqueCount += 1;
    }
    schedulePersist();
  };

  const recordEvent = (event) => {
    switch (event) {
      case 'generate_fractal': state.generates.fractal += 1; break;
      case 'generate_flame':   state.generates.flame += 1; break;
      case 'download_png':     state.downloads.png += 1; break;
      case 'download_jpeg':    state.downloads.jpeg += 1; break;
      case 'download_design':  state.downloads.design += 1; break;
      case 'gallery_open':     state.gallery.opens += 1; break;
      case 'gallery_load':     state.gallery.loads += 1; break;
      case 'gallery_json':     state.gallery.jsonDownloads += 1; break;
      case 'gallery_submit':   state.gallery.submissions += 1; break;
      default: return false;
    }
    schedulePersist();
    return true;
  };

  const getSnapshot = () => {
    const day = todayKey();
    const gal = getGalleryStats();
    return {
      since: state.since,
      server: {
        startedAt: startedAtIso,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      },
      visits: {
        total: state.visits.total,
        today: state.visits.byDay[day] ?? 0,
        uniqueVisitors: state.visits.uniqueCount,
        mobile: state.visits.mobile,
        desktop: state.visits.desktop,
        byDay: state.visits.byDay,
      },
      generates: {
        total: state.generates.fractal + state.generates.flame,
        fractal: state.generates.fractal,
        flame: state.generates.flame,
      },
      downloads: {
        total: state.downloads.png + state.downloads.jpeg + state.downloads.design,
        image: state.downloads.png + state.downloads.jpeg,
        imagePng: state.downloads.png,
        imageJpeg: state.downloads.jpeg,
        design: state.downloads.design,
      },
      gallery: {
        seriesCount: gal.seriesCount,
        itemCount: gal.itemCount,
        opens: state.gallery.opens,
        loads: state.gallery.loads,
        jsonDownloads: state.gallery.jsonDownloads,
        submissions: state.gallery.submissions,
      },
    };
  };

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

  const handleMetrics = async (req, res) => {
    const rawUrl = req.url ?? '';
    const [pathname, query = ''] = rawUrl.split('?');

    if (pathname === '/metrics') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...securityHeaders, Allow: 'GET, HEAD' }).end();
        return true;
      }
      const snap = getSnapshot();
      const accept = String(req.headers?.['accept'] ?? '');
      const fmtMatch = /(?:^|&)format=([a-z]+)(?:&|$)/.exec(query);
      const explicit = fmtMatch?.[1] ?? '';

      let contentType;
      let text;
      if (explicit === 'prometheus' || (!explicit && accept.includes('text/plain') && !accept.includes('text/html') && !accept.includes('application/json'))) {
        contentType = 'text/plain; version=0.0.4; charset=utf-8';
        text = formatPrometheus(snap);
      } else if (explicit === 'html' || (!explicit && accept.includes('text/html'))) {
        contentType = 'text/html; charset=utf-8';
        text = formatDashboardHtml(snap);
      } else {
        contentType = 'application/json; charset=utf-8';
        text = JSON.stringify(snap, null, 2);
      }
      const body = Buffer.from(text, 'utf8');
      res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': contentType,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    }

    if (pathname === '/api/metrics') {
      if (req.method !== 'POST') {
        res.writeHead(405, { ...securityHeaders, Allow: 'POST' }).end();
        return true;
      }
      const ip = String(req.headers?.['x-real-ip'] ?? req.socket?.remoteAddress ?? 'local');
      if (!allowPost(ip)) {
        res.writeHead(429, securityHeaders).end();
        return true;
      }
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (err) {
        res.writeHead(err?.status === 413 ? 413 : 400, securityHeaders).end();
        return true;
      }
      const ev = typeof body?.event === 'string' ? body.event : '';
      if (!VALID_EVENTS.has(ev)) {
        res.writeHead(400, securityHeaders).end();
        return true;
      }
      recordEvent(ev);
      res.writeHead(204, securityHeaders).end();
      return true;
    }

    return false;
  };

  return { handleMetrics, recordVisit, recordEvent, getSnapshot, flushNow };
}
