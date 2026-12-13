import { RENDERER_CONTEXT_ATTRS } from './renderer/Renderer.js';
import { WebGL2Renderer } from './renderer/backends/WebGL2Renderer.js';
import { App } from './app/App.js';
import { LocalStoragePresetStore } from './app/adapters/localStoragePresetStore.js';
import { LocalStorageGeneratorSettingsStore } from './app/adapters/localStorageGeneratorSettingsStore.js';
import { HttpGalleryStore } from './app/adapters/httpGalleryStore.js';
import { ExportService } from './renderer/ExportService.js';
import { RafClock } from './app/adapters/rafClock.js';
import { initAbout } from './ui/about.js';

// ---------------------------------------------------------------------------
// Composition root — the ONLY getContext('webgl2') call in the entire codebase.
// See AD-10 and § Inlined contracts → "Bootstrap & single-context ownership".
// ---------------------------------------------------------------------------

// The About modal explains the app and its requirements, so it is wired before
// (and regardless of) WebGL start-up.
initAbout();

const appRoot = document.querySelector<HTMLElement>('#app')!;
const canvas  = document.querySelector<HTMLCanvasElement>('#fractal-canvas')!;

let gl: WebGL2RenderingContext | null = null;
try {
  gl = canvas.getContext('webgl2', RENDERER_CONTEXT_ATTRS);
} catch {
  gl = null;
}

if (!gl) {
  // B5 failure path: render #webgl-error into #app, remove canvas, skip App (G6).
  canvas.remove();
  const err = document.createElement('div');
  err.id = 'webgl-error';
  err.textContent =
    'This browser or GPU does not support WebGL2, which this app requires. ' +
    'Try a recent Chrome, Edge, Firefox, or Safari with hardware acceleration enabled.';
  Object.assign(err.style, {
    position: 'fixed', inset: '0', display: 'flex',
    alignItems: 'center', justifyContent: 'center',
    padding: '32px', textAlign: 'center',
    color: '#fff', fontSize: '18px', background: '#0a0a0f',
  } satisfies Partial<CSSStyleDeclaration>);
  appRoot.appendChild(err);
} else {
  const renderer    = new WebGL2Renderer(canvas, gl);
  const presetStore = new LocalStoragePresetStore();
  const exporter    = new ExportService(renderer);
  const clock       = new RafClock();

  const generatorSettings = new LocalStorageGeneratorSettingsStore();
  const gallery           = new HttpGalleryStore();

  const app = new App(canvas, { renderer, presetStore, generatorSettings, exporter, clock, gallery });
  await app.init();
}
