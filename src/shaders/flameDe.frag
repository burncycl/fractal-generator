#version 300 es
precision highp float;

// Flame density-estimation filter (flam3 estimator, gather form).
// Smooths the raw histogram RT_accum → RT_accumDE before tonemapping.
//
// flam3's estimator scatters each histogram cell with a kernel whose width
// shrinks as density grows:
//   r = estimator_radius / d^estimator_curve, clamped to [estimator_min, estimator_radius]
// This gather approximation computes the kernel width from the *destination*
// cell's density and takes an Epanechnikov-weighted average of the neighborhood.
// Low-density cells (speckle, membrane edges) get wide smoothing; dense cores
// keep r < 0.5 and pass through untouched — detail is preserved where the
// histogram has converged, noise is diffused where it hasn't.
//
// Fully deterministic (pure texelFetch math) — safe for golden-image tests.

uniform sampler2D uAccum;     // RT_accum: RGB = palette colour sum, A = density
uniform float uMaxRadius;     // estimator_radius (pixels)
uniform float uCurve;         // estimator_curve
uniform float uMinRadius;     // estimator_minimum (pixels)

in vec2 v_uv;
out vec4 fragColor;

void main() {
    ivec2 ipos   = ivec2(gl_FragCoord.xy);
    vec4  center = texelFetch(uAccum, ipos, 0);
    float d      = max(center.a, 0.0);

    float r = uMaxRadius / pow(max(d, 1.0), uCurve);
    r = clamp(r, uMinRadius, uMaxRadius);

    // Kernel narrower than one pixel → pass through (dense, converged cell).
    if (r < 0.5) {
        fragColor = center;
        return;
    }

    ivec2 size  = textureSize(uAccum, 0);
    int   R     = int(ceil(r));
    float invR2 = 1.0 / (r * r);
    vec4  sum   = vec4(0.0);
    float wsum  = 0.0;

    for (int dy = -R; dy <= R; dy++) {
        for (int dx = -R; dx <= R; dx++) {
            float dist2 = float(dx * dx + dy * dy) * invR2;
            if (dist2 > 1.0) continue;
            float w = 1.0 - dist2;  // Epanechnikov kernel
            ivec2 p = clamp(ipos + ivec2(dx, dy), ivec2(0), size - ivec2(1));
            sum  += texelFetch(uAccum, p, 0) * w;
            wsum += w;
        }
    }

    fragColor = sum / max(wsum, 1e-6);
}
