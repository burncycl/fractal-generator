// Fire-and-forget client metrics helper (POST /api/metrics).
// Never throws or blocks user actions when offline or in unit tests.

export type MetricEvent =
  | 'generate_fractal'
  | 'generate_flame'
  | 'download_png'
  | 'download_jpeg'
  | 'download_design'
  | 'gallery_open'
  | 'gallery_load'
  | 'gallery_json';

export function trackMetric(event: MetricEvent): void {
  if (typeof fetch !== 'function') return;
  void fetch('/api/metrics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event }),
    keepalive: true,
  }).catch(() => { /* best-effort only */ });
}
