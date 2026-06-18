# Fractal Background Generator

A browser-based fractal background generator built with TypeScript, Vite, and raw WebGL2 (no Three.js). Renders Mandelbrot and Julia sets with smooth-iteration and distance-estimate coloring, IQ cosine palettes, domain warp, bloom, vignette, deterministic seeded grain, and an explicit multi-pass rendering pipeline — all driven by Tweakpane controls and Zod-validated versioned JSON presets.

## Features

- **Fractals:** Mandelbrot and Julia (Burning Ship is fully renderable via imported preset; hidden from the MVP UI dropdown)
- **Coloring:** Smooth-iteration and distance-estimate modes; 11 IQ cosine palettes (`spectral`, `neon`, `aurora`, `fire`, `ice`, `monochrome`, `cyberpunk`, `deep-space`, `pastel`, `high-contrast`, `aurora-fire`)
- **Effects:** Domain warp, separable Gaussian bloom (multi-pass), grade (contrast / brightness / gamma), vignette, deterministic seeded grain, ACES / Reinhard / no-op tonemapping
- **Pipeline:** Explicit multi-pass — Fractal → Bloom prefilter → Bloom blur (ping-pong) → Grade → Present (SSAA downsample + sRGB encode)
- **Animation:** Time-driven warp movement and palette drift, cleanly frozen when disabled
- **Presets:** Zod-validated versioned JSON (v2); save / load / import / export; seeded randomizer produces reproducible non-degenerate presets
- **Export:** Offscreen supersampled PNG / WebP up to 4K (capped at GPU `maxTextureSize`); optional sidecar `.json` preset
- **Capability detection:** WebGL2 availability, float render-target precision tiering (`rgba32f → rgba16f → rgba8`), WebP encode support; graceful messages on unsupported hardware

## Run

### Prerequisites

- **Node.js 20.x or 22.x** and **npm** (`node -v` should report ≥ 20).
- A **WebGL2-capable browser** (a recent Chrome, Edge, Firefox, or Safari with hardware
  acceleration enabled). On unsupported browsers the app shows a graceful message instead of a blank page.
- No global TypeScript install is needed — TypeScript is a project-local dev dependency run via `npm`.

### Quick start (development)

```bash
npm install      # install dependencies (run once)
npm run dev      # start the Vite dev server
```

Then open **http://localhost:5173** in your browser. The app boots to a fullscreen fractal with the
Tweakpane control panel; edits apply live, and the dev server hot-reloads on source changes.

> **LAN access:** both servers bind `0.0.0.0` by default (configured in `vite.config.ts`), so the dev
> server (`:5173`) and the production-preview server (`:4173`) are reachable from other devices at
> `http://<this-machine-IP>:5173`. Find the IP with `hostname -I`; open the port if firewalled
> (e.g. `sudo ufw allow 5173/tcp`).

### Start the app fully with `make`

A thin `Makefile` wraps the npm scripts (`package.json` stays the single source of truth). To go from a
**fresh clone to a running app**:

```bash
make setup       # one-time: npm install + install the Playwright Chromium browser
make dev         # start the dev server, then open http://localhost:5173
```

After the one-time `make setup`, day-to-day you only need `make dev`. Run `make help` to list every target.

| Target | What it does |
| --- | --- |
| `make setup` | First-run install: dependencies **and** the Playwright Chromium browser (needed for golden tests) |
| `make dev` | Start the Vite dev server at http://localhost:5173 |
| `make build` | Type-check (`tsc --noEmit`) + production build to `dist/` |
| `make preview` | Build, then serve the production bundle locally |
| `make test` | Full gate: unit tests + golden-image tests |
| `make test-unit` | Vitest unit tests only |
| `make test-golden` | Playwright golden-image tests only |
| `make watch` | Vitest in watch mode |
| `make clean` | Remove the build output (`dist/`) |
| `make help` | List all available targets |

> `make` is optional — every target just delegates to the npm script of the same name. If you don't have
> `make` installed, use the equivalent npm commands below.

### Production build

```bash
npm run build    # type-check (tsc --noEmit) + bundle to dist/
npm run preview  # serve the built dist/ locally to verify the production bundle
```

### npm scripts reference

| Command | What it does | `make` equivalent |
| --- | --- | --- |
| `npm install` + `npx playwright install chromium` | First-run install (deps + golden-test browser) | `make setup` |
| `npm run dev` | Start the dev server at http://localhost:5173 | `make dev` |
| `npm run build` | Type-check and produce the production bundle in `dist/` | `make build` |
| `npm run preview` | Serve the production build locally | `make preview` |
| `npm run test` | Full gate: unit tests + golden-image tests | `make test` |
| `npm run test:unit` | Vitest unit tests only | `make test-unit` |
| `npm run test:golden` | Playwright golden-image tests only | `make test-golden` |
| `npm run test:watch` | Vitest in watch mode | `make watch` |

> **Golden-image tests** require Chromium with SwiftShader. `make setup` installs it; otherwise install the
> browser binaries once with:
> ```bash
> npx playwright install chromium
> ```

## Precision limit

Fragment-shader math is 32-bit float; usable zoom is approximately 1e5–1e6 and the zoom control is clamped accordingly. Deeper zoom (double-single emulation, perturbation theory) is a documented future upgrade, not implemented.

## Presets

Presets are versioned JSON objects (`FractalPreset`, schema version 2). They capture all reproducible image state — fractal parameters, view, color, effects, animation settings, export dimensions, and the random seed — but never UI/session state (`RuntimeState`).

- **Save / Load:** persisted to `localStorage` via the preset panel.
- **Import / Export:** load a `.json` file from disk or save the current preset as `.json`.
- **Randomize:** generates a new seeded preset deterministically from `mulberry32(seed)`. The same seed always produces the same image. Both Mandelbrot and Julia types are produced; curated ranges guarantee non-degenerate, visually rich results.
- **Built-in presets:** three built-ins are shipped, including "Molten Aurora" (uses the `aurora-fire` palette).

When exporting an image you can optionally check **"Also save preset (.json)"** to download a sidecar JSON alongside the PNG/WebP. The sidecar round-trips through `loadPreset` identically to a manually exported preset.

## Architecture

The renderer is behind a `Renderer` interface (defined in `src/renderer/Renderer.ts`) so the concrete backend can be swapped without changing the application layer. The MVP implements **WebGL2** only. All app code depends only on the interface; `App` never sees `gl` directly (AD-10 single-context rule).

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the full layer breakdown (ports/adapters, the multi-pass pipeline, state model, and the determinism/testing strategy).

## Roadmap / WebGPU path

A WebGPU/WGSL backend (enabling headless batch rendering and a compute-based fractal-flame renderer) is designed-for behind the `Renderer` interface but not yet built. When it lands it will implement the same interface and pass golden-image conformance against the WebGL2 baseline.

Planned post-MVP work:

- **Phase 11:** In-shader layer blending (multiple fractal cores per fragment, normal/screen/overlay modes)
- **Phase 12:** WebGPU backend (`WebGPURenderer.ts`)
- **Phase 13:** Headless batch renderer (CI-ready, matched to browser goldens)
- **Phase 14:** Fractal flame renderer (WebGPU compute, log-density tonemap)
