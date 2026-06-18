// Domain warp — displaces the sample coordinate before fractal evaluation.
// warpAmount = 0.0 is an exact no-op (returns uv unchanged — golden stability).
// uTime drives the animation; warpFreq controls spatial frequency.
vec2 domainWarp(vec2 uv, float warpAmount, float warpFreq, float t) {
    if (warpAmount == 0.0) return uv;
    return uv + warpAmount * vec2(sin(uv.y * warpFreq + t), cos(uv.x * warpFreq - t));
}
