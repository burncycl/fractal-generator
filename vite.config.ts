import { defineConfig, type Plugin } from 'vite';
import glsl from 'vite-plugin-glsl';
import { createGalleryHandler } from './server/galleryApi.mjs';
import { createMetrics } from './server/metricsApi.mjs';

// Dev/test middleware exposing /api/gallery, /api/metrics and /metrics in-memory so
// `npm run dev`, `npm run preview`, and Playwright E2E tests exercise the real HTTP flow.
function galleryDevPlugin(): Plugin {
  const attach = async (middlewares: { use: (fn: (req: any, res: any, next: (err?: unknown) => void) => void) => void }) => {
    let metrics: Awaited<ReturnType<typeof createMetrics>> | null = null;
    const handleGallery = await createGalleryHandler({
      filePath: null,
      rateLimit: false,
      onSubmit: () => metrics?.recordEvent('gallery_submit'),
    });
    metrics = await createMetrics({
      filePath: null,
      rateLimit: false,
      getGalleryStats: () => handleGallery.getStats(),
    });
    middlewares.use((req, res, next) => {
      const pathname = String(req.url ?? '').split('?')[0];
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        metrics?.recordVisit(req);
      }
      void metrics!.handleMetrics(req, res).then(async handled => {
        if (handled) return;
        const galHandled = await handleGallery(req, res);
        if (!galHandled) next();
      }).catch(next);
    });
  };
  return {
    name: 'fractal-gallery-dev-api',
    async configureServer(server) { await attach(server.middlewares); },
    async configurePreviewServer(server) { await attach(server.middlewares); },
  };
}

// GLSL plugin resolves `#include` of shaders/core/*.glsl and lets
// `import frag from './x.frag'` yield the shader source as a string (AD-3).
export default defineConfig({
  plugins: [glsl(), galleryDevPlugin()],
  server: {
    host: true,      // dev server: bind 0.0.0.0 — reachable from other machines on the LAN
    port: 5173,      // keep the documented port (Vite would otherwise auto-increment if taken)
  },
  preview: {
    host: true,      // production-preview server: also bind 0.0.0.0
    port: 4173,      // Vite's default preview port
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
