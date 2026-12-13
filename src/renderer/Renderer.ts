import type { FractalPreset } from '../app/preset.js';
import type { RuntimeState } from '../app/runtime.js';

export type { FractalPreset, RuntimeState };

export type RendererCapabilities = {
  maxTextureSize: number;
  maxRenderbufferSize: number;
  colorTargetPrecision: 'rgba32f' | 'rgba16f' | 'rgba8';
  supportsFloatLinearFiltering: boolean;
  supportsHighResExport: boolean;
};

export type ExportOptions = {
  width: number;
  height: number;
  ssaa: number;
  format: 'png' | 'jpeg';
  timeSample: number;
};

export type ImageBuffer = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

/**
 * How far the interactive image is from finished. Deliberately coarse: a phase
 * and a 0..1 fraction, never sample counts or targets (those stay
 * renderer-private — see the Layer ownership contract in the flame spec).
 *
 * - `converging`: the image is still visibly forming (flame accumulation is
 *   below its base sample target).
 * - `refining`: the base target is reached; idle frames are sharpening it.
 * - `done`: nothing left to do. Escape-time fractals are always `done` — they
 *   complete within the frame that draws them.
 */
export type RenderProgress = {
  phase: 'converging' | 'refining' | 'done';
  /** Completion of the current phase, clamped to [0, 1]; 1 when `done`. */
  fraction: number;
};

export interface Renderer {
  readonly backend: 'webgl2' | 'webgpu';
  /** Allocate GPU resources, compile programs, size targets. Does NOT acquire the
   *  WebGL2 context — the context is injected at construction (AD-10). */
  init(): Promise<void>;
  resize(width: number, height: number): void;
  renderFrame(preset: FractalPreset, runtime: RuntimeState): void;
  /** Read-only progress of the most recent `renderFrame`. A pure query: it never
   *  advances, resets or otherwise changes the render. */
  getRenderProgress(): RenderProgress;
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
