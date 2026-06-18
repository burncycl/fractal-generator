// Mandelbrot escape loop with continuous iteration + distance estimate.
// Requires: complex.glsl, escape.glsl (included before this in fractal.frag).
EscapeResult mandelbrot(vec2 c, int maxIter, float bailout2) {
    vec2 z  = vec2(0.0);
    vec2 dz = vec2(0.0);              // derivative wrt c
    bool escaped = false;
    int i = 0;
    for (; i < maxIter; i++) {
        dz = 2.0 * cmul(z, dz) + vec2(1.0, 0.0);
        z  = cmul(z, z) + c;
        if (cdot(z) > bailout2) { escaped = true; break; }
    }
    float r2 = cdot(z);
    float sIter = 0.0, de = 0.0;
    if (escaped) {
        sIter = float(i) - log2(log2(r2)) + 4.0;        // continuous escape
        float r = sqrt(r2);
        de = 0.5 * log(r) * r / max(length(dz), 1e-12); // distance estimate
    }
    return EscapeResult(sIter, r2, de, escaped);
}
