import { defineConfig } from 'vite';
import glsl from 'vite-plugin-glsl';

// GLSL plugin resolves `#include` of shaders/core/*.glsl and lets
// `import frag from './x.frag'` yield the shader source as a string (AD-3).
export default defineConfig({
  plugins: [glsl()],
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
