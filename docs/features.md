## features

The app has two renderers, escape-time fractals and fractal flames, which share the colour, effects and export steps.

### Generators

- **Escape-time fractals:** Mandelbrot and Julia. A design file can also render Burning Ship, which the generator does not use. **Generate Fractal** proposes several views on the boundary of the set, probes each on the CPU and keeps the best composed one, so you do not get solid black, flat or noisy frames.
- **Fractal flames (flame-v3):** an IFS chaos game with 35 variations, flam3 xaos (per-transform transition weights) and a flam3-style final transform. Density estimation keeps hairline filaments sharp and diffuses sparse regions. The log-density tonemap preserves hue in highlights. Accumulation continues across frames up to a default budget of 50 million samples.
- **Flames on demand:** **Generate Flame** picks a family, frames the result to fill the canvas and sets the exposure. The [quality references](../tests/quality-refs/README.md) describe the target look.

### Families

Each **Generate** button draws from named families.

| Renderer | Families |
| --- | --- |
| Flame | Silk, Fan, Plume, Aperture, Veil, Rosette, Nebula, Aurora, Shell |
| Escape-time | Coastline, Spirals, Islands, Julia |

The menu beside each button chooses which families it may use. With all of them selected the draw is random across families, and with none the button is disabled. The app remembers the choice, puts the family in the image name (`Nebula #1234`) and shows a caption at the bottom left.

### Colour

- Escape-time colouring uses smooth iteration or distance estimate.
- 11 cosine palettes: `spectral`, `neon`, `aurora`, `fire`, `ice`, `monochrome`, `cyberpunk`, `deep-space`, `pastel`, `high-contrast`, `aurora-fire`.
- 8 designed gradients that **Generate Fractal** uses: `midnight-gold`, `ember`, `lagoon`, `coral-reef`, `electric`, `frost`, `orchid`, `rust-sky`.
- Flames use 256-entry lookup palettes. 18 gradient palettes such as `grad-frost` and `grad-phoenix` feed **Generate Flame**, and a subset of the Apophysis colour maps (`cmap-<n>`) serves saved and imported designs.
- A palette picker, hue shift, saturation, brightness and contrast apply to the whole image. On a flame they take effect without restarting the render.
- On a flame, drag across the colour strip to switch off parts of the palette.

### Effects and controls

- Domain warp, bloom, contrast, brightness, gamma, hue, saturation, vignette, seeded grain, and ACES, Reinhard or no tonemapping.
- Animation moves the warp and drifts the palette over time.
- The Controls panel has a **Simple** tab for colour and framing and an **Advanced** tab with every parameter. Drag its left edge or press **Larger panel** to resize it.
- Pan, zoom and rotate directly on the image: drag, wheel or pinch, a two-finger twist, the keyboard (`W` `S` or `+` `-` to zoom, `A` `D` or `[` `]` to rotate, arrow keys to pan; see [all shortcuts](usage.md#keyboard-shortcuts)), or the **view dial** in the lower-left corner (a small rotation dial with hold-to-zoom buttons). See [usage](usage.md#moving-around-the-image).
- A bottom-left indicator shows "Rendering N%" while a flame forms and "Refining N%" while idle frames sharpen it.

### Designs and export

- Every image is a versioned JSON preset (version 3) validated with Zod. **Save Design** downloads it and **Open Design** reproduces the image.
- **Download Image** renders a supersampled PNG or a JPEG (quality 0.95) up to 4K, capped by the GPU texture size.
- Seeded generators give the same image for the same seed.

### Site and browser support

- The **About** dialog and the page metadata are static HTML in [index.html](../index.html), so search engines and link previews can read them. [public/](../public/) holds `robots.txt`, the sitemap, preview image, icon and web manifest.
- The app needs WebGL2. It picks the best float render target available (`rgba32f`, `rgba16f`, then `rgba8`) and shows a message on unsupported hardware.
