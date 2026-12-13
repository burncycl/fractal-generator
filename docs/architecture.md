# Architecture

This document describes how the fractal background generator is structured. For how to
run it, see [development.md](development.md); for agent working conventions, see [AGENTS.md](../AGENTS.md).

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
| `App.ts` | Orchestrates the four ports. Owns the frame loop, resize observer, the canvas pointer / wheel / keyboard handlers, FPS counter, and the animation clock (`simTime`). Never touches `gl`/`localStorage`/`raf` directly. |
| `zoomMath.ts` | Pure. The screen ↔ plane mapping shared with `fractal.frag` and `flameAccum.vert`: `transformAroundAnchor` (zoom and rotate while a point stays under the pointer), zoom clamping, angle normalisation. |
| `viewNav.ts` | Pure. What the keyboard, the view dial and a two-finger gesture do to a `ViewConfig`: the key map (`viewActionForKey`), the steps (`applyViewAction`), rotation-aware dragging (`dragView`) and the pinch state machine (`pinchBegin` / `pinchMove`). |
| `ports.ts` | Port interfaces: `PresetStore`, `GeneratorSettingsStore`, `Exporter`, `Clock`, plus `ExportSizeError`. |
| `generatorSettings.ts` | Pure. The user's generator preferences — which families each Generate button may draw from (`null` = all) — with `parseGeneratorSettings` for untrusted storage. Never part of a `FractalPreset` or `RuntimeState`. |
| `store.ts` | `Store` — typed pub/sub over `{ preset, runtime }` with shallow-reference equality (decision **#4**). No notification unless a supplied slice changed by reference. |
| `runtime.ts` | `RuntimeState` (never serialized) + pure drag state transitions (`computeDragStart`/`computeDragEnd`/`effectiveSsaa`), unit-testable in Node. |
| `preset.ts` | `FractalPreset` types + `DEFAULT_PRESET`. The serializable image state. |
| `adapters/` | Concrete port implementations: `localStoragePresetStore` and `localStorageGeneratorSettingsStore` (the only two files that touch `localStorage`), `fileDownload`, `rafClock`, and `noop*` test/fallback stubs. |

### State model: Preset vs Runtime

Two disjoint state objects live in the `Store`:

- **`FractalPreset`** — everything reproducible about an image: fractal params, view,
  color, effects, animation settings, export dimensions, random seed, and (for flames)
  the full `flame` genome. **Serializable**; this is what gets saved, loaded, imported,
  and exported (schema version 3).
- **`RuntimeState`** — session/UI state: `isDragging`, preview scale/SSAA/iterations,
  bloom-enabled, panel open, selected tab, `fps`, `simTime`. **Never serialized**
  (decisions **G3/G4**). The animation clock `simTime` is *held* (not reset) when
  animation is disabled, giving a clean freeze.

Keeping these separate is a hard rule — runtime fields must never leak into a preset.

### Frame loop & interaction

`App._onFrame(dt)` runs each `Clock` tick: updates the FPS sample, advances `simTime`
by `clampedDt * speed` only when `animation.enabled` (dt clamped to ≤ 1/30 so a stalled
tab can't jump), and calls `renderer.renderFrame(preset, { ...runtime, simTime })`.
It then passes `renderer.getRenderProgress()` to the progress indicator
(`src/ui/progressIndicator.ts`). Progress deliberately bypasses the `Store` — it
changes almost every frame — and the indicator touches the DOM only when the shown
whole-percent value or phase changes.

Drag-to-pan (decision **#8**): on `pointerdown` the view enters a degraded preview
(`previewScale 0.5`, capped iterations, bloom off, SSAA forced to 1) for responsiveness.
On `pointerup` full quality is restored. Pixel deltas map to complex-plane deltas using the
same coordinate convention as `fractal.frag`, including the view's rotation.

Every other way of moving the view is a pure function in `viewNav.ts` that `App` applies:

- **Two fingers** (`pinchBegin` / `pinchMove`): the plane point under the fingers'
  midpoint follows it, their spread sets the zoom, and their twist turns the image once it
  has passed `PINCH_ROTATE_THRESHOLD` (about 7°). The threshold is taken up as slack, so
  the image never jumps when rotation engages.
- **Stepped changes** (a wheel notch, a key press, a nudge of the view dial) go through
  `App._changeView`, which applies the step and holds the same degraded preview until
  160 ms after the last one, because nothing in these inputs says "released".
- **Keyboard** (`window` `keydown`): `viewActionForKey` maps the key, `takesViewKeys`
  rejects targets that use the key themselves (text boxes, dropdowns, slider handles),
  and an open `<dialog>` blocks all of them.

Raising `view.rotation` turns the image clockwise on screen. Rotations written by these
inputs are normalised to `[0, 2π)`, the range of the panel's Rotation slider.

## Renderer layer — `src/renderer/`

All WebGL2 code lives here, behind the `Renderer` interface (`Renderer.ts`). The app
depends only on that interface.

| File | Role |
| --- | --- |
| `Renderer.ts` | The `Renderer` interface, capability/export/buffer types, and `RENDERER_CONTEXT_ATTRS`. |
| `backends/WebGL2Renderer.ts` | The MVP backend. Context injected at construction (AD-10). Owns the `Pipeline`, canvas sizing, and `renderToBuffer` (offscreen export readback). |
| `Pipeline.ts` | The multi-pass orchestrator. Owns render-target lifetimes (`RT_scene`, `RT_bright`, `RT_bloomA/B`, `RT_graded`, `RT_accum`, `RT_accumDE`); reallocates them when the effective render size changes. Also owns the flame chaos iterator and dirty-key reset logic — renderer-private, not on the `Renderer` port. |
| `passes/` | One class per pass: `FractalPass`, `BloomPrefilterPass`, `BloomBlurPass`, `GradePass`, `PresentPass`; plus flame passes: `FlamePass`, `FlameDePass`, `FlameTonemapPass`. |
| `RenderTarget.ts` | FBO + texture wrapper; precision/filter selection helpers. |
| `capabilities.ts` | Probes `maxTextureSize`, float render-target precision tier, float-linear filtering, WebP encode. |
| `ExportService.ts` | `Exporter` adapter: validates size limits, calls `renderToBuffer`, encodes the buffer to a PNG/WebP `Blob`. |
| `uniforms.ts`, `glUtils.ts` | Uniform packing and low-level GL helpers (program compile, quad, etc.). |
| `renderProgress.ts` | Pure `flameProgress`: private accumulation counters → the coarse `RenderProgress` the port exposes. No GL. |

### Render pipeline (fixed pass order)

The scene source is selected by `preset.renderer`:

```
  preset.renderer === 'shader-fractal':
    FractalPass ──────────────────────────────────────────────────────────────────────┐
     (RT_scene)                                                                       │
                                                                                      ▼
  preset.renderer === 'flame':                                              BloomPrefilterPass ──▶ BloomBlurPass ──▶ GradePass ──▶ PresentPass
    FlamePass ──▶ FlameDePass ──▶ FlameTonemapPass ──────────────────────▶  (RT_bright)       (ping-pong A/B)    (RT_graded)    (canvas/output)
   (RT_accum)    (RT_accumDE)     (histogram + spp → RT_scene)
```

- **FractalPass** renders the fractal into `RT_scene` (Mandelbrot/Julia/Burning Ship core
  via `#include`d GLSL; smooth-iteration or distance-estimate coloring; IQ cosine
  palettes; domain warp). Active when `preset.renderer === 'shader-fractal'`.
- **FlamePass** (`renderer === 'flame'`): uploads CPU-generated `(x, y, colorIndex)` sample
  batches as `gl.POINTS` with additive blending into `RT_accum` (float histogram,
  `rgba32f` / `rgba16f`). The CPU chaos game is seeded by `preset.seed` via `mulberry32`
  — deterministic, byte-identical across machines.
- **FlameDePass** applies flam3 **density estimation** to the raw histogram
  (`RT_accum` → `RT_accumDE`) with *scatter* semantics evaluated as a gather: every
  neighbour cell `q` contributes through its **own** Epanechnikov kernel of radius
  `deRadius / d(q)^deCurve` clamped to `[deMinRadius, deRadius]`. A converged filament
  (large `d`) deposits almost entirely onto itself and stays hairline-sharp; a lone
  sample spreads over a wide disc. (Sizing the kernel from the *destination* pixel —
  the flame-v2 approach — fattens every line, because dark pixels beside a filament
  average it in.) Cost is `(2R+1)²` taps per pixel, so `RT_accumDE` is treated as a
  cache: recomputed only when the histogram changed, every few frames while
  accumulation is running, never once it has settled; large targets are drawn in
  scissor strips. Skipped while dragging and when `deRadius = 0`.
- **FlameTonemapPass** maps the histogram to linear RGB in `RT_scene` with flam3's
  **absolute** log-density scale `k1·log(1 + d·k2)`, `k2 = 1/samplesPerPixel` — *not*
  normalised to the global max density. It is **display-referred** like flam3: the
  gamma-shaped brightness factor `L` is converted to linear light (`L^2.2`) before it
  multiplies the mean linear palette colour, so after `PresentPass`'s sRGB encode the
  displayed colour is `palette_sRGB × L`. Overflowing colours are scaled back to
  max-channel 1 and desaturated toward white by their overflow (`highlightPower`), so
  cores go white-hot through their own hue. `RT_scene` is ≤ 1 for flames; generated
  presets use `effects.tonemap: 'none'`. `vibrancy = 1` applies gamma to luminance only.
- **Progressive accumulation:** `Pipeline` keeps `RT_accum` alive across frames,
  accumulating batches until `preset.flame.sampleBudget` is reached. An FNV-1a
  `_flameDirtyKey` (over `renderer + seed + flame + view`) triggers a silent reset
  when the preset changes — no reset method on the `Renderer` port and no
  `RuntimeState` fields.
- **Render progress:** the one thing derived from that private state that crosses
  the port is `Renderer.getRenderProgress()`, a read-only `{ phase, fraction }`
  (`converging` → `refining` → `done`; escape-time is always `done`). It carries no
  sample counts. `renderProgress.ts` holds the pure mapping.
- **Bloom** (prefilter → separable Gaussian blur, ping-pong between A and B) is
  **skipped entirely while dragging**; `GradePass` then receives a null bloom input.
- **GradePass** composites scene + bloom and applies contrast/brightness, tonemap
  (ACES/Reinhard/none), gamma, an optional **hue rotation + saturation** trim
  (`color.hueShift` / `color.saturation`), vignette, and deterministic seeded grain.
  The trim is skipped at its neutral values, so presets that do not use it render
  byte-identically; because it lives here and not in the flame accumulation, changing
  it on a flame never restarts the render.
- **PresentPass** downsamples the supersampled buffer (**explicit NxN box-average**, not
  hardware bilinear), encodes sRGB, and writes to the canvas (interactive) or an `rgba8`
  output target (export).

The same `Pipeline` serves two entry points: `render()` for interactive frames (honors
preview/drag degradation) and `renderOffscreen()` for export (ignores all preview state —
full iterations, bloom on, `simTime` frozen at `export.timeSample`).

### Capability tiering & graceful degradation

`detectCapabilities` selects the float render-target precision tier
`rgba32f → rgba16f → rgba8`. If only `rgba8` is available the app still runs and shows a
dismissible reduced-precision banner (**G6**, **AD-8**). Image formats are PNG and JPEG;
both are universally encodable, so there is no encoder capability probe — a JPEG encode
that fails at runtime falls back to PNG and the UI says so.

### Export path

`ExportService.export()` → validates against the 4K cap and the GPU
`min(maxTextureSize, maxRenderbufferSize)` limit (throwing `ExportSizeError`, surfaced as
a non-blocking UI message) → `WebGL2Renderer.renderToBuffer()` runs the full pipeline into
fresh supersampled RTs, reads pixels from an `rgba8` output target, and flips rows
(GL bottom-left origin → top-left, **G7**) → encodes to a PNG or JPEG (`JPEG_QUALITY`
0.95) `Blob` via `OffscreenCanvas`.

## UI — `src/ui/`

Plain DOM + Tweakpane, driven by the `Store`. Nothing here touches `gl` or `localStorage`.

| File | Role |
| --- | --- |
| `controls.ts` | The control panel. **Simple** tab: color (palette picker, hue/saturation/brightness/contrast, and for flames the color-range strip), view, look. **Advanced** tab: every parameter in collapsible folders. Several controls exist on both tabs bound to the same proxy; after an edit the pane is refreshed under a `refreshing` guard so the twin follows without a second store write. Resizable (left-edge grip) with a **Larger panel** toggle. |
| `presetPanel.ts` | The action bar: `Generate Fractal` / `Generate Flame`, each with a family picker on its right (disabled while no family is enabled); `Save Design` / `Open Design` (the preset as a `.json` file, via `serialize` / `loadPreset`); image size + format + `Download Image`, which shows a "this can take a few moments" notice and waits for it to paint (through the `Clock` port) before the blocking render. Takes `{ exporter, caps, clock, generatorSettings }`. |
| `progressIndicator.ts` | The render progress pill (see "Frame loop"), just above the family caption. |
| `viewControls.ts` | The view dial in the lower-left corner, above the progress pill and the family caption: a small rotation dial (`role="slider"`, dragged relatively, double-click for upright, 48 px wide and 56 px on touch) over two hold-to-repeat zoom buttons. Stateless: every gesture is passed to `App._changeView` as a change to the current view, and the dial's marker and angle are repainted from the store only when the rotation changed. |
| `familyPicker.ts` | Generic "which families may the generator draw from" control: a button + checklist popover with None / All. Pure DOM, no store access; the caller reads `selected()`. |
| `familyCaption.ts` | The bottom-left caption naming the family the image landed on ("Flame · Nebula"). `describeFamily` (pure) reads it from the design's name; the DOM is touched only when the name or renderer changes. |
| `about.ts` | Opens and closes the About modal. The dialog's content is static HTML in `index.html` (the page's crawlable description), wired from `main.ts` before WebGL start-up so it also works when WebGL2 is unavailable. |

**Palette picker.** One swatch per palette: the 11 cosine palettes for escape-time, and
the gradient + Apophysis + cosine sets for flames. Choosing a flame palette rewrites
`flame.palette` (restoring the flame's original color coordinates), which changes the
dirty key and restarts accumulation — the palette is baked into the histogram.

**Session resume.** There is no "save to browser" button. `App` saves the current preset
through the `PresetStore` port on `pagehide` / when the tab becomes hidden, and restores
it at startup. It is deliberately not saved on every store change.

## Shaders — `src/shaders/`

GLSL is imported as strings through `vite-plugin-glsl`. Top-level fragment shaders
(`fractal.frag`, `bloom.frag`, `grade.frag`, `present.frag`) and the shared
`fullscreen.vert` `#include` reusable modules from `core/` (`mandelbrot`, `julia`,
`burningShip`, `complex`, `escape`, `coloring`, `warp`) and `palettes.glsl`. Palette data
is mirrored in `palettes.ts` so TypeScript and GLSL stay in sync. The flame path adds a
**256-entry LUT palette** route: `FlamePass` asks `src/flame/flamePalettes.ts` for the
768 sRGB bytes of any flame palette — IQ-cosine (baked), Apophysis cmap
(`cmapPalettes.ts`) or designed gradient (`gradientPalettes.ts`) — and uploads them as
a 256×1 **`SRGB8_ALPHA8`** texture sampled by `flameAccum.frag`. The GPU linearises on
sampling, so the histogram accumulates linear light and all three families share one
sampler.

> Ordering caveat: a uniform must be declared before any `#include` that references it,
> or compilation fails and golden-image tests time out.

## Presets & schema — `src/schema/`, `src/presets/`

- `schema/preset.ts` — Zod schema for `FractalPreset`, `CURRENT_VERSION = 3`. Validates
  on load; rejects malformed presets. Encodes invariants like bailout ≥ 256 (**G1/AD-7**)
  and requires a `flame` genome whenever `renderer === 'flame'`.
- `schema/migrations.ts` — version upgrade path for older presets (incl. v2→v3, which
  sets `renderer:'shader-fractal'` when absent and never fabricates a flame block).
- `presets/builtins.ts` — shipped built-in presets (e.g. "Molten Aurora").
- `randomizer/` — `seededRandom.ts` (`mulberry32`), `ranges.ts` (the original
  fixed-range randomizer, kept for its tests and the quality-floor specs) and
  `generateFractal.ts`, the generator behind `Generate Fractal`. It proposes 14 views
  anchored on slow-escaping points (Mandelbrot) or boundary constants (Julia), evaluates
  each on a 64×36 CPU probe that mirrors `fractal.frag`'s screen→plane mapping and escape
  loop, scores them (`scoreView`: interior share, spread of escape counts, per-pixel color
  noise, structure) and keeps the best. Iterations and `gradientScale` are derived from
  the probe: the shader colors by `fract(count × scale + offset)`, so a scale near 1 puts
  a full palette cycle on every iteration band and deep views turn to noise.
  Deterministic: the same seed always yields the same image.

## Flame engine — `src/flame/`

Pure TypeScript, no GL. Everything here is deterministic in `(genome, seed)`.

| File | Role |
| --- | --- |
| `variations.ts` | The 35 variation formulas. `compileVariations` + `applyCompiled` are the allocation-free hot path (result in `VAR_OUT`); `applyVariations` is the tuple convenience API. Header documents RNG draws per variation. |
| `chaosGame.ts` | The CPU chaos game: compiles the genome once, then `iterate` / `createChaosIterator` emit `(x, y, colorIndex)` triples. Implements xaos (`Xform.chaos`: one cumulative table per previous xform) and flam3 `finalXform` semantics (plotted point only; the orbit continues pre-final). |
| `randomizeFlame.ts` | The style-driven generator behind `Generate Flame`: `silk`, `plume`, `fan`, `foam`, `veil` builders; candidate selection; produces genome + composed view. |
| `flameAnalysis.ts` | Image-space analysis of a small probe: `composeView` (composition score + 16:9 framing) and `autoExposure` (solves `brightness` for a target display level). Pure functions of samples. |
| `gradientPalettes.ts`, `cmapPalettes.ts`, `flamePalettes.ts` | Palette LUT families and the single lookup over all of them. |
| `colorBias.ts` | Palette-strip colour biasing for the Flame tab (UI feature). |
| `tonemapConstants.ts` | `K1_SCALE` and the reference canvas size, shared by the tonemap pass and auto-exposure. |

**How the generator builds structure.** Three of the five styles share one engine, the
*continuous flow*: a near-identity spiral map `M` plus four of its fractional powers
(successive powers of the golden ratio). The powers commute, so after a few random steps
a point sits at `M^e` for a dense set of exponents `e` — a smooth trail instead of a
dotted one. A flow is therefore a motion blur along its flow lines, and what you feed it
decides the look: a *point-like* seed ("bud") becomes a hairline strand, a short thick
sliver ("blade") becomes a tapering vane, a thin line ("comb") re-draws the whole bundle
in miniature. Independent flows (different hubs, directions, palette slices) are
combined as **layers** using xaos, so a flow is only ever reached from its own layer.
`foam` and `veil` are classic nonlinear IFS constructions (a spherical inversion punches
round apertures; one or two dominant folding variations make overlapping sheets). An
optional `finalXform` "lens" bends the finished attractor.

**How a seed becomes a preset.** One `mulberry32(seed)` stream makes every structural
choice in a fixed order. For each of several candidates the real chaos game produces a
60k-sample probe (seeded independently of the structural stream) and `composeView`
scores it; the best candidate wins, or the generator falls through to the next style.
The winner's `brightness` comes from `autoExposure` on a 400k-sample probe of the exact
stream the renderer will accumulate.

## Determinism & testing strategy

The architecture is built to keep rendering deterministic and testable:

- **Injected `Clock`** makes animation time deterministic in tests (no real `raf`).
- **Pure functions** for drag transitions, SSAA selection and view navigation (keys,
  steps, the two-finger gesture) are unit-tested in Node with no DOM/GL.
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
  goldens), and a WebGPU-compute fractal-flame renderer. See [Roadmap](rendering.md#roadmap-and-webgpu-path).
