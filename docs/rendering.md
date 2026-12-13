## rendering

The fractal-flame renderer runs the IFS chaos game **on the CPU** (deterministic `mulberry32`-seeded JS iteration) and uploads sample batches to the GPU for additive accumulation into a float histogram render target (`RT_accum`). This CPU-first approach was chosen deliberately:

- **Determinism:** the JS sample stream is byte-identical on every machine, enabling golden-image tests on SwiftShader.
- **No cross-GPU float nondeterminism:** a GPU-side chaos game (transform feedback) would require a GPU PRNG whose output varies between drivers, breaking golden tests.

A WebGPU compute backend with atomic histogram accumulation (the original Phase 14 design) remains a future optimization. When it lands it will need its own determinism story before replacing the CPU path in the golden harness.

The histogram then passes through two flame-specific shaders before the shared bloom / grade / present passes:

- **Density estimation** (`flameDe.frag`): flam3's estimator, where every histogram cell is spread by a kernel that narrows as that cell's own density rises. Dense filaments are left alone and lone samples are diffused. The result is cached and only recomputed when the histogram changes.
- **Tonemap** (`flameTonemap.frag`): `brightness × ln(1 + density / samplesPerPixel)`, shaped by `gamma`, multiplies the palette color. Palettes are stored as sRGB and linearised on the GPU, so `gamma` shapes the displayed density ramp exactly as it does in flam3/Apophysis. Over-exposed colors roll off toward white through their own hue.

Flame genome fields beyond the flam3 basics: `xforms[].chaos` (xaos row), `finalXform` (applied to plotted points only), `highlightPower`, and `deRadius` / `deCurve` / `deMinRadius` for the estimator. All are optional, and presets saved by earlier versions still load.

### Roadmap and WebGPU path

A WebGPU/WGSL backend (enabling headless batch rendering and a faster flame renderer via compute shaders) is designed-for behind the `Renderer` interface but not yet built. When it lands it will implement the same interface and pass golden-image conformance against the WebGL2 baseline.

Planned post-MVP work:

- **Phase 11:** In-shader layer blending (multiple fractal cores per fragment, normal/screen/overlay modes)
- **Phase 12:** WebGPU backend (`WebGPURenderer.ts`)
- **Phase 13:** Headless batch renderer (CI-ready, matched to browser goldens)
- **Phase 14:** WebGPU compute flame renderer (atomic histogram accumulation, faster than the current CPU iteration path)
