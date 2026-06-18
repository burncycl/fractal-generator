import type { FractalPreset } from '../app/preset.js';
import type { RuntimeState } from '../app/runtime.js';

export type { FractalPreset, RuntimeState };

export type RendererCapabilities = {
  maxTextureSize: number;
  maxRenderbufferSize: number;
  colorTargetPrecision: 'rgba32f' | 'rgba16f' | 'rgba8';
  supportsFloatLinearFiltering: boolean;
  supportsWebPEncode: boolean;
  supportsHighResExport: boolean;
};

export type ExportOptions = {
  width: number;
  height: number;
  ssaa: number;
  format: 'png' | 'webp';
  timeSample: number;
};

export type ImageBuffer = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

export interface Renderer {
  readonly backend: 'webgl2' | 'webgpu';
  /** Allocate GPU resources, compile programs, size targets. Does NOT acquire the
   *  WebGL2 context — the context is injected at construction (AD-10). */
  init(): Promise<void>;
  resize(width: number, height: number): void;
  renderFrame(preset: FractalPreset, runtime: RuntimeState): void;
  renderToBuffer(preset: FractalPreset, options: ExportOptions): Promise<ImageBuffer>;
  getCapabilities(): RendererCapabilities;
  dispose(): void;
}

// The ONLY set of WebGL2 context attributes used by the composition root.
// The context is obtained exactly once, in src/main.ts (AD-10).
export const RENDERER_CONTEXT_ATTRS: WebGLContextAttributes = {
  alpha: false,
  antialias: false,           // AA is SSAA-only (AD-5); MSAA is useless on one quad
  depth: false,
  stencil: false,
  premultipliedAlpha: false,
  preserveDrawingBuffer: false, // export is offscreen readback (G7), not a canvas grab
  powerPreference: 'high-performance',
};
