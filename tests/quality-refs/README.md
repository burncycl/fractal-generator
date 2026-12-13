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
2. **Visual calibration** of the flame renderer (first done for flame-v2, 2026-07-05): renders of
   `randomizeFlamePreset(seed)` are eyeballed against these refs when tuning
   DE radius/curve, brightness/`K1_SCALE`, sample budget, and auto-framing. Use the
   dev-only `window.__renderToPngSized(preset, w, h, ssaa)` hook (exposed by
   `src/app/App.ts` under `import.meta.env.DEV`) from a Playwright page against
   `npm run dev` — render at ≥960×540 with ≥10M samples so smoothing and tonal
   range are representative.

If you replace or add references, update the table above, re-derive the floors
(they are computed at test time — no code change needed), and re-run the visual
calibration for the flame generator in `src/flame/randomizeFlame.ts`
(`STYLE_WEIGHTS`, `STYLE_GAMMA`, `EXPOSE_TARGET` / `EXPOSE_PCT`, the per-style
builders) and the scoring terms in `src/flame/flameAnalysis.ts`.

## The flame-v3 reference set (not checked in)

On 2026-12-12 the project owner supplied a second, larger target set: fifteen
Apophysis flame backgrounds (1920×1200 wallpapers) kept **outside the repo** at
`~/fractal-examples/backgrounds/`. They are third-party artwork, so they are not
committed here; this table records what each one pins so the calibration can be
repeated by anyone who has the folder. (A sixteenth file in that folder,
`synapse11600.bmp`, is a 3D render, not a flame — out of scope.)

| Reference | Look | Generator style / palette it drove |
| --- | --- | --- |
| `satin-ends`, `bad-hair-day`, `strelitzia` | Bundles of fine, separate strands sweeping along curves; colour runs along and across the bundle | `silk` · `grad-satin`, `grad-hair`, `grad-strelitzia` |
| `phoenix`, `creeping-frost`, `ariel` | Tapering feathered blades / vanes fanning from a hub | `plume` · `grad-phoenix`, `grad-frost`, `grad-ariel` |
| `auroras-fan` | Discrete straight rays with cross-hatched webbing | `fan` · `grad-aurora-fan` |
| `aperture`, `apparition`, `devilfish`, `jet-stream` | Translucent membranes pierced by round/elliptic holes with bright rims | `foam` · `grad-aperture`, `grad-devilfish`, `grad-jet-stream` |
| `cipher`, `reprise`, `colourwheel`, `alien-receiver` | Overlapping smooth veils, spirals, starburst cores | `veil` · `grad-cobalt`, `grad-blue-gold`, `grad-colourwheel`, `grad-receiver` |

What they have in common, and what the renderer was changed to deliver
(spec: flame-v3 addendum): saturated two- or three-hue colour with white only
in the hottest cores; hairline filaments that stay crisp next to smooth,
grain-free gossamer; and compositions that run off the frame edges rather than
floating as a small object on black.

To re-run the visual calibration, start `npm run dev` and drive the dev-only
`window.__renderToPngSized(preset, w, h, ssaa)` hook from a Playwright page with
`randomizeFlamePreset(seed, { style })` for a dozen seeds per style; tile the
results into a contact sheet and compare by eye against the folder above.
Judge at 1:1 as well as in thumbnails — crispness and grain only show at full
size.
