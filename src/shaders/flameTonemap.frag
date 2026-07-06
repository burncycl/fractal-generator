#version 300 es
precision highp float;

// Flame log-density tonemap (flam3 rect.c, adapted): RT_accum(DE) → RT_scene.
//
// flame-v2: absolute log scale in samples-per-pixel — NOT normalised to the
// global max density. Max-normalisation (flame-v1) guaranteed nothing ever
// reached white, producing a flat, dim image; flam3's absolute scale lets
// dense filament cores clip to white while midtones keep palette colour,
// which is the reference look.
//
//   d    = accumulated hit count (density), after optional density estimation
//   lum  = k1 * log(1 + d * k2)     k1 ∝ brightness, k2 = 1 / samplesPerPixel
//   g    = gamma(lum)               (linear segment below gammaThreshold)
//   out  = mix(perChannelGamma(avg·lum), avg·g, vibrancy)
//
// vibrancy = 1 (flam3 default): gamma applies to the luminance only, so the
// palette hue/saturation survives into the highlights. vibrancy = 0: gamma is
// applied per channel, washing colours toward pastel.

uniform sampler2D uAccum;    // RGB = palette colour sum, A = density

uniform float uK1;           // brightness * K1_SCALE (FlameTonemapPass)
uniform float uK2;           // 1 / samples-per-pixel
uniform float uGamma;
uniform float uGammaThreshold;
uniform float uVibrancy;

in vec2 v_uv;
out vec4 fragColor;

// Gamma with a linear segment below the threshold (flam3 flam3_calc_alpha):
// avoids amplifying the dark-tail noise that pure pow() would boost.
float gammaMap(float x) {
    float invGamma = 1.0 / max(uGamma, 0.1);
    float thr      = max(uGammaThreshold, 1e-5);
    if (x < thr) {
        return x * pow(thr, invGamma - 1.0);
    }
    return pow(x, invGamma);
}

void main() {
    vec4  texel = texture(uAccum, v_uv);
    float d     = max(texel.a, 0.0);
    if (d <= 0.0) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    float lum = uK1 * log(1.0 + d * uK2);
    vec3  avg = texel.rgb / d;              // average palette colour per sample

    float g      = gammaMap(lum);
    vec3  byLum  = avg * g;
    vec3  byChan = vec3(gammaMap(avg.r * lum),
                        gammaMap(avg.g * lum),
                        gammaMap(avg.b * lum));
    vec3  color  = mix(byChan, byLum, clamp(uVibrancy, 0.0, 1.0));

    // No upper clamp: RT_scene is float — values > 1 feed the bloom prefilter
    // (glow around clipped cores) and are tone-mapped by GradePass.
    fragColor = vec4(max(color, vec3(0.0)), 1.0);
}
