# Architecture

This document describes how the fractal background generator is structured. For how to
run it, see `README.md`; for agent working conventions, see `CLAUDE.md`.

## Overview

The app is a single-page WebGL2 application split into three layers with a strict
dependency direction:

```
  main.ts  (composition root — the only getContext('webgl2') call)
     │  constructs concrete adapters, injects them
     ▼
  app/   (application layer — orchestration, state, UI wiring; no GL/DOM-API coupling)
     │  depends only on PORT interfaces (Renderer, PresetStore, Exporter, Clock)
     ▼
  renderer/  (WebGL2 backend — the only code that touches `gl`)
  shaders/   (GLSL, imported as strings via vite-plugin-glsl)
```

The application layer never imports `gl`, `localStorage`, the canvas context, or
`requestAnimationFrame` directly. It talks to **ports** (interfaces); concrete
**adapters** are wired in at the composition root. This is what allows the WebGL2
backend to be swapped (e.g. for a future WebGPU backend) without touching app code.

## Composition root — `src/main.ts`

The single bootstrap point and the **only** place that calls `getContext('webgl2')`
(decision **AD-10**). It:

1. Acquires the WebGL2 context with the canonical `RENDERER_CONTEXT_ATTRS`
   (alpha/depth/stencil off; antialias off because AA is SSAA-only, **AD-5**).
2. On failure, renders a `#webgl-error` message and skips `App` entirely (failure path
   **B5**, graceful-degradation **G6**).
3. On success, constructs the concrete adapters and injects them into `App`:
   - `WebGL2Renderer(canvas, gl)` — the renderer (context injected, never acquired here).
   - `LocalStoragePresetStore` — preset persistence.
   - `ExportService(renderer)` — image export.
   - `RafClock` — `requestAnimationFrame`-backed frame clock.

## Application layer — `src/app/`

