// Julia set escape loop with real distance estimate (B1).
// Julia is holomorphic so tracking dz/dz0 gives a valid DE.
// Requires: complex.glsl, escape.glsl (included before this in fractal.frag).
EscapeResult julia(vec2 zp, vec2 k, int maxIter, float bailout2) {
    vec2 z  = zp;
    vec2 dz = vec2(1.0, 0.0);              // d z_n / d z_0
    bool escaped = false;
    int i = 0;
    for (; i < maxIter; i++) {
        dz = 2.0 * cmul(z, dz);            // derivative recurrence for z_{n+1} = z_n^2 + k
        z  = cmul(z, z) + k;
        if (cdot(z) > bailout2) { escaped = true; break; }
    }
    float r2 = cdot(z);
    float sIter = 0.0, de = 0.0;
    if (escaped) {
        sIter = float(i) - log2(log2(r2)) + 4.0;            // continuous escape
        float r = sqrt(r2);
        de = 0.5 * log(r) * r / max(length(dz), 1e-12);     // distance estimate (valid: escaped only)
    }
    return EscapeResult(sIter, r2, de, escaped);
}
