// Gallery modal — browses community designs saved on Download Image / Save Design,
// grouped into series by Generate run, with client-side WebGL thumbnail rendering.
// Uses Renderer.renderToBuffer through the port (never touches gl directly, AD-9/AD-10).

import type { Store } from '../app/store.js';
import type { FractalPreset } from '../app/preset.js';
import type { GalleryStore, GallerySeries, Clock } from '../app/ports.js';
import type { Renderer, RendererCapabilities } from '../renderer/Renderer.js';
import type { SeriesTracker } from '../app/gallery.js';
import { serialize } from '../schema/migrations.js';
import { buildFilename } from '../utils/download.js';
import { triggerDownload } from '../app/adapters/fileDownload.js';
import { describeFamily } from './familyCaption.js';
import { trackMetric } from '../app/metrics.js';

const THUMB_W = 320;
const THUMB_H = 180;
const FLAME_THUMB_BUDGET = 600_000;

const STYLE_ID = 'fg-gallery-style';
const CSS = `
#gallery-button {
  position: fixed; top: 8px; left: 78px; z-index: 90;
  padding: 4px 11px; border-radius: 4px; cursor: pointer;
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  background: rgba(0,0,0,0.55); border: 1px solid rgba(255,255,255,0.22);
  color: rgba(255,255,255,0.85);
}
#gallery-button:hover { background: rgba(0,0,0,0.8); color: #fff; }
#gallery-button:focus-visible, #gallery-dialog button:focus-visible {
  outline: 2px solid #7fd4ff; outline-offset: 2px;
}
#gallery-dialog {
  width: min(980px, calc(100vw - 32px)); max-height: min(88vh, 840px);
  padding: 0; box-sizing: border-box; overflow: hidden;
  border: 1px solid rgba(255,255,255,0.22); border-radius: 10px;
  background: #0e1016; color: #e9edf3;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 18px 60px rgba(0,0,0,0.75);
}
#gallery-dialog[open] { display: flex; flex-direction: column; }
#gallery-dialog::backdrop { background: rgba(0,0,0,0.65); backdrop-filter: blur(2px); }
.fg-gal-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 14px 12px 20px; border-bottom: 1px solid rgba(255,255,255,0.12);
}
.fg-gal-head h2 { font-size: 18px; margin: 0; }
.fg-gal-head-actions { display: flex; align-items: center; gap: 8px; }
.fg-gal-btn {
  padding: 5px 11px; border-radius: 5px; cursor: pointer; font: 13px/1.3 inherit;
  color: #fff; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2);
}
.fg-gal-btn:hover { background: rgba(255,255,255,0.18); }
.fg-gal-btn-primary {
  background: rgba(127,212,255,0.16); border-color: rgba(127,212,255,0.7); font-weight: 600;
}
.fg-gal-btn-primary:hover { background: rgba(127,212,255,0.3); }
.fg-gal-close {
  width: 32px; height: 32px; padding: 0; font-size: 20px; line-height: 1;
}
.fg-gal-body {
  flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 16px 20px 20px;
}
.fg-gal-sub {
  margin: 0 0 14px; font-size: 13px; color: rgba(255,255,255,0.72);
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
.fg-gal-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px;
}
.fg-gal-card {
  background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12);
  border-radius: 8px; overflow: hidden; display: flex; flex-direction: column;
}
.fg-gal-thumb-wrap {
  position: relative; aspect-ratio: 16 / 9; background: #07080d; overflow: hidden;
  cursor: pointer;
}
.fg-gal-thumb-wrap canvas {
  display: block; width: 100%; height: 100%; object-fit: cover;
}
.fg-gal-badge {
  position: absolute; top: 8px; right: 8px;
  padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
  background: rgba(10,12,20,0.82); border: 1px solid rgba(127,212,255,0.65); color: #bfe8ff;
}
.fg-gal-meta { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.fg-gal-title { font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fg-gal-info { font-size: 12px; color: rgba(255,255,255,0.65); display: flex; justify-content: space-between; gap: 8px; }
.fg-gal-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
.fg-gal-empty {
  padding: 40px 16px; text-align: center; color: rgba(255,255,255,0.65); font-size: 14px;
}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export type GalleryUiDeps = {
  gallery: GalleryStore;
  renderer: Renderer;
  caps: RendererCapabilities;
  clock: Clock;
  seriesTracker: SeriesTracker;
};

export function initGallery(store: Store, deps: GalleryUiDeps): () => void {
  ensureStyle();
  const { gallery, renderer, caps, clock, seriesTracker } = deps;
  const flameAvailable = caps.colorTargetPrecision !== 'rgba8';

  const button = document.createElement('button');
  button.id = 'gallery-button';
  button.type = 'button';
  button.textContent = 'Gallery';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'gallery-dialog');

  const dialog = document.createElement('dialog');
  dialog.id = 'gallery-dialog';
  dialog.setAttribute('aria-labelledby', 'gallery-title');

  const head = document.createElement('header');
  head.className = 'fg-gal-head';
  const titleEl = document.createElement('h2');
  titleEl.id = 'gallery-title';
  titleEl.textContent = 'Gallery';

  const headActions = document.createElement('div');
  headActions.className = 'fg-gal-head-actions';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'fg-gal-btn';
  refreshBtn.textContent = 'Refresh';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'fg-gal-btn fg-gal-close';
  closeBtn.setAttribute('aria-label', 'Close gallery');
  closeBtn.textContent = '×';

  headActions.append(refreshBtn, closeBtn);
  head.append(titleEl, headActions);

  const body = document.createElement('div');
  body.className = 'fg-gal-body';

  dialog.append(head, body);
  document.body.append(button, dialog);

  // In-memory thumbnail cache keyed by item.id (hashPreset) so reopening is instant.
  const thumbCache = new Map<string, ImageData>();
  let renderToken = 0;
  let cachedSeries: GallerySeries[] = [];
  let activeSeriesId: string | null = null;

  const yieldFrame = (): Promise<void> => new Promise(resolve => {
    const stop = clock.onFrame(() => { stop(); resolve(); });
  });

  const applyPreset = (preset: FractalPreset, seriesId: string): void => {
    trackMetric('gallery_load');
    seriesTracker.resume(seriesId);
    const { runtime, preset: current } = store.get();
    store.set({
      preset: { ...preset, export: current.export },
      runtime: { ...runtime, previewMaxIterations: preset.fractal.iterations },
    });
    if (dialog.open) dialog.close();
  };

  const downloadPresetJson = (preset: FractalPreset): void => {
    trackMetric('gallery_json');
    const blob = new Blob([serialize(preset)], { type: 'application/json' });
    const date = new Date().toISOString().slice(0, 10);
    triggerDownload(blob, buildFilename(preset, 'json', date));
  };

  const renderThumbnails = async (
    jobs: Array<{ id: string; preset: FractalPreset; canvas: HTMLCanvasElement }>,
    token: number,
  ): Promise<void> => {
    for (const job of jobs) {
      if (token !== renderToken || !dialog.open) return;
      const ctx = job.canvas.getContext('2d');
      if (!ctx) continue;

      const cached = thumbCache.get(job.id);
      if (cached) {
        ctx.putImageData(cached, 0, 0);
        continue;
      }

      if (job.preset.renderer === 'flame' && !flameAvailable) {
        ctx.fillStyle = '#141722';
        ctx.fillRect(0, 0, THUMB_W, THUMB_H);
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '12px system-ui, sans-serif';
        ctx.fillText('Flame preview requires float RT', 14, THUMB_H / 2);
        continue;
      }

      await yieldFrame();
      if (token !== renderToken || !dialog.open) return;

      try {
        const thumbPreset: FractalPreset = job.preset.renderer === 'flame' && job.preset.flame
          ? {
              ...job.preset,
              flame: {
                ...job.preset.flame,
                sampleBudget: Math.min(job.preset.flame.sampleBudget, FLAME_THUMB_BUDGET),
                deRadius: Math.min(job.preset.flame.deRadius ?? 9, 4),
              },
            }
          : job.preset;

        const buf = await renderer.renderToBuffer(thumbPreset, {
          width: THUMB_W,
          height: THUMB_H,
          ssaa: 1,
          format: 'png',
          timeSample: job.preset.export.timeSample,
        });
        if (token !== renderToken || !dialog.open) return;
        const img = new ImageData(buf.width, buf.height);
        img.data.set(buf.data);
        thumbCache.set(job.id, img);
        ctx.putImageData(img, 0, 0);
      } catch {
        ctx.fillStyle = '#1b1418';
        ctx.fillRect(0, 0, THUMB_W, THUMB_H);
      }
    }
  };

  const makeCard = (opts: {
    id: string;
    seriesId: string;
    preset: FractalPreset;
    title: string;
    subtitle: string;
    date: string;
    badge?: string;
    onOpenSeries?: () => void;
    jobs: Array<{ id: string; preset: FractalPreset; canvas: HTMLCanvasElement }>;
  }): HTMLElement => {
    const card = document.createElement('article');
    card.className = 'fg-gal-card';

    const wrap = document.createElement('div');
    wrap.className = 'fg-gal-thumb-wrap';
    wrap.title = opts.onOpenSeries ? 'View series' : 'Load design';
    wrap.addEventListener('click', () => {
      if (opts.onOpenSeries) opts.onOpenSeries();
      else applyPreset(opts.preset, opts.seriesId);
    });

    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    wrap.appendChild(canvas);

    if (opts.badge) {
      const badge = document.createElement('span');
      badge.className = 'fg-gal-badge';
      badge.textContent = opts.badge;
      wrap.appendChild(badge);
    }

    const meta = document.createElement('div');
    meta.className = 'fg-gal-meta';

    const title = document.createElement('div');
    title.className = 'fg-gal-title';
    title.textContent = opts.title;

    const info = document.createElement('div');
    info.className = 'fg-gal-info';
    const subSpan = document.createElement('span');
    subSpan.textContent = opts.subtitle;
    const dateSpan = document.createElement('span');
    dateSpan.textContent = opts.date;
    info.append(subSpan, dateSpan);

    const actions = document.createElement('div');
    actions.className = 'fg-gal-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'fg-gal-btn fg-gal-btn-primary';
    loadBtn.textContent = 'Load';
    loadBtn.addEventListener('click', () => applyPreset(opts.preset, opts.seriesId));

    const jsonBtn = document.createElement('button');
    jsonBtn.type = 'button';
    jsonBtn.className = 'fg-gal-btn';
    jsonBtn.textContent = 'JSON';
    jsonBtn.title = 'Download this design as a .json file';
    jsonBtn.addEventListener('click', () => downloadPresetJson(opts.preset));

    actions.append(loadBtn, jsonBtn);

    if (opts.onOpenSeries) {
      const seriesBtn = document.createElement('button');
      seriesBtn.type = 'button';
      seriesBtn.className = 'fg-gal-btn';
      seriesBtn.textContent = 'View series';
      seriesBtn.addEventListener('click', opts.onOpenSeries);
      actions.appendChild(seriesBtn);
    }

    meta.append(title, info, actions);
    card.append(wrap, meta);
    opts.jobs.push({ id: opts.id, preset: opts.preset, canvas });
    return card;
  };

  const renderView = (): void => {
    const token = ++renderToken;
    body.replaceChildren();
    const jobs: Array<{ id: string; preset: FractalPreset; canvas: HTMLCanvasElement }> = [];

    if (activeSeriesId) {
      const series = cachedSeries.find(s => s.seriesId === activeSeriesId);
      if (!series) {
        activeSeriesId = null;
        renderView();
        return;
      }
      const latest = series.items[series.items.length - 1];
      const sub = document.createElement('div');
      sub.className = 'fg-gal-sub';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'fg-gal-btn';
      backBtn.textContent = '← All designs';
      backBtn.addEventListener('click', () => {
        activeSeriesId = null;
        renderView();
      });
      const label = document.createElement('span');
      label.textContent = `${latest.preset.name} · ${series.items.length} downloads in this series`;
      sub.append(backBtn, label);
      body.appendChild(sub);

      const grid = document.createElement('div');
      grid.className = 'fg-gal-grid';
      series.items.forEach((item, idx) => {
        grid.appendChild(makeCard({
          id: item.id,
          seriesId: series.seriesId,
          preset: item.preset,
          title: `Step ${idx + 1} — ${item.preset.name}`,
          subtitle: describeFamily(item.preset)?.text ?? (item.preset.renderer === 'flame' ? 'Flame' : 'Fractal'),
          date: formatDate(item.createdAt),
          jobs,
        }));
      });
      body.appendChild(grid);
      void renderThumbnails(jobs, token);
      return;
    }

    const sub = document.createElement('p');
    sub.className = 'fg-gal-sub';
    sub.textContent =
      'Designs saved when people download an image or design file. ' +
      'Multiple downloads from the same Generate run are grouped into a series.';
    body.appendChild(sub);

    if (cachedSeries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'fg-gal-empty';
      empty.textContent = 'No designs in the gallery yet. Click Download Image or Save Design to share the first one.';
      body.appendChild(empty);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'fg-gal-grid';
    for (const series of cachedSeries) {
      const latest = series.items[series.items.length - 1];
      const isSeries = series.items.length > 1;
      grid.appendChild(makeCard({
        id: latest.id,
        seriesId: series.seriesId,
        preset: latest.preset,
        title: latest.preset.name,
        subtitle: describeFamily(latest.preset)?.text ?? (latest.preset.renderer === 'flame' ? 'Flame' : 'Fractal'),
        date: formatDate(series.updatedAt),
        badge: isSeries ? `Series · ${series.items.length}` : undefined,
        onOpenSeries: isSeries ? () => { activeSeriesId = series.seriesId; renderView(); } : undefined,
        jobs,
      }));
    }
    body.appendChild(grid);
    void renderThumbnails(jobs, token);
  };

  const loadAndRender = async (): Promise<void> => {
    renderToken++;
    body.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'fg-gal-empty';
    loading.textContent = 'Loading gallery…';
    body.appendChild(loading);
    try {
      cachedSeries = await gallery.list();
      renderView();
    } catch {
      body.replaceChildren();
      const err = document.createElement('div');
      err.className = 'fg-gal-empty';
      err.textContent = 'Could not load the gallery right now.';
      body.appendChild(err);
    }
  };

  const onOpen = (): void => {
    trackMetric('gallery_open');
    activeSeriesId = null;
    if (!dialog.open) dialog.showModal();
    void loadAndRender();
  };

  const onCloseBtn = (): void => {
    if (dialog.open) dialog.close();
  };

  const onDialogClose = (): void => {
    renderToken++;
    button.focus();
  };

  const onBackdropClick = (e: MouseEvent): void => {
    if (e.target === dialog && dialog.open) dialog.close();
  };

  const onRefresh = (): void => { void loadAndRender(); };

  button.addEventListener('click', onOpen);
  closeBtn.addEventListener('click', onCloseBtn);
  refreshBtn.addEventListener('click', onRefresh);
  dialog.addEventListener('close', onDialogClose);
  dialog.addEventListener('click', onBackdropClick);

  return () => {
    renderToken++;
    button.removeEventListener('click', onOpen);
    closeBtn.removeEventListener('click', onCloseBtn);
    refreshBtn.removeEventListener('click', onRefresh);
    dialog.removeEventListener('close', onDialogClose);
    dialog.removeEventListener('click', onBackdropClick);
    button.remove();
    dialog.remove();
  };
}
