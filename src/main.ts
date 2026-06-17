// Phase 0 placeholder entry point. Replaced in Phase 1 by the real App + WebGL2
// renderer bootstrap. Exists so `npm run dev`/`npm run build` work end-to-end
// against the scaffold before any app code lands.

const canvas = document.querySelector<HTMLCanvasElement>('#fractal-canvas');
if (!canvas) {
  throw new Error('fractal-canvas element not found');
}
// eslint-disable-next-line no-console
console.log('boot: fractal-background-generator scaffold ready');
