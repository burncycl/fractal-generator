// Escape loop for the boundary / field-line shading (uEdgeWidth, uHalo, uStripe*).
// Requires: complex.glsl, escape.glsl. Mandelbrot and Julia only (holomorphic).
//
// Same orbit as mandelbrot() / julia(), with two additions those do not need:
//
// 1. An overflow-safe derivative. |dz| grows exponentially with the escape count,
//    so next to the set it overflows a 32-bit float (inf, then inf − inf = NaN)
//    and the distance estimate becomes garbage that differs between GPUs. Once
//    |dz| passes DZ_LIMIT the point is closer to the set than any pixel this
//    renderer can resolve, so the derivative is frozen and de reports 0.
//
// 2. The stripe average (when density > 0): the mean of 0.5 + 0.5·sin(density ·
//    arg z_n) along the orbit, interpolated across the escape iteration with the
//    fraction that makes smoothIter continuous — so it has no iteration seams.
const float DZ_LIMIT = 1e18;

EscapeResult shadedOrbit(vec2 p, bool isJulia, vec2 k, int maxIter, float bailout2,
                         float density, out float stripe) {
    vec2 z  = isJulia ? p : vec2(0.0);
    vec2 c  = isJulia ? k : p;
    vec2 dz = isJulia ? vec2(1.0, 0.0) : vec2(0.0);
    float add = isJulia ? 0.0 : 1.0;
    // Main cardioid and period-2 disc in closed form: a third of a coastline view is
    // interior, and it would otherwise cost the full iteration budget per pixel.
    if (!isJulia) {
        float xm = p.x - 0.25;
        float q = xm * xm + p.y * p.y;
        float xp = p.x + 1.0;
        if (q * (q + xm) <= 0.25 * p.y * p.y || xp * xp + p.y * p.y <= 0.0625) {
            stripe = 0.5;
            return EscapeResult(0.0, 0.0, 0.0, false);
        }
    }
    bool escaped = false;
    bool dzBig = false;
    bool stripes = density > 0.0;
    float sum = 0.0, last = 0.0;
    int i = 0;
    for (; i < maxIter; i++) {
        if (!dzBig) {
            dz = 2.0 * cmul(z, dz) + vec2(add, 0.0);
            if (abs(dz.x) + abs(dz.y) > DZ_LIMIT) dzBig = true;
        }
        z = cmul(z, z) + c;
        if (stripes) {
            last = 0.5 + 0.5 * sin(density * atan(z.y, z.x));
            sum += last;
        }
        if (cdot(z) > bailout2) { escaped = true; break; }
    }
    float r2 = cdot(z);
    float sIter = 0.0, de = 0.0;
    stripe = 0.5;
    if (escaped) {
        float ll = log2(log2(r2));
        sIter = float(i) - ll + 4.0;
        float r = sqrt(r2);
        de = dzBig ? 0.0 : 0.5 * log(r) * r / max(length(dz), 1e-12);
        if (stripes) {
            float n = float(i) + 1.0;                    // terms in `sum`
            float avg  = sum / n;
            float prev = n > 1.0 ? (sum - last) / (n - 1.0) : avg;
            float f = clamp(5.0 - ll, 0.0, 1.0);         // 1 = barely escaped, 0 = far past bailout
            stripe = mix(prev, avg, f);
        }
    }
    return EscapeResult(sIter, r2, de, escaped);
}
