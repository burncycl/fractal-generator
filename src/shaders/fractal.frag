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
#include "core/warp.glsl"
#include "palettes.glsl"
#include "core/coloring.glsl"

out vec4 fragColor;

void main() {
    // -----------------------------------------------------------------------
    // Screen → complex-plane coordinate mapping
    // -----------------------------------------------------------------------
    // NDC in [-1, 1]^2 with aspect-ratio correction along x.
    vec2 ndc = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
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
    EscapeResult res;
    if (uFractalType == 1) {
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
        // Glow: emission multiplier — boosts escaped-point luminance into RT_scene (decision #2).
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col *= 1.0 + uGlow * lum;
    }

    // GradePass applies contrast/brightness/tonemap/gamma/vignette/grain.
    // PresentPass applies sRGB OETF — G5.

    fragColor = vec4(col, 1.0);
}
