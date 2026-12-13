// Coloring functions. G1: interior and escaped paths are strictly separated —
// smoothIter/de are NEVER read from an interior EscapeResult.
// cosPalette() is defined in palettes.glsl, included before this file.
// Palette uniforms (uPalA..uPalD, uColorMode, uGradientOffset, uGradientScale) are
// declared in fractal.frag so they are program-level globals here.

// DE_SCALE compresses thin DE filaments into a usable colour band.
const float DE_SCALE = 1.0;

vec3 interiorColor(EscapeResult res) {
    // Interior: solid dark indigo. res.smoothIter/de are invalid here (G1).
    return vec3(0.02, 0.02, 0.06);
}

// Palette index for a colour coordinate x.
// `fract` (the original) is only seamless for palettes whose cosine frequencies are
// whole numbers; the others (fire, ice, aurora, …) jump at every wrap, which draws
// a hard contour along an escape-count level set. Mirror mode runs the palette
// forward then back with a cosine ease, so it is continuous — and smooth — for
// every palette.
float paletteIndex(float x) {
    if (uPaletteMirror > 0.5) return 0.5 - 0.5 * cos(3.14159265359 * x);
    return fract(x);
}

// Palette lookup. With uPaletteDisplay the cosine values are read as display (sRGB)
// colours and linearised, so the picture shows the colours the palette swatch
// shows; without it (the original behaviour) they are taken as linear light, which
// after the display encode comes out lighter and less saturated.
vec3 paletteColor(float x) {
    vec3 c = cosPalette(paletteIndex(x), uPalA, uPalB, uPalC, uPalD);
    if (uPaletteDisplay > 0.5) c = pow(clamp(c, 0.0, 1.0), vec3(2.2));
    return c;
}

vec3 escapedColor(EscapeResult res) {
    // Palette drift: goff advances with simTime when animation.drift > 0 (B2/Phase 7).
    // uDrift = 0 keeps goff == uGradientOffset — no-op at golden-profile values.
    float goff = uGradientOffset + uTime * uDrift;

    // distanceEstimate mode, gated on res.de > 0.0 so Burning Ship (de==0) falls
    // back to smoothIter automatically — single uniform rule, no per-type branch (B1/decision #9b).
    if (uColorMode == 1 && res.de > 0.0) {
        float d = log(1.0 + res.de * DE_SCALE);
        return paletteColor(d * uGradientScale + goff);
    }

    // smoothIter — also the fallback when DE is unavailable (res.de == 0.0).
    return paletteColor(res.smoothIter * uGradientScale + goff);
}

// Field-line shading: `stripe` is the stripe average in [0, 1] (core/stripes.glsl).
// It modulates brightness around 1.0, so it draws fibres without shifting the palette.
vec3 stripeShade(vec3 col, float stripe) {
    float s = smoothstep(0.0, 1.0, stripe);
    return col * mix(1.0, 0.30 + 1.40 * s, uStripeAmount);
}

// Boundary treatment from the distance estimate.
//
// `uEdgeWidth` draws a clean outline of width `uEdgeWidth` in 1/1080ths of the image
// height (so preview and export match). Anti-aliasing is handled by progressive
// sub-pixel accumulation (live view) and supersampling (export), so the edge line
// needs no pixel-size floor and can stay a delicate hairline without swallowing fine
// filaments.
//   viewHeight = plane units spanned by the image height; lines = render-target height.
vec3 boundaryShade(vec3 col, EscapeResult res, float viewHeight, float lines) {
    float refPx = viewHeight / 1080.0;
    if (uHalo > 0.0) {
        // Glow that hugs the boundary and falls off over a few line-widths.
        float g = refPx * 6.0 / (res.de + refPx * 6.0);
        col *= 1.0 + uHalo * 3.0 * g * g;
    }
    if (uEdgeWidth > 0.0) {
        float w = uEdgeWidth * refPx;
        float cov = smoothstep(0.25 * w, 1.0 * w, res.de);
        col = mix(interiorColor(res), col, cov);
    }
    return col;
}
