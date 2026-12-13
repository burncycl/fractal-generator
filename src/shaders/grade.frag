#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

// Inputs
uniform sampler2D uScene;         // RT_scene (linear, full-SSAA res)
uniform sampler2D uBloom;         // RT_bloomB (or 1×1 black when bloom disabled)

// Grade parameters — all operate in linear space (G5: sRGB is PresentPass-only)
uniform float uBloomIntensity;
uniform float uContrast;          // multiplicative, neutral 1.0
uniform float uBrightness;        // multiplicative, neutral 1.0
uniform int   uTonemap;           // 0=aces, 1=reinhard, 2=none
uniform float uGamma;             // artistic trim, neutral 1.0 (NOT display encode — G5)
uniform float uHueShift;          // radians, neutral 0.0
uniform float uSaturation;        // neutral 1.0 (0 = greyscale)
uniform float uVignette;          // 0 = no darkening
uniform float uGrain;             // 0 = no noise
uniform float uSeed;              // preset.seed → deterministic grain per-pixel (G4)

// -----------------------------------------------------------------
// Tonemap operators (all operate in linear, before gamma/vignette/grain)
// -----------------------------------------------------------------
vec3 acesTonemap(vec3 x) {
    // Narkowicz 2015 ACES approximation
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 reinhardTonemap(vec3 x) {
    return x / (x + vec3(1.0));
}

// Hue rotation about the grey axis (Rodrigues), then saturation about Rec.709 luma.
vec3 hueSaturate(vec3 c, float angle, float sat) {
    const vec3 k = vec3(0.57735026919);
    float ca = cos(angle);
    float sa = sin(angle);
    c = c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(vec3(luma), c, sat);
}

// -----------------------------------------------------------------
// Grade pipeline (spec order, §Pipeline, Phase 4):
//   composite → contrast → brightness → tonemap → gamma → hue/saturation
//   → vignette → grain
// -----------------------------------------------------------------

// Grain hash — derived ONLY from uSeed + gl_FragCoord (G4: NOT time-dependent).
// grain=0 multiplies the result by 0 → exact no-op regardless of fragCoord.
float grainHash(vec2 p, float seed) {
    return fract(sin(dot(p + seed, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
    // 1. Composite: scene + bloom contribution
    vec3 rgb = texture(uScene, v_uv).rgb
             + texture(uBloom, v_uv).rgb * uBloomIntensity;

    // 2. Contrast (multiplicative, neutral 1.0)
    rgb = (rgb - 0.5) * uContrast + 0.5;

    // 3. Brightness (multiplicative, neutral 1.0)
    rgb *= uBrightness;

    // Clamp to valid range before tonemapping
    rgb = max(rgb, 0.0);

    // 4. Tonemap
    if (uTonemap == 0) {
        rgb = acesTonemap(rgb);
    } else if (uTonemap == 1) {
        rgb = reinhardTonemap(rgb);
    }
    // uTonemap == 2: none — pass through

    // 5. Artistic gamma trim (neutral 1.0 → identity; NOT sRGB encode — G5)
    rgb = pow(max(rgb, 0.0), vec3(1.0 / max(uGamma, 0.001)));

    // 5b. Hue / saturation trim. Skipped entirely at the neutral values so presets
    //     that do not use it render byte-identically to before it existed.
    if (uHueShift != 0.0 || uSaturation != 1.0) {
        rgb = clamp(hueSaturate(rgb, uHueShift, uSaturation), 0.0, 1.0);
    }

    // 6. Vignette — darkens edges; 0 = no effect
    vec2 uvC = v_uv - 0.5;
    float vig = 1.0 - clamp(dot(uvC, uvC) * uVignette * 4.0, 0.0, 1.0);
    rgb *= vig;

    // 7. Grain — seeded from uSeed + gl_FragCoord only; NOT animation-time-dependent (G4).
    float noise = (grainHash(gl_FragCoord.xy, uSeed) * 2.0 - 1.0) * uGrain;
    rgb = clamp(rgb + vec3(noise), 0.0, 1.0);

    fragColor = vec4(rgb, 1.0);
}
