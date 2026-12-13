#version 300 es
precision highp float;
precision highp int;

// Uniforms must be declared before the includes that reference them (SwiftShader
// enforces declaration-before-use strictly).

// View uniforms
uniform vec2  uResolution;
uniform float uZoom;
uniform vec2  uCenter;
uniform float uRotation;
uniform vec2  uJitter;           // sub-pixel offset in pixels; (0,0) = pixel center
uniform sampler2D uPrevAccum;    // previous accumulated frame (unused when uBlendWeight >= 1.0)
uniform float uBlendWeight;      // 1.0 = overwrite; 1/(n+1) = running average for progressive AA

// Fractal uniforms
uniform int   uFractalType;   // 0 = mandelbrot, 1 = julia, 2 = burningShip
uniform int   uMaxIter;
uniform float uBailout2;      // bailout^2 (≥ 256^2 per spec)
uniform vec2  uJuliaConst;    // fractal.juliaConstant

// Coloring uniforms (Phase 3) — used by core/coloring.glsl
uniform int   uColorMode;        // 0 = smoothIter, 1 = distanceEstimate (decision #9b)
uniform vec3  uPalA;             // IQ cosine palette coefficients (decision #1)
uniform vec3  uPalB;
uniform vec3  uPalC;
uniform vec3  uPalD;
uniform float uGradientOffset;
uniform float uGradientScale;

// Boundary treatment + orbit shading (all neutral at 0.0 — existing presets take
// the exact code path they always did). Used by core/coloring.glsl.
uniform float uPaletteDisplay;   // 0 = palette values are linear light (original); 1 = they are sRGB
uniform float uPaletteMirror;    // 0 = palette index wraps (fract); 1 = it runs back and forth (seamless)
uniform float uEdgeWidth;        // boundary line half-width, in 1/1080ths of the image height; 0 = off
uniform float uHalo;             // brightness lift hugging the boundary; 0 = off
uniform float uStripeDensity;    // field-line count (stripe-average frequency); 0 = off
uniform float uStripeAmount;     // 0..1 strength of the field-line shading

// Animation / effects uniforms (Phase 7)
uniform float uTime;             // simTime seconds (interactive) or export.timeSample (export)
uniform float uWarp;             // domain-warp amount; 0 = no-op (golden stability)
uniform float uWarpFreq;         // spatial frequency of the warp pattern
uniform float uDrift;            // palette-drift rate: goff += uTime * uDrift
uniform float uGlow;             // emission multiplier on escaped-point luminance

// GradePass uniforms (uContrast, uBrightness, uGamma, uVignette, uGrain, uTonemap) live in grade.frag (Phase 4).

// Core fractal library — order matters (complex/escape before the iterators,
// iterators before coloring; palettes before coloring so cosPalette() is defined).
#include "core/complex.glsl"
#include "core/escape.glsl"
#include "core/mandelbrot.glsl"
#include "core/julia.glsl"
#include "core/burningShip.glsl"
#include "core/stripes.glsl"
#include "core/warp.glsl"
#include "palettes.glsl"
#include "core/coloring.glsl"

out vec4 fragColor;

void main() {
    // -----------------------------------------------------------------------
    // Screen → complex-plane coordinate mapping
    // -----------------------------------------------------------------------
    // NDC in [-1, 1]^2 with aspect-ratio correction along x.
    vec2 ndc = ((gl_FragCoord.xy + uJitter) / uResolution) * 2.0 - 1.0;
    ndc.x *= uResolution.x / uResolution.y;

    // Rotation around the origin.
    float cosR = cos(uRotation);
    float sinR = sin(uRotation);
    ndc = vec2(ndc.x * cosR - ndc.y * sinR,
               ndc.x * sinR + ndc.y * cosR);

    // Domain warp — displaces sample coordinate before fractal eval; no-op when uWarp=0.
    ndc = domainWarp(ndc, uWarp, uWarpFreq, uTime);

    // Scale by 1/zoom and translate to center.
    vec2 c = ndc / uZoom + uCenter;

    // -----------------------------------------------------------------------
    // Fractal evaluation — branch on type (all three supported; decision #7)
    // -----------------------------------------------------------------------
    // Presets that use the boundary / field-line shading run shadedOrbit (same
    // orbit, overflow-safe derivative, optional stripe average). Everything else
    // runs the original loops untouched, so older presets render exactly as before.
    bool edged   = uEdgeWidth > 0.0 || uHalo > 0.0;
    bool striped = uStripeDensity > 0.0 && uStripeAmount > 0.0;
    bool shaded  = (edged || striped) && uFractalType != 2;   // Burning Ship has no de
    float stripe = 0.5;
    EscapeResult res;
    if (shaded) {
        res = shadedOrbit(c, uFractalType == 1, uJuliaConst, uMaxIter, uBailout2,
                          striped ? uStripeDensity : 0.0, stripe);
    } else if (uFractalType == 1) {
        res = julia(c, uJuliaConst, uMaxIter, uBailout2);
    } else if (uFractalType == 2) {
        res = burningShip(c, uMaxIter, uBailout2);
    } else {
        res = mandelbrot(c, uMaxIter, uBailout2);
    }

    // -----------------------------------------------------------------------
    // Coloring — strictly branched on escaped (G1)
    // -----------------------------------------------------------------------
    vec3 col;
    if (!res.escaped) {
        col = interiorColor(res);    // interior: never feeds smoothIter/de
    } else {
        col = escapedColor(res);     // exterior: smoothIter / DE (IQ cosine palette)
        if (shaded) {
            if (striped) col = stripeShade(col, stripe);
            if (edged)   col = boundaryShade(col, res, 2.0 / uZoom, uResolution.y);
        }
        // Glow: emission multiplier — boosts escaped-point luminance into RT_scene (decision #2).
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col *= 1.0 + uGlow * lum;
    }

    // GradePass applies contrast/brightness/tonemap/gamma/vignette/grain.
    // PresentPass applies sRGB OETF — G5.

    // Progressive anti-aliasing: running average with previous accumulated frame.
    // Neutral when uBlendWeight >= 1.0 (single-sample / golden / drag path).
    if (uBlendWeight < 1.0) {
        vec3 prev = texelFetch(uPrevAccum, ivec2(gl_FragCoord.xy), 0).rgb;
        col = mix(prev, col, uBlendWeight);
    }

    fragColor = vec4(col, 1.0);
}
