# Quality reference images

Human-curated **target-quality** images for the generator. They define the bar the
renderer — especially the fractal-flame path — is aimed at. Keep them checked in;
they are load-bearing for tests and for visual calibration.

## Provenance

Shared by the project owner as inspiration material via paste-nexus
(group `77379c98-ca82-4ead-a2c3-839149227585`, paste IDs 706–708) during the
2026-06-17 "polish upgrade" session. All three are **fractal flames**
(Apophysis / flam3 / Chaotica family: IFS chaos game → density histogram →
density estimation → log-density tonemap) — *not* escape-time renders. That
identification is what motivated the flame renderer
(`.claude/spec/2026-06-17_fractal-flame-renderer.md`).

## The images and what each one pins

| File | Look | Quality dimension it pins |
| --- | --- | --- |
| `ref-706.png` | Translucent membrane / soap-film structures, circular apertures with rim light, slate-blue/rust/terracotta | Smooth log-density gradients (density estimation), volumetric depth, muted multi-hue palette |
| `ref-707.png` | Flowing silky strands in deep blue/steel/tan, wave-like sheets | Hairline filament detail surviving smoothing, directional flow, dark-background tonal range |
| `ref-708.png` | Gold-and-blue "clockwork" lace rings, intricate self-similar detail | Fine structure at multiple scales, white-hot cores fading through saturated midtones |

Common to all three: white-clipping filament cores (absolute log tonemap — *not*
max-normalised), grain-free density ramps, full-frame composition (the attractor
fills the image; no small structure floating on black).

## How they are used

1. **`tests/golden/quality.spec.ts`** computes metric floors
   (luminanceContrast, edgeDensity, meanLuminance) from these images and gates
   randomized renders against `0.35 ×` the weakest reference. Colorfulness is
   logged, not gated.
2. **Visual calibration** of the flame renderer (flame-v2, 2026-07-05): renders of
   `randomizeFlamePreset(seed)` are eyeballed against these refs when tuning
   DE radius/curve, brightness/`K1_SCALE`, sample budget, and auto-framing. Use the
   dev-only `window.__renderToPngSized(preset, w, h, ssaa)` hook (exposed by
   `src/app/App.ts` under `import.meta.env.DEV`) from a Playwright page against
   `npm run dev` — render at ≥960×540 with ≥10M samples so smoothing and tonal
   range are representative.

If you replace or add references, update the table above, re-derive the floors
(they are computed at test time — no code change needed), and re-run the visual
calibration for the flame defaults in `src/flame/randomizeFlame.ts`
(`RENDER_DEFAULTS`, `SAMPLE_BUDGET`, `FRAME_*`).
