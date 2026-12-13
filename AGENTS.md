# AGENTS.md

Guidance for AI agents working in this repository. See `docs/architecture.md` for how the
code is structured and `docs/development.md` for how to run it.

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
  `RuntimeState` is unchanged — do not add runtime fields for flame progress, reset, or
  sample counts, and do not add port methods that reset, steer, or expose counts. Reset is
  driven by the FNV-1a dirty-key check inside `Pipeline.render()` each frame.
  **One exception (owner-approved 2026-12-12):** `Renderer.getRenderProgress()` is a
  read-only query returning only `{ phase, fraction }` for the progress indicator. Keep it
  that coarse; the app reads it once per frame in `App._onFrame` and must not copy it into
  the `Store` (it changes almost every frame — see "Subscribers fire on every change").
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
- **Hue/saturation must stay a no-op at neutral.** `color.hueShift` / `color.saturation`
  are optional and absent by default; `grade.frag` skips the trim entirely at `0` / `1`.
  Don't add them to `DEFAULT_PRESET` (golden refs are keyed by `hashPreset`) and don't
  remove the neutral branch (every golden would shift by rounding).
- **Escape-time colour is `fract(count × gradientScale + offset)`.** A scale near 1 is a
  full palette cycle per iteration band — confetti on any deep view. `generateFractal.ts`
  derives the scale from its probe; the panel edits it as log₁₀. Don't "simplify" either
  back to a linear 0.1–5 range.
- **Controls exist twice (Simple and Advanced) on one proxy.** After an edit `controls.ts`
  refreshes the pane under a `refreshing` guard; without the guard the twin's refresh
  re-enters `pushPreset`. Log-edited fields (zoom, band density) keep the stored value
  when the slider has not moved — a log10/pow round trip otherwise nudges `view.zoom` by
  an ulp and restarts flame accumulation when an unrelated slider is touched.
- **`generateFractal.ts` draws from one `mulberry32(seed)` stream in a fixed order.**
  Adding, removing or reordering a draw changes every seed's image.
- **Two flame golden fixtures are deliberately old.** `tests/golden/fixtures/flame-seed*.json`
  are flame-v2 genomes kept to prove saved presets still load and render; the
  flame-v3 generator is covered by the generated presets in `golden.spec.ts`.
- **Families are a generator setting, never image state.** Both generators take
  `{ style }` / `{ styles: [...] }`; every shipped family is in the default draw with
  weights within 2× of each other (owner decision: a plain Generate is random across all
  of them). Don't add an opt-in-only family, don't add a style field to the preset, and
  don't put the selection in `RuntimeState` or the `Store` — it lives behind the
  `GeneratorSettingsStore` port. `opts.style` and `opts.styles` spend the same structural
  draw, so a seed's image for a family does not depend on how the family was selected.
- **A generated image's name is `${family label} #${seed}` and that is load-bearing.**
  `src/ui/familyCaption.ts` reads the family back out of the name (so it is right after a
  reload or Open Design), and the end-to-end family tests read it from the design file.
  Renaming a label changes what older designs show; keep `Flame #…` for the fallback genome.
- **An empty family selection is allowed but never stored.** The picker can be cleared
  (the Generate button greys out until one is chosen); `presetPanel.ts` skips the save for
  an empty selection so a reload cannot open on a dead button. "All" is stored as `null`,
  so families added later are included automatically.
- **`localStorage` is touched by exactly two adapters** (`localStoragePresetStore`,
  `localStorageGeneratorSettingsStore`). Anything read back from it is untrusted: designs go
  through `loadPreset`, settings through `parseGeneratorSettings` (which can only widen a
  selection toward "every family").
- **The About text is static HTML and is tested against the code.** `index.html` holds the
  app's description (the `<dialog id="about-dialog">`, the meta tags, the JSON-LD block);
  `src/ui/about.ts` only opens and closes it. `tests/discoverability.test.ts` fails if a
  family label is missing from that text — when you add or rename a family, update
  `index.html` too. Don't move the text into script: crawlers and the no-WebGL path need it.
- **A blocking job must let its notice paint first.** `Download Image` shows its "this can
  take a few moments" notice and then awaits two frames through the `Clock` port
  (`afterNextPaint` in `presetPanel.ts`) before rendering. Remove the wait and the notice
  only appears after the freeze it was meant to explain (pinned by `download.spec.ts`).
- **`pane.refresh()` writes constrained values back into the bound proxies.** Tweakpane
  clamps and step-snaps on refresh; `refreshPane` in `controls.ts` re-syncs the proxies from
  the store afterwards. Without that, editing any control rewrites every slider-bound field
  (centre, zoom, rotation, …) to its snapped value. It was intermittent — the once-a-second
  fps store write usually re-synced first — so it survived a manual check. Don't remove it.
- **Every optional colour field must be carried by `buildPreset` in `controls.ts`**, or the
  next slider edit silently drops it from the design.
- **Escape-time shading fields are a strict no-op when absent.** `color.paletteSpace`,
  `paletteWrap`, `edgeWidth`, `halo`, `stripeDensity`, `stripeAmount` are optional and
  absent by default; a preset without them takes the original escape loops and `fract()`
  byte for byte (every escape-time golden depends on it). Designed palettes
  (`midnight-gold`, `ember`, …) are display-referred and not periodic: use them only with
  `paletteSpace: 'display'` and `paletteWrap: 'mirror'`. `randomizePreset` draws from
  `CLASSIC_PALETTE_NAMES` so adding a palette cannot change its seeds.
