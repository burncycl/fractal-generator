# Fractal Background Generator

![A gold and silver fractal flame made with the Fractal Background Generator](public/og-image.jpg)

Created by [BuRnCycL](https://github.com/burncycl/fractal-generator)

A browser-based fractal background generator built with TypeScript, Vite, and raw WebGL2 (no Three.js). Renders **escape-time fractals** (Mandelbrot / Julia) and **fractal flames** (Electric Sheep / Apophysis family: IFS chaos game with nonlinear variations, log-density histogram tonemapping) with IQ cosine palettes, domain warp, bloom, vignette, deterministic seeded grain, and an explicit multi-pass rendering pipeline — all driven by Tweakpane controls and Zod-validated versioned JSON presets.

## Features

- **Escape-time fractals:** Mandelbrot and Julia (Burning Ship is fully renderable via an opened design file; hidden from the UI dropdown). Click **`Generate Fractal`** for a one-shot, seed-reproducible image: the generator proposes several views on the set's boundary, probes each on the CPU, and keeps the best-composed one — no solid-black, flat or noisy frames.
- **Fractal flames (flame-v3):** IFS chaos game with 35 variations, flam3 **xaos** (per-transform transition weights) and a flam3-style final transform; **scatter-form density estimation** (hairline filaments stay sharp, sparse regions diffuse to smooth gossamer); **display-referred log-density tonemap** with hue-preserving highlights (saturated midtones, white-hot cores); progressive accumulation across frames (50M-sample default budget). Click **`Generate Flame`** for a one-shot, seed-reproducible result in one of five styles — `silk` (strand bundles), `plume` (feathered blades), `fan` (rays), `foam` (membranes with apertures), `veil` (folded translucent sheets) — automatically framed to fill the canvas and auto-exposed. Target quality is described in `tests/quality-refs/` (see its README).
- **Coloring:** Smooth-iteration and distance-estimate modes; 11 IQ cosine palettes (`spectral`, `neon`, `aurora`, `fire`, `ice`, `monochrome`, `cyberpunk`, `deep-space`, `pastel`, `high-contrast`, `aurora-fire`). Flames use a **256-entry LUT palette** path with two extra families: 18 designed two- and three-hue **gradient palettes** (`grad-frost`, `grad-blue-gold`, `grad-phoenix`, …) that `Generate Flame` draws from, and a curated subset of the **Apophysis cmap** color maps (`cmap-<n>`) for saved and imported presets. A flame renders in exactly the colors its palette strip shows.
- **Color controls:** a visual palette picker (click a swatch) for both renderers, plus **hue shift**, **saturation**, brightness and contrast that apply to the whole image — on a flame they take effect instantly without restarting the render. For flames, drag across the color strip to switch ranges of the palette off and recolor the flame from what remains.
- **Controls:** a **Simple** tab (color, view, look) and an **Advanced** tab (every parameter, in named folders). The panel is resizable — drag its left edge — and **Larger panel** widens it and enlarges the text.
- **Effects:** Domain warp, separable Gaussian bloom (multi-pass), grade (contrast / brightness / gamma / hue / saturation), vignette, deterministic seeded grain, ACES / Reinhard / no-op tonemapping
- **Pipeline:** Explicit multi-pass — `FractalPass` (or `FlamePass` → `FlameDePass` → `FlameTonemapPass`) → Bloom prefilter → Bloom blur (ping-pong) → Grade → Present (NxN SSAA downsample + sRGB encode)
- **Render progress:** a small indicator in the bottom-left corner shows how far a flame is from finished — "Rendering N%" while the image forms, "Refining N%" while idle frames sharpen it — and fades out when the render is complete. Escape-time fractals finish instantly, so it stays hidden for them.
- **Animation:** Time-driven warp movement and palette drift, cleanly frozen when disabled
- **Design files:** every image is a Zod-validated versioned JSON preset (v3). **Save Design** downloads it; **Open Design** loads it back and reproduces the image exactly. Seeded generators for both escape-time (`Generate Fractal`) and flame (`Generate Flame`) renderers produce reproducible non-degenerate results
- **Families:** each **Generate** button draws from named families — flames: Silk, Fan, Plume, Aperture, Veil, Rosette, Nebula, Aurora, Shell; fractals: Coastline, Spirals, Islands, Julia. The menu beside each button chooses which families it may use (all = fully random; none = the button greys out). The choice is remembered across reloads, the image name carries the family (`Nebula #1234`), and a caption at the bottom-left shows what the image on screen landed on.
- **About and site text:** an **About** button opens a modal that explains the app. The same text, plus title/description, Open Graph tags and structured data, is static HTML in `index.html`, so search engines and link previews can read it; `public/` holds `robots.txt`, `sitemap.xml`, the preview image, icon and web manifest.
- **Image download:** Offscreen supersampled **PNG** or high-quality **JPEG** (quality 0.95) up to 4K (capped at GPU `maxTextureSize`); flame export uses the same `renderToBuffer` path as escape-time (parity)
- **Capability detection:** WebGL2 availability, float render-target precision tiering (`rgba32f → rgba16f → rgba8`); graceful messages on unsupported hardware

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
| `make deploy` | Build, then `sudo systemctl restart fractal-generator` so the live site serves the new build |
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

### Deploying

`toprod/` holds the production setup for `https://fractal.burncycl.net` (a dependency-free
static server behind nginx; see `toprod/README.md`). After the one-time install, an update is:

```bash
make deploy      # build, then restart the service (asks for sudo for the restart only)
```

Build and install as your normal user. A `sudo npm ci` or `sudo npm run build` leaves
root-owned files in `node_modules/` and `dist/` that the next build cannot replace
(`sudo chown -R "$USER": node_modules dist` repairs it). The server reads `dist/` into
memory at startup, so nothing changes on the live site until the restart. After a release,
submit `https://fractal.burncycl.net/sitemap.xml` to the search engines' webmaster tools.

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

Presets are versioned JSON objects (`FractalPreset`, schema version 3). They capture all reproducible image state — fractal parameters, view, color, effects, animation settings, export dimensions, the random seed, and (for flames) the full genome — but never UI/session state (`RuntimeState`).

The buttons in the bottom-right corner:

| Button | What it does |
| --- | --- |
| **Generate Fractal** / **Generate Flame** | Create a new image from the families enabled in the menu beside the button. Your image size and format choices are kept. |
| **Save Design** | Download the current image's full recipe as a `.json` file. |
| **Open Design** | Load a `.json` design file — the exact same fractal or flame comes back. |
| **Download Image** | Render at the chosen size as PNG or JPEG and download it. |

There is no separate "save to browser" button: the app remembers the design you had open and
restores it the next time you load the page (stored in `localStorage` when the tab is hidden or closed).

- **Generate Fractal:** generates a new seeded escape-time preset deterministically from `mulberry32(seed)`. Several candidate views anchored on the set's boundary are probed on the CPU and scored (visible boundary, spread of escape counts, no per-pixel color noise); the best wins, and its iteration budget and palette density are derived from what the probe saw. The same seed always produces the same image.
- **Generate Flame:** generates a fractal-flame preset from a seeded `mulberry32` stream. The seed picks a family (from the ones enabled) and a palette, builds several candidate genomes, scores each on a small probe render (coverage, fine detail, how "drawn" rather than dusty it looks), keeps the best, then frames and exposes it. The same seed always yields the same flame. Collapsed, unbounded or featureless candidates are rejected before anything is displayed.
- **Built-in presets:** three built-ins are shipped, including "Molten Aurora" (uses the `aurora-fire` palette).

Design files saved by earlier versions still open; one that asked for WebP export now exports PNG.

## Architecture

The renderer is behind a `Renderer` interface (defined in `src/renderer/Renderer.ts`) so the concrete backend can be swapped without changing the application layer. The MVP implements **WebGL2** only. All app code depends only on the interface; `App` never sees `gl` directly (AD-10 single-context rule).

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the full layer breakdown (ports/adapters, the multi-pass pipeline, state model, and the determinism/testing strategy).

## Flame renderer — WebGL2 implementation note

The fractal-flame renderer runs the IFS chaos game **on the CPU** (deterministic `mulberry32`-seeded JS iteration) and uploads sample batches to the GPU for additive accumulation into a float histogram render target (`RT_accum`). This CPU-first approach was chosen deliberately:

- **Determinism:** the JS sample stream is byte-identical on every machine, enabling golden-image tests on SwiftShader.
- **No cross-GPU float nondeterminism:** a GPU-side chaos game (transform feedback) would require a GPU PRNG whose output varies between drivers, breaking golden tests.

A WebGPU compute backend with atomic histogram accumulation (the original Phase 14 design) remains a future optimization. When it lands it will need its own determinism story before replacing the CPU path in the golden harness.

The histogram then passes through two flame-specific shaders before the shared bloom / grade / present passes:

- **Density estimation** (`flameDe.frag`): flam3's estimator, where every histogram cell is spread by a kernel that narrows as that cell's own density rises. Dense filaments are left alone; lone samples are diffused. The result is cached and only recomputed when the histogram changes.
- **Tonemap** (`flameTonemap.frag`): `brightness × ln(1 + density / samplesPerPixel)`, shaped by `gamma`, multiplies the palette color. Palettes are stored as sRGB and linearised on the GPU, so `gamma` shapes the displayed density ramp exactly as it does in flam3/Apophysis. Over-exposed colors roll off toward white through their own hue.

Flame genome fields beyond the flam3 basics: `xforms[].chaos` (xaos row), `finalXform` (applied to plotted points only), `highlightPower`, and `deRadius` / `deCurve` / `deMinRadius` for the estimator. All are optional; presets saved by earlier versions still load.

## Roadmap / WebGPU path

A WebGPU/WGSL backend (enabling headless batch rendering and a faster flame renderer via compute shaders) is designed-for behind the `Renderer` interface but not yet built. When it lands it will implement the same interface and pass golden-image conformance against the WebGL2 baseline.

Planned post-MVP work:

- **Phase 11:** In-shader layer blending (multiple fractal cores per fragment, normal/screen/overlay modes)
- **Phase 12:** WebGPU backend (`WebGPURenderer.ts`)
- **Phase 13:** Headless batch renderer (CI-ready, matched to browser goldens)
- **Phase 14:** WebGPU compute flame renderer (atomic histogram accumulation, faster than the current CPU iteration path)