| File | Role |
| --- | --- |
| `App.ts` | Orchestrates the four ports. Owns the frame loop, resize observer, drag-to-pan handlers, FPS counter, and the animation clock (`simTime`). Never touches `gl`/`localStorage`/`raf` directly. |
| `ports.ts` | Port interfaces: `PresetStore`, `Exporter`, `Clock`, plus `ExportSizeError`. |
| `store.ts` | `Store` — typed pub/sub over `{ preset, runtime }` with shallow-reference equality (decision **#4**). No notification unless a supplied slice changed by reference. |
| `runtime.ts` | `RuntimeState` (never serialized) + pure drag state transitions (`computeDragStart`/`computeDragEnd`/`effectiveSsaa`), unit-testable in Node. |
| `preset.ts` | `FractalPreset` types + `DEFAULT_PRESET`. The serializable image state. |
| `adapters/` | Concrete port implementations: `localStoragePresetStore`, `fileDownload`, `rafClock`, and `noop*` test/fallback stubs. |

### State model: Preset vs Runtime

Two disjoint state objects live in the `Store`:

- **`FractalPreset`** — everything reproducible about an image: fractal params, view,
  color, effects, animation settings, export dimensions, random seed. **Serializable**;
  this is what gets saved, loaded, imported, and exported (schema version 2).
- **`RuntimeState`** — session/UI state: `isDragging`, preview scale/SSAA/iterations,
  bloom-enabled, panel open, selected tab, `fps`, `simTime`. **Never serialized**
  (decisions **G3/G4**). The animation clock `simTime` is *held* (not reset) when
  animation is disabled, giving a clean freeze.

Keeping these separate is a hard rule — runtime fields must never leak into a preset.

### Frame loop & interaction

`App._onFrame(dt)` runs each `Clock` tick: updates the FPS sample, advances `simTime`
by `clampedDt * speed` only when `animation.enabled` (dt clamped to ≤ 1/30 so a stalled
tab can't jump), and calls `renderer.renderFrame(preset, { ...runtime, simTime })`.

Drag-to-pan (decision **#8**): on `mousedown` the view enters a degraded preview
(`previewScale 0.5`, capped iterations, bloom off, SSAA forced to 1) for responsiveness;
on `mouseup` full quality is restored. Pixel deltas map to complex-plane deltas using the
same coordinate convention as `fractal.frag`.

## Renderer layer — `src/renderer/`

All WebGL2 code lives here, behind the `Renderer` interface (`Renderer.ts`). The app
depends only on that interface.

| File | Role |
| --- | --- |
| `Renderer.ts` | The `Renderer` interface, capability/export/buffer types, and `RENDERER_CONTEXT_ATTRS`. |
| `backends/WebGL2Renderer.ts` | The MVP backend. Context injected at construction (AD-10). Owns the `Pipeline`, canvas sizing, and `renderToBuffer` (offscreen export readback). |
| `Pipeline.ts` | The multi-pass orchestrator. Owns render-target lifetimes; reallocates them when the effective render size changes. |
| `passes/` | One class per pass: `FractalPass`, `BloomPrefilterPass`, `BloomBlurPass`, `GradePass`, `PresentPass`. |
| `RenderTarget.ts` | FBO + texture wrapper; precision/filter selection helpers. |
| `capabilities.ts` | Probes `maxTextureSize`, float render-target precision tier, float-linear filtering, WebP encode. |
| `ExportService.ts` | `Exporter` adapter: validates size limits, calls `renderToBuffer`, encodes the buffer to a PNG/WebP `Blob`. |
| `uniforms.ts`, `glUtils.ts` | Uniform packing and low-level GL helpers (program compile, quad, etc.). |

### Render pipeline (fixed pass order)

```
  FractalPass ──▶ BloomPrefilterPass ──▶ BloomBlurPass ──▶ GradePass ──▶ PresentPass
   (RT_scene)        (RT_bright)        (ping-pong A/B)    (RT_graded)    (canvas/output)
```

- **FractalPass** renders the fractal into `RT_scene` (Mandelbrot/Julia/Burning Ship core
  via `#include`d GLSL; smooth-iteration or distance-estimate coloring; IQ cosine
  palettes; domain warp).
- **Bloom** (prefilter → separable Gaussian blur, ping-pong between A and B) is
  **skipped entirely while dragging**; `GradePass` then receives a null bloom input.
- **GradePass** composites scene + bloom and applies contrast/brightness/gamma, vignette,
  tonemap (ACES/Reinhard/none), and deterministic seeded grain.
- **PresentPass** downsamples the supersampled buffer (SSAA), encodes sRGB, and writes to
  the canvas (interactive) or an `rgba8` output target (export).

The same `Pipeline` serves two entry points: `render()` for interactive frames (honors
preview/drag degradation) and `renderOffscreen()` for export (ignores all preview state —
full iterations, bloom on, `simTime` frozen at `export.timeSample`).

### Capability tiering & graceful degradation

`detectCapabilities` selects the float render-target precision tier
`rgba32f → rgba16f → rgba8`. If only `rgba8` is available the app still runs and shows a
dismissible reduced-precision banner (**G6**, **AD-8**). WebP export is only offered when
encode support is capability-probed (decision **#5**), with a runtime fallback to PNG.

### Export path

`ExportService.export()` → validates against the 4K cap and the GPU
`min(maxTextureSize, maxRenderbufferSize)` limit (throwing `ExportSizeError`, surfaced as
a non-blocking UI message) → `WebGL2Renderer.renderToBuffer()` runs the full pipeline into
fresh supersampled RTs, reads pixels from an `rgba8` output target, and flips rows
(GL bottom-left origin → top-left, **G7**) → encodes to a `Blob` via `OffscreenCanvas`.
An optional sidecar `.json` preset can be downloaded alongside the image and round-trips
identically through `loadPreset`.

## Shaders — `src/shaders/`

GLSL is imported as strings through `vite-plugin-glsl`. Top-level fragment shaders
(`fractal.frag`, `bloom.frag`, `grade.frag`, `present.frag`) and the shared
`fullscreen.vert` `#include` reusable modules from `core/` (`mandelbrot`, `julia`,
`burningShip`, `complex`, `escape`, `coloring`, `warp`) and `palettes.glsl`. Palette data
is mirrored in `palettes.ts` so TypeScript and GLSL stay in sync.

> Ordering caveat: a uniform must be declared before any `#include` that references it,
> or compilation fails and golden-image tests time out.

## Presets & schema — `src/schema/`, `src/presets/`

- `schema/preset.ts` — Zod schema for `FractalPreset`, `CURRENT_VERSION = 2`. Validates
  on load; rejects malformed presets. Encodes invariants like bailout ≥ 256 (**G1/AD-7**).
- `schema/migrations.ts` — version upgrade path for older presets.
- `presets/builtins.ts` — shipped built-in presets (e.g. "Molten Aurora").
- `randomizer/` — `seededRandom.ts` (`mulberry32`) + `ranges.ts` (curated parameter
  ranges). Deterministic: the same seed always yields the same non-degenerate image.

## Determinism & testing strategy

The architecture is built to keep rendering deterministic and testable:

- **Injected `Clock`** makes animation time deterministic in tests (no real `raf`).
- **Pure functions** for drag transitions and SSAA selection are unit-tested in Node
  with no DOM/GL.
- **Seeded randomness** (`mulberry32`) makes the randomizer reproducible.
- **Golden-image tests** (Playwright + Chromium/SwiftShader) render through the real
  shaders via a dev-only `window.__renderToPng` hook at a fixed 400×300 size and compare
  against committed reference PNGs with `pixelmatch`.

Avoid introducing `Math.random()` or `Date.now()` into render/randomizer paths — it
breaks both determinism and the golden tests.

## Extension points / roadmap

- The `Renderer` interface is the seam for a future **WebGPU/WGSL backend**
  (`WebGPURenderer.ts`), which would implement the same interface and pass golden-image
  conformance against the WebGL2 baseline.
- Planned post-MVP: in-shader layer blending, headless batch renderer (CI-matched
  goldens), and a WebGPU-compute fractal-flame renderer. See README "Roadmap".
