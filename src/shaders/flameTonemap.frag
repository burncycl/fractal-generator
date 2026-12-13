#version 300 es
precision highp float;

// Flame log-density tonemap (flam3 rect.c, adapted): RT_accum(DE) → RT_scene.
//
// Absolute log scale in samples-per-pixel — NOT normalised to the global max
// density (flame-v1 did that and nothing ever reached white).
//
//   d    = accumulated hit count (density), after density estimation
//   lum  = k1 * log(1 + d * k2)     k1 ∝ brightness, k2 = 1 / samplesPerPixel
//   L    = gamma(lum)               display-referred brightness factor
//   out  = palette colour × L       (vibrancy 1; see below)
//
// Display-referred, like flam3 (flame-v3): flam3 multiplies an sRGB palette
// colour by L and writes the result straight to the display, so `gamma` shapes
// the *displayed* density ramp. RT_scene is linear and PresentPass applies the
// sRGB encode, so L is converted to a linear-light factor (L^2.2) here; the
// displayed result is then palette_sRGB × L, exactly flam3's. (flame-v2 skipped
// this and the sRGB encode stacked a second gamma on top of `gamma` — the
// density ramp went flat and milky.)
//
// vibrancy = 1 (flam3 default): gamma applies to the luminance only, so the
// palette hue/saturation survives into the highlights. vibrancy = 0: gamma is
// applied per channel, washing colours toward pastel.
//
// Highlights: where palette × L exceeds 1, the colour is scaled back so its
// largest channel is exactly 1 and desaturated toward white by the amount of
// overflow (flam3 highlight_power). Bright filament cores turn white-hot
// through their own hue instead of clipping channel-by-channel to a wrong one.

uniform sampler2D uAccum;    // RGB = linear palette colour sum, A = density

uniform float uK1;           // brightness * K1_SCALE (FlameTonemapPass)
uniform float uK2;           // 1 / samples-per-pixel
uniform float uGamma;
uniform float uGammaThreshold;
uniform float uVibrancy;
uniform float uHighlightPower;
uniform float uWarp;         // 0 = exact no-op (golden stability)
uniform float uWarpFreq;
uniform float uTime;

#include "core/warp.glsl"

in vec2 v_uv;
out vec4 fragColor;

const float DISPLAY_GAMMA = 2.2;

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

// Manual bilinear sample from nearest-filtered float RT_accum so domain warp
// stays silky smooth without needing OES_texture_float_linear.
vec4 sampleBilinear(sampler2D tex, vec2 uv) {
    vec2 sz = vec2(textureSize(tex, 0));
    vec2 fc = clamp(uv, vec2(0.0), vec2(1.0)) * sz - 0.5;
    ivec2 i0 = ivec2(floor(fc));
    vec2  f  = fract(fc);
    ivec2 mx = ivec2(sz) - 1;
    ivec2 p00 = clamp(i0,                ivec2(0), mx);
    ivec2 p10 = clamp(i0 + ivec2(1, 0),  ivec2(0), mx);
    ivec2 p01 = clamp(i0 + ivec2(0, 1),  ivec2(0), mx);
    ivec2 p11 = clamp(i0 + ivec2(1, 1),  ivec2(0), mx);
    vec4 c00 = texelFetch(tex, p00, 0);
    vec4 c10 = texelFetch(tex, p10, 0);
    vec4 c01 = texelFetch(tex, p01, 0);
    vec4 c11 = texelFetch(tex, p11, 0);
    return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
}

void main() {
    vec4 texel;
    if (uWarp > 0.0) {
        vec2 p = v_uv * 2.0 - 1.0;
        p = domainWarp(p, uWarp * 0.35, uWarpFreq, uTime);
        texel = sampleBilinear(uAccum, p * 0.5 + 0.5);
    } else {
        texel = texture(uAccum, v_uv);
    }
    float d     = max(texel.a, 0.0);
    if (d <= 0.0) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    float lum = uK1 * log(1.0 + d * uK2);
    vec3  avg = max(texel.rgb / d, vec3(0.0));   // mean linear palette colour

    // vibrancy = 1 path: display factor on luminance, converted to linear light.
    float L     = gammaMap(lum);
    vec3  byLum = avg * pow(L, DISPLAY_GAMMA);

    // vibrancy = 0 path: gamma per channel, in display space, back to linear.
    vec3  avgDisp = pow(avg, vec3(1.0 / DISPLAY_GAMMA));
    vec3  byChan  = pow(vec3(gammaMap(avgDisp.r * lum),
                             gammaMap(avgDisp.g * lum),
                             gammaMap(avgDisp.b * lum)), vec3(DISPLAY_GAMMA));

    vec3 color = mix(byChan, byLum, clamp(uVibrancy, 0.0, 1.0));

    // Hue-preserving highlight roll-off (flam3 highlight_power).
    float m = max(color.r, max(color.g, color.b));
    if (m > 1.0) {
        vec3  hue = color / m;                                     // max channel = 1
        float sat = pow(1.0 / m, max(uHighlightPower, 0.0) / DISPLAY_GAMMA);
        color = mix(vec3(1.0), hue, sat);
    }

    fragColor = vec4(max(color, vec3(0.0)), 1.0);
}
