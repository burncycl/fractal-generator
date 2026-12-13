// Designed gradient palettes for the flame renderer (flame-v3).
//
// The Apophysis cmaps (cmapPalettes.ts) are hue-diverse "confetti" maps: sampled
// by the handful of xform colour coordinates a random genome has, they read as
// rainbow noise. The reference backgrounds (fractal-examples/backgrounds) use
// two- or three-hue harmonies with smooth ramps — deep blue →
// azure → white, blue against gold, violet → teal → mint, and so on. These
// palettes encode those harmonies directly as a few colour stops.
//
// Each palette is a list of [position, '#rrggbb'] stops (positions ascending in
// [0, 1]); the LUT is 256 sRGB-encoded RGB triples, linearly interpolated between
// stops in sRGB space (what a designer sees in a gradient editor). Like the
// cmaps, the bytes are display-referred sRGB — FlamePass uploads them as an
// sRGB texture so the GPU linearises on sampling.
//
// Names are stable `grad-<name>` identifiers (they are serialized in presets).

type Stop = readonly [number, string];

const GRADIENTS: Record<string, readonly Stop[]> = {
  // deep blue → azure → ice white (creeping-frost)
  'grad-frost': [
    [0.00, '#0a1c5c'], [0.22, '#0c2e84'], [0.48, '#1c6ce0'], [0.72, '#7fbcff'], [0.90, '#dcefff'], [1.00, '#ffffff'],
  ],
  // ultramarine → periwinkle with a cyan seam (cipher)
  'grad-cobalt': [
    [0.00, '#101a78'], [0.25, '#1522b0'], [0.50, '#3d4cf0'], [0.68, '#8a8cff'], [0.82, '#3fd0ff'], [1.00, '#c4c8ff'],
  ],
  // ultramarine against warm gold (reprise)
  'grad-blue-gold': [
    [0.00, '#0c1a8c'], [0.24, '#1432d8'], [0.46, '#4d7cff'], [0.60, '#b8c8f0'], [0.74, '#f4e6b4'], [0.88, '#d8ae52'], [1.00, '#9a6a24'],
  ],
  // khaki gold → indigo → periwinkle (phoenix)
  'grad-phoenix': [
    [0.00, '#8c7a34'], [0.18, '#d8c66c'], [0.34, '#f6eeb8'], [0.52, '#7468e8'], [0.72, '#3024a8'], [0.88, '#5a66e0'], [1.00, '#a8b4ff'],
  ],
  // olive → rust → magenta → violet → azure → pale cyan (auroras-fan)
  'grad-aurora-fan': [
    [0.00, '#7c7840'], [0.18, '#b05c3c'], [0.36, '#a82c84'], [0.54, '#5c2cc8'], [0.74, '#2c84dc'], [0.90, '#7cd4f4'], [1.00, '#d0f4ff'],
  ],
  // hot magenta → teal → pale yellow → apricot (colourwheel)
  'grad-colourwheel': [
    [0.00, '#ff2c9c'], [0.20, '#b01c74'], [0.40, '#2ca89c'], [0.58, '#7ce8c8'], [0.76, '#fff4a4'], [0.90, '#ffb864'], [1.00, '#ff7c50'],
  ],
  // deep violet → royal blue → teal → mint white (alien-receiver)
  'grad-receiver': [
    [0.00, '#34108c'], [0.22, '#5c18a8'], [0.42, '#2c54d0'], [0.62, '#2cb4c0'], [0.82, '#b4fce4'], [1.00, '#ffffff'],
  ],
  // slate blue → lavender → cream → terracotta (aperture)
  'grad-aperture': [
    [0.00, '#3a4878'], [0.20, '#5c70b8'], [0.40, '#c0c4f0'], [0.56, '#f4e0c0'], [0.72, '#d08c54'], [0.88, '#a05030'], [1.00, '#7a3c24'],
  ],
  // steel blue against tan and cream (devilfish)
  'grad-devilfish': [
    [0.00, '#1c4c78'], [0.22, '#3c84b8'], [0.42, '#a8d0e8'], [0.58, '#f8f0d8'], [0.76, '#dcb468'], [0.90, '#a47430'], [1.00, '#8a5c1c'],
  ],
  // navy → cerulean → turquoise → khaki → rust (jet-stream)
  'grad-jet-stream': [
    [0.00, '#0c1890'], [0.20, '#1848c8'], [0.40, '#1cacd4'], [0.56, '#94f0e0'], [0.72, '#e8dc98'], [0.88, '#b8783c'], [1.00, '#96502a'],
  ],
  // pastel spectrum, ordered so neighbours harmonise (satin-ends)
  'grad-satin': [
    [0.00, '#f0e470'], [0.17, '#74dc9c'], [0.34, '#40b4e4'], [0.50, '#5c70f4'], [0.66, '#a450e4'], [0.83, '#f440a4'], [1.00, '#f49480'],
  ],
  // yellow → green → teal → blue → violet (strelitzia)
  'grad-strelitzia': [
    [0.00, '#f4e454'], [0.20, '#9ce05c'], [0.40, '#2cc09c'], [0.60, '#208cd4'], [0.80, '#3450d4'], [1.00, '#7440c4'],
  ],
  // midnight → azure → sky with lilac/pink tips (bad-hair-day)
  'grad-hair': [
    [0.00, '#081c80'], [0.24, '#0c3ca8'], [0.46, '#2c8ce4'], [0.66, '#84d4ff'], [0.84, '#d4a4ff'], [1.00, '#ff94d4'],
  ],
  // sky blue → white → sand (ariel)
  'grad-ariel': [
    [0.00, '#2c58c8'], [0.24, '#7cb0ff'], [0.46, '#e8f4ff'], [0.62, '#f4e4b0'], [0.82, '#c4a454'], [1.00, '#96803c'],
  ],
  // ember: black-red → orange → pale gold
  'grad-ember': [
    [0.00, '#6c0c02'], [0.24, '#a01404'], [0.48, '#f85c08'], [0.72, '#ffc044'], [0.90, '#fff0b0'], [1.00, '#ffffff'],
  ],
  // deep sea green → jade → pale lime
  'grad-jade': [
    [0.00, '#04503a'], [0.25, '#086c48'], [0.50, '#2cc088'], [0.72, '#a8f0c8'], [0.88, '#f0f4a8'], [1.00, '#ffffff'],
  ],
  // wine → rose → peach against teal
  'grad-rose-teal': [
    [0.00, '#7a0c44'], [0.20, '#b01c5c'], [0.40, '#f4709c'], [0.56, '#ffd4c4'], [0.72, '#74d8cc'], [0.88, '#1c8c94'], [1.00, '#0c5a74'],
  ],
  // violet dusk → magenta → amber
  'grad-dusk': [
    [0.00, '#2c1070'], [0.22, '#4c1c9c'], [0.44, '#b42cb0'], [0.64, '#f4607c'], [0.82, '#ffb454'], [1.00, '#fff4c0'],
  ],
};

