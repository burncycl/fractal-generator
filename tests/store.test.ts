import { describe, it, expect, vi } from 'vitest';
import { Store } from '../src/app/store.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { DEFAULT_RUNTIME, computeDragStart, computeDragEnd, effectiveSsaa } from '../src/app/runtime.js';

// ---------------------------------------------------------------------------
// Store: pub/sub + shallow equality (decision #4, Phase 5)
// ---------------------------------------------------------------------------

describe('Store', () => {
  const makeStore = () =>
    new Store({
      preset:  structuredClone(DEFAULT_PRESET),
      runtime: { ...DEFAULT_RUNTIME },
    });

  it('get() returns the initial state', () => {
    const store = makeStore();
    expect(store.get().preset).toEqual(DEFAULT_PRESET);
    expect(store.get().runtime).toEqual(DEFAULT_RUNTIME);
  });

  it('subscribe fires when preset reference changes', () => {
    const store = makeStore();
    const listener = vi.fn();
    store.subscribe(listener);

    const newPreset = structuredClone(DEFAULT_PRESET);
    store.set({ preset: newPreset });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get().preset).toBe(newPreset);
  });

  it('subscribe does NOT fire on no-op set (same preset reference)', () => {
    const store = makeStore();
    const listener = vi.fn();
    store.subscribe(listener);

    store.set({ preset: store.get().preset });

    expect(listener).not.toHaveBeenCalled();
  });

  it('subscribe does NOT fire on empty set', () => {
    const store = makeStore();
    const listener = vi.fn();
    store.subscribe(listener);

    store.set({});

    expect(listener).not.toHaveBeenCalled();
  });

  it('subscribe does NOT fire when same runtime reference is passed', () => {
    const store = makeStore();
    const listener = vi.fn();
    store.subscribe(listener);

    store.set({ runtime: store.get().runtime });

    expect(listener).not.toHaveBeenCalled();
  });

  it('subscribe fires when runtime reference changes', () => {
    const store = makeStore();
    const listener = vi.fn();
    store.subscribe(listener);

    const newRuntime = { ...DEFAULT_RUNTIME, previewSsaa: 2 };
    store.set({ runtime: newRuntime });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get().runtime).toBe(newRuntime);
  });

  it('unsubscribe stops further notifications', () => {
    const store = makeStore();
    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    unsub();

    store.set({ preset: structuredClone(DEFAULT_PRESET) });

    expect(listener).not.toHaveBeenCalled();
  });

  it('listener receives new state and previous state', () => {
    const store = makeStore();
    let capturedPrev: typeof DEFAULT_PRESET | undefined;
    let capturedNext: typeof DEFAULT_PRESET | undefined;

    store.subscribe(({ preset }, prev) => {
      capturedNext = preset;
      capturedPrev = prev.preset;
    });

    const orig  = store.get().preset;
    const newer = structuredClone(DEFAULT_PRESET);
    store.set({ preset: newer });

    expect(capturedPrev).toBe(orig);
    expect(capturedNext).toBe(newer);
  });
});

// ---------------------------------------------------------------------------
// Drag state transitions — decision #8 (Phase 5)
// ---------------------------------------------------------------------------

describe('computeDragStart', () => {
  it('sets isDragging=true, previewScale=0.5, bloomEnabled=false', () => {
    const r = { ...DEFAULT_RUNTIME };
    const result = computeDragStart(r, 256);
    expect(result.isDragging).toBe(true);
    expect(result.previewScale).toBe(0.5);
    expect(result.bloomEnabled).toBe(false);
  });

  it('sets previewMaxIterations = min(iterations, 150)', () => {
    expect(computeDragStart({ ...DEFAULT_RUNTIME }, 300).previewMaxIterations).toBe(150);
    expect(computeDragStart({ ...DEFAULT_RUNTIME }, 80).previewMaxIterations).toBe(80);
    expect(computeDragStart({ ...DEFAULT_RUNTIME }, 150).previewMaxIterations).toBe(150);
  });

  it('does NOT modify previewSsaa', () => {
    const r = { ...DEFAULT_RUNTIME, previewSsaa: 2 };
    expect(computeDragStart(r, 256).previewSsaa).toBe(2);
  });

  it('produces a new runtime object (immutable)', () => {
    const r = { ...DEFAULT_RUNTIME };
    expect(computeDragStart(r, 256)).not.toBe(r);
  });
});

describe('computeDragEnd', () => {
  it('sets isDragging=false, previewScale=1.0, bloomEnabled=true', () => {
    const r = computeDragStart({ ...DEFAULT_RUNTIME }, 256);
    const result = computeDragEnd(r, 256);
    expect(result.isDragging).toBe(false);
    expect(result.previewScale).toBe(1.0);
    expect(result.bloomEnabled).toBe(true);
  });

  it('restores previewMaxIterations to the full iteration count', () => {
    const r = computeDragStart({ ...DEFAULT_RUNTIME }, 500);
    expect(computeDragEnd(r, 500).previewMaxIterations).toBe(500);
  });

  it('does NOT modify previewSsaa', () => {
    const r = { ...DEFAULT_RUNTIME, previewSsaa: 2, isDragging: true };
    expect(computeDragEnd(r, 256).previewSsaa).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// effectiveSsaa helper — decision #8 (B3)
// ---------------------------------------------------------------------------

describe('effectiveSsaa', () => {
  it('returns 1 while isDragging regardless of previewSsaa', () => {
    expect(effectiveSsaa({ ...DEFAULT_RUNTIME, isDragging: true,  previewSsaa: 2 })).toBe(1);
    expect(effectiveSsaa({ ...DEFAULT_RUNTIME, isDragging: true,  previewSsaa: 1 })).toBe(1);
  });

  it('returns previewSsaa when not dragging', () => {
    expect(effectiveSsaa({ ...DEFAULT_RUNTIME, isDragging: false, previewSsaa: 2 })).toBe(2);
    expect(effectiveSsaa({ ...DEFAULT_RUNTIME, isDragging: false, previewSsaa: 1 })).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Reset produces exact DEFAULT_PRESET deep-equal (B4, Phase 5)
// ---------------------------------------------------------------------------

describe('Reset', () => {
  it('structuredClone(DEFAULT_PRESET) deep-equals DEFAULT_PRESET', () => {
    const reset = structuredClone(DEFAULT_PRESET);
    expect(reset).toEqual(DEFAULT_PRESET);
  });

  it('structuredClone(DEFAULT_PRESET) is a different reference', () => {
    expect(structuredClone(DEFAULT_PRESET)).not.toBe(DEFAULT_PRESET);
  });

  it('after Reset, previewMaxIterations equals DEFAULT_PRESET.fractal.iterations', () => {
    expect(DEFAULT_RUNTIME.previewMaxIterations).toBe(DEFAULT_PRESET.fractal.iterations);
  });
});
