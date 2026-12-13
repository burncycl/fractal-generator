# CLAUDE.md

Guidance for AI agents working in this repository. See `ARCHITECTURE.md` for how the
code is structured and `README.md` for how to run it.

## Project

Browser fractal background generator: TypeScript + Vite + raw WebGL2 (no Three.js).
Multi-pass render pipeline, Zod-validated versioned JSON presets, Tweakpane UI,
supersampled PNG/WebP export. This is a **greenfield** project — start from the spec and
the code, not from prior memory of other repos.

The canonical spec lives in `.claude/spec/`. Treat it as the source of truth for
behavior; decision tags like `AD-10`, `G4`, `B3`, `#8` in code comments refer to it.

## Testing & Verification

- After any code change, run the relevant gate and **report pass/fail counts** before
  declaring done — don't say "done" on an unverified change.
  - `npm run build` — type-check (`tsc --noEmit`) + production build.
  - `npm run test:unit` — Vitest unit tests (fast; no browser).
  - `npm run test:golden` — Playwright golden-image tests (needs Chromium/SwiftShader).
  - `npm test` — full gate (unit + golden). `make test` is equivalent.
- Golden-image tests render through the real shaders. When a shader or pipeline change
  legitimately alters output, **regenerate the golden references** rather than leaving
  stale ones — a stale golden reads as a passing baseline when it isn't.
- Prefer writing a failing test for a suspected bug (timing/drag events, shader
  compilation, capability tiers) before fixing it, so the fix is pinned by a test.

## Common pitfalls in this codebase (verify against these before finishing)

- **Single GL context (AD-10):** `getContext('webgl2')` is called exactly once, in
  `src/main.ts`. The context is injected into the renderer. Never call `getContext`,
  touch `gl`, `localStorage`, or `requestAnimationFrame` from the app layer — go through
  a port (`Renderer` / `PresetStore` / `Exporter` / `Clock`).
- **Subscribers fire on every change:** Store notifications can fire on every drag
  mousemove. Don't do expensive work (e.g. rebuilding the Tweakpane panel) in a
  subscriber unprompted — gate on what actually changed.
- **Preset vs RuntimeState:** `FractalPreset` is the persisted, serializable image state.
  `RuntimeState` (drag, preview scale, fps, `simTime`) is **never** serialized. Don't
  leak runtime fields into presets or vice versa.
- **Determinism:** randomizer is seeded `mulberry32`; the same seed must always produce
  the same image. Don't introduce `Math.random()` / `Date.now()` into the render or
  randomizer paths.
- **32-bit precision limit:** fragment math is 32-bit float; usable zoom is ~1e5–1e6 and
  clamped. Don't "fix" zoom past that without the documented deep-zoom upgrade.
- **vite-plugin-glsl:** shaders are imported as strings; `#include` resolves GLSL under
  `src/shaders/core/`. Uniform/`#include` ordering matters — declare uniforms before
  includes that reference them, or shader compilation fails and golden tests time out.
- **Flame chaos game is CPU-seeded — never move it to a GPU PRNG.** The IFS chaos game
  runs on the CPU (`src/flame/chaosGame.ts`) seeded by `preset.seed` via `mulberry32`.
  This is a hard requirement for golden-image determinism: GPU PRNGs produce different
  output across drivers and devices, which would make the flame golden refs
  non-reproducible. If you want GPU-side iteration for performance (transform feedback /
  WebGPU compute), keep the CPU path as the golden baseline and add the GPU path only as
  a non-golden fast-preview mode — do not replace the CPU path in the harness.
- **Flame accumulation state is renderer-private.** `RT_accum`, `RT_accumDE`,
  `_flameIterator`, `_flameAccumCount`, `_flameDirtyKey`, and the DE-cache fields
  `_flameDeCount` / `_flameFramesSinceDe` live inside `Pipeline` only.
  The `Renderer` interface and `RuntimeState` are unchanged — do not add port methods or
  runtime fields for flame progress, reset, or sample counts. Reset is driven by the
  FNV-1a dirty-key check inside `Pipeline.render()` each frame.
- **Flame colour is display-referred — don't "fix" the gamma.** Palette LUTs are sRGB
  bytes uploaded as `SRGB8_ALPHA8` (linearised on sampling); `flameTonemap.frag` converts
  its brightness factor to linear light (`L^2.2`) so the displayed colour is
  `palette_sRGB × L`, as in flam3. Accumulating palette bytes as linear, or dropping the
  `L^2.2`, brings back the washed-out pastel look. Generated flames use
  `effects.tonemap: 'none'` — a filmic curve on top only desaturates them.
- **Density estimation is scatter-form — size the kernel from the *source* cell.**
  `flameDe.frag` gives each neighbour its own kernel radius. Sizing it from the
  destination pixel fattens every filament. Don't reintroduce a non-zero `deMinRadius`
  to hide speckle; raise the sample count instead.
- **A continuous flow is a motion blur.** In `randomizeFlame.ts`, anything fed to a
  golden-power flow is smeared along its flow lines: only point-like seeds stay sharp.
  Large "replicator" xforms on a flow produce fog, not feathers.
- **Generator probes must not touch the structural rng stream.** `randomizeFlame.ts`
  draws all structure from one `mulberry32(seed)` stream; probes call
  `chaosGame.iterate` with seeds *derived* from `seed`. Drawing a probe from the
  structural stream would make every seed's genome depend on probe sizes.
- **Two flame golden fixtures are deliberately old.** `tests/golden/fixtures/flame-seed*.json`
  are flame-v2 genomes kept to prove saved presets still load and render; the
  flame-v3 generator is covered by the generated presets in `golden.spec.ts`.

## Spec & Review Workflow

- When resolving spec or review feedback, edit the **canonical document inline** — do not
  describe the change only, and do not write fixes into a separate sidecar file. After
  editing, re-read the affected sections to confirm each point actually landed.
- After committing fixes that an external reviewer will read, **push to `origin`** before
  requesting re-review, then confirm `git status` is clean and `origin` is up to date. A
  reviewer reading stale `origin/main` will re-flag already-fixed blockers.

## Git

- Branch off `main` before committing; commit/push only when asked.
- Don't commit `dist/`, `test-results/`, or Playwright artifacts.
