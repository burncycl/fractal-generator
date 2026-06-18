export type RuntimeState = {
  backend: 'webgl2' | 'webgpu';
  isDragging: boolean;
  previewScale: number;
  previewSsaa: number;
  previewMaxIterations: number;
  bloomEnabled: boolean;
  panelOpen: boolean;
  selectedTab: string;
  fps?: number;
  simTime?: number;  // animation clock (seconds); held when animation disabled; never serialized (G3)
};

export const DEFAULT_RUNTIME: RuntimeState = {
  backend: 'webgl2',
  isDragging: false,
  previewScale: 1.0,
  previewSsaa: 1,
  previewMaxIterations: 256,
  bloomEnabled: true,
  panelOpen: true,
  selectedTab: 'Fractal',
  fps: undefined,
};

// Pure state transitions for drag — decision #8.
// These are used by App.ts and are unit-testable in Node (no DOM/GL).

export function computeDragStart(runtime: RuntimeState, iterations: number): RuntimeState {
  return {
    ...runtime,
    isDragging: true,
    previewScale: 0.5,
    previewMaxIterations: Math.min(iterations, 150),
    bloomEnabled: false,
    // previewSsaa is intentionally NOT modified — effectiveSsaa handles it via isDragging check
  };
}

export function computeDragEnd(runtime: RuntimeState, iterations: number): RuntimeState {
  return {
    ...runtime,
    isDragging: false,
    previewScale: 1.0,
    previewMaxIterations: iterations,
    bloomEnabled: true,
  };
}

// The effective SSAA used by the renderer — never stored in RuntimeState.
// The Pipeline also computes this; this export is for pure unit tests.
export function effectiveSsaa(runtime: RuntimeState): number {
  return runtime.isDragging ? 1 : runtime.previewSsaa;
}