- **`escapeDe` in `generateFractal.ts` is the CPU twin of `shadedOrbit`** (`core/stripes.glsl`
  + `boundaryShade` in `core/coloring.glsl`): the `DZ_LIMIT` of 1e18, the edge ramp and the
  1080-line reference must stay in step, or the generator scores a picture the shader does
  not draw. The distance estimate assumes no warp: generated fractals keep `warp: 0`,
  `grain: 0` and zoom ≤ 2500.
- **Flame styles: symmetry comes from rotated copies of the seeds on a flow that commutes
  with rotation** (Rosette), not from one rotation xform or `genome.symmetry`. Rosette is
  capped at 96 xforms. Aurora is exposed at the 72nd percentile with its colours moved to
  the brightest 40% of the palette; Nebula has its own composition scorer and no inversions
  or spirals in its wisp pool (the default score rejects every cloud). Adding a style
  changes what every unforced seed produces — regenerate only the generated-flame goldens.
- **Golden specs start on the default image, not on the first-visit flame.**
  `playwright.config.ts` gives every test a returning visitor's storage (`tests/golden/app.ts`):
  the flame a first visit generates has a random seed and keeps software GL busy for minutes. A
  test about the first visit opts out with `test.use({ storageState: FIRST_VISIT })`. Compare
  pictures with `settledPicture`, never after a fixed wait — escape-time AA takes 16 frames and
  a part-refined frame differs from the finished one.
- **More Playwright workers do not make the golden suite faster.** Under SwiftShader one 800×600
  page keeps about 13 cores busy, so the suite takes the same time with 4, 6 or 8 workers and
  starts timing out at 8. Specs that only call the render hook set `RENDER_ONLY_VIEWPORT`.
  The gallery in the dev server is shared by all workers: address its cards by design name.
- **View navigation is pure and lives in `src/app/viewNav.ts`. Inputs only call it.** The
  keyboard, the view dial (`src/ui/viewControls.ts`) and the two-finger gesture all change the
  view through those functions, and stepped inputs go through `App._changeView` for the
  preview degradation. Raising `view.rotation` turns the picture **clockwise**. A drag must
  go through `dragView`, which follows the rotation. The old inline formula ignored it, so a
  turned picture slid away from the pointer. Rotations these inputs write are normalised to
  `[0, 2π)`. A pinch that has not rotated must hand back the stored rotation untouched:
  generated flames have negative ones, and rewriting one is an edit the user did not make.
- **The view dial stays small and in the lower-left corner** (owner decision 2026-12-13: a
  104 to 136 px dial halfway up the left edge was "large and imposing"). It is 48 px wide, 56 px
  on touch, above the progress pill. On phones the action bar and its two rows span the screen
  with their contents right-aligned, so `presetPanel.ts` gives them `pointer-events: none` and
  their children `auto`. Without that the bar's empty left side swallows touches on the dial.
- **A pinch does not rotate until the twist passes `PINCH_ROTATE_THRESHOLD`.** Without the
  dead zone every pinch-zoom nudges a rotation the user set on purpose. The threshold is kept
  as slack and never applied in one go, which would make the picture jump as rotation engages.
- **View keys must not steal keys from controls.** `W A S D + − [ ]` and the arrow keys act only
  when the event target is the page, the canvas, a button or a link (`takesViewKeys`), never
  with Ctrl/Cmd/Alt (`Ctrl +` is the browser's zoom) and never while a `<dialog>` is open.
  Tweakpane's slider handles are focusable `div`s that use the arrow keys, which is why a
  bare `div` is not an accepted target, and why the dial handles its own keys.
- **The reduced preview is a settled picture too.** For ~160 ms after a key, wheel or dial
  step the canvas shows the drag preview, which does not change from frame to frame. A golden
  spec that compares pictures after such a step must poll `settledPicture` until it matches,
  not take the first settled frame.
- **Headless Chromium delivers only one touch point.** `Input.dispatchTouchEvent` with two
  points produces a single pointer, so `viewControls.spec.ts` dispatches `PointerEvent`s on
  the canvas for the two-finger gesture. `App` already tolerates synthetic pointers
  (`setPointerCapture` is wrapped in `try`).
- **`dist/` and `node_modules/` must stay owned by the normal user.** Building or installing
  with `sudo` leaves root-owned files that the next `make build` / `npm install` cannot
  replace. Only the service restart in `make deploy` needs sudo.

## Spec & Review Workflow

- When resolving spec or review feedback, edit the **canonical document inline** — do not
  describe the change only, and do not write fixes into a separate sidecar file. After
  editing, re-read the affected sections to confirm each point actually landed.
- After committing fixes that an external reviewer will read, **push to `origin`** before
  requesting re-review, then confirm `git status` is clean and `origin` is up to date. A
  reviewer reading stale `origin/main` will re-flag already-fixed blockers.

## Git

- This repository is mirrored to a public GitHub repository. Keep `main` in step on both, and never
  commit `toprod/`, secrets or internal hostnames: every commit becomes public.
- Branch off `main` before committing; commit/push only when asked.
- Don't commit `dist/`, `test-results/`, or Playwright artifacts.
