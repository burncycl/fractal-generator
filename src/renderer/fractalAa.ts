// Deterministic sub-pixel jitter sequence for progressive escape-time anti-aliasing.
//
// Sample 0 is exact pixel center (0, 0) so frame 0 matches single-sample rendering.
// Samples 1..15 use a Halton(2, 3) low-discrepancy sequence centered in [-0.5, 0.5]^2,
// so every prefix (4, 8, 12, 16 frames) is well-stratified across the pixel.

export const FRACTAL_AA_SAMPLES = 16;

function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

export const FRACTAL_AA_JITTER: readonly (readonly [number, number])[] = Array.from(
  { length: FRACTAL_AA_SAMPLES },
  (_, k): readonly [number, number] =>
    k === 0 ? [0, 0] : [halton(k, 2) - 0.5, halton(k, 3) - 0.5],
);
