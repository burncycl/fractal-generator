import type { RenderProgress } from '../renderer/Renderer.js';

// Render progress indicator: a small pill near the bottom-left corner that shows
// how far the interactive image is from finished, and disappears once it is.
// Escape-time fractals finish within one frame, so it only ever shows for flames.

export type ProgressView = {
  visible: boolean;
  label: string;
  /** Whole percent of the current phase, 0–99 while visible. */
  percent: number;
};

/** Pure: what the indicator should show for a given progress. */
export function describeProgress(p: RenderProgress): ProgressView {
  if (p.phase === 'done') return { visible: false, label: '', percent: 100 };
  const f = Number.isFinite(p.fraction) ? Math.min(1, Math.max(0, p.fraction)) : 0;
  // Floor and cap at 99: never claim 100% while the phase still has work left.
  const percent = Math.min(99, Math.floor(f * 100));
  const verb = p.phase === 'converging' ? 'Rendering' : 'Refining';
  return { visible: true, label: `${verb} ${percent}%`, percent };
}

const FILL_COLOR: Record<Exclude<RenderProgress['phase'], 'done'>, string> = {
  converging: '#7fd4ff',
  refining:   '#8a8f9c',
};

export type ProgressIndicator = {
  /** Cheap to call every frame: touches the DOM only when the shown value changes. */
  update(p: RenderProgress): void;
  dispose(): void;
};

export function initProgressIndicator(parent: HTMLElement = document.body): ProgressIndicator {
  const root = document.createElement('div');
  root.id = 'render-progress';
  root.setAttribute('role', 'progressbar');
  root.setAttribute('aria-label', 'Render progress');
  root.setAttribute('aria-valuemin', '0');
  root.setAttribute('aria-valuemax', '100');
  root.dataset['phase'] = 'done';
  Object.assign(root.style, {
    // Sits just above the family caption (src/ui/familyCaption.ts), which owns the corner.
    position: 'fixed', left: '8px', bottom: '36px', zIndex: '100',
    minWidth: '132px', padding: '6px 9px 7px', borderRadius: '4px',
    background: 'rgba(0,0,0,0.6)', color: '#d8d9dd',
    font: '11px/1.2 system-ui, sans-serif', fontVariantNumeric: 'tabular-nums',
    pointerEvents: 'none', opacity: '0', transition: 'opacity 0.4s',
  } satisfies Partial<CSSStyleDeclaration>);

  const label = document.createElement('div');

  const track = document.createElement('div');
  Object.assign(track.style, {
    height: '3px', marginTop: '5px', borderRadius: '2px', overflow: 'hidden',
    background: 'rgba(255,255,255,0.15)',
  } satisfies Partial<CSSStyleDeclaration>);

  const fill = document.createElement('div');
  Object.assign(fill.style, { height: '100%', width: '0%' } satisfies Partial<CSSStyleDeclaration>);

  track.appendChild(fill);
  root.append(label, track);
  parent.appendChild(root);

  let shown = 'hidden';

  return {
    update(p) {
      const view = describeProgress(p);
      const key  = view.visible ? `${p.phase}:${view.percent}` : 'hidden';
      if (key === shown) return;
      shown = key;

      root.dataset['phase'] = p.phase;
      root.style.opacity = view.visible ? '1' : '0';
      if (p.phase === 'done') {
        // Leave the last label in place so it fades out instead of blanking.
        root.setAttribute('aria-valuenow', '100');
        root.setAttribute('aria-valuetext', 'Render complete');
        return;
      }
      label.textContent = view.label;
      fill.style.width = `${view.percent}%`;
      fill.style.background = FILL_COLOR[p.phase];
      root.setAttribute('aria-valuenow', String(view.percent));
      root.setAttribute('aria-valuetext', view.label);
    },
    dispose() {
      root.remove();
    },
  };
}
