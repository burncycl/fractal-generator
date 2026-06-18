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

vec3 escapedColor(EscapeResult res) {
    // Palette drift: goff advances with simTime when animation.drift > 0 (B2/Phase 7).
    // uDrift = 0 keeps goff == uGradientOffset — no-op at golden-profile values.
    float goff = uGradientOffset + uTime * uDrift;

    // distanceEstimate mode, gated on res.de > 0.0 so Burning Ship (de==0) falls
    // back to smoothIter automatically — single uniform rule, no per-type branch (B1/decision #9b).
    if (uColorMode == 1 && res.de > 0.0) {
        float d = log(1.0 + res.de * DE_SCALE);
        return cosPalette(fract(d * uGradientScale + goff), uPalA, uPalB, uPalC, uPalD);
    }

    // smoothIter — also the fallback when DE is unavailable (res.de == 0.0).
    return cosPalette(fract(res.smoothIter * uGradientScale + goff), uPalA, uPalB, uPalC, uPalD);
}
