// mulberry32 — 32-bit seeded PRNG (Tommy Ettinger).
// Returns a closure; each call advances the state and returns a float in [0, 1).
// The `>>> 0` keeps `s` in unsigned 32-bit range on every iteration.
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}
