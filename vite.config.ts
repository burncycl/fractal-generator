import { defineConfig } from 'vite';
import glsl from 'vite-plugin-glsl';

// GLSL plugin resolves `#include` of shaders/core/*.glsl and lets
// `import frag from './x.frag'` yield the shader source as a string (AD-3).
export default defineConfig({
  plugins: [glsl()],
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