export const GRADIENT_NAMES = Object.keys(GRADIENTS) as readonly string[];
const GRADIENT_NAME_SET = new Set(GRADIENT_NAMES);

// Returns true when `name` is a designed gradient palette.
export function isGradientName(name: string): boolean {
  return GRADIENT_NAME_SET.has(name);
}

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const _cache = new Map<string, Uint8Array>();

// Returns the 768-byte (256×RGB, sRGB-encoded) LUT for a gradient palette,
// built on first use and cached. Throws if `name` is not a known gradient.
export function getGradientBytes(name: string): Uint8Array {
  let bytes = _cache.get(name);
  if (bytes) return bytes;
  const stops = GRADIENTS[name];
  if (stops === undefined) throw new Error(`Unknown gradient palette: ${name}`);

  bytes = new Uint8Array(768);
  let seg = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (seg < stops.length - 2 && t > stops[seg + 1][0]) seg++;
    const [t0, h0] = stops[seg];
    const [t1, h1] = stops[seg + 1];
    const f  = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
    const c0 = hexToRgb(h0);
    const c1 = hexToRgb(h1);
    for (let k = 0; k < 3; k++) {
      bytes[i * 3 + k] = Math.round(c0[k] + (c1[k] - c0[k]) * f);
    }
  }
  _cache.set(name, bytes);
  return bytes;
}
