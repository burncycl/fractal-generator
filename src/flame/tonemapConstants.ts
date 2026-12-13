// Tonemap constants shared by the renderer (FlameTonemapPass) and the generator's
// auto-exposure (flameAnalysis.ts). Pure data — no GL, no rng.

// Maps genome.brightness to the flam3 k1 factor: k1 = brightness * K1_SCALE, and
//   lum = k1 * ln(1 + density / samplesPerPixel)
// so an average-density pixel lands at lum = brightness * K1_SCALE * ln 2.
export const K1_SCALE = 0.25;

// Reference canvas the sample budget and exposure are calibrated for.
export const FLAME_REF_WIDTH  = 1920;
export const FLAME_REF_HEIGHT = 1080;
