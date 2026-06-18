// Burning Ship escape loop. Non-holomorphic (abs() breaks the derivative) so
// de = 0.0 by design. coloring.glsl falls back to smoothIter when de == 0 (B1/decision #9b).
// Fully renderable; hidden from the MVP UI dropdown (decision #7).
// Requires: complex.glsl, escape.glsl (included before this in fractal.frag).
EscapeResult burningShip(vec2 c, int maxIter, float bailout2) {
    vec2 z = vec2(0.0);
    bool escaped = false;
    int i = 0;
    for (; i < maxIter; i++) {
        z = vec2(abs(z.x), abs(z.y));
        z = cmul(z, z) + c;
        if (cdot(z) > bailout2) { escaped = true; break; }
    }
    float r2 = cdot(z);
    float sIter = escaped ? (float(i) - log2(log2(r2)) + 4.0) : 0.0;
    return EscapeResult(sIter, r2, 0.0, escaped);
}
