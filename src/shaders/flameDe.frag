#version 300 es
precision highp float;

// Flame density-estimation filter (flam3 estimator) — scatter semantics,
// evaluated as a gather. Smooths the raw histogram RT_accum → RT_accumDE.
//
// flam3's estimator *scatters* every histogram cell with a kernel whose width
// shrinks as that cell's own density grows:
//   r(q) = estimator_radius / d(q)^estimator_curve, clamped to [min, radius]
// so a converged filament (large d) is deposited almost unchanged while a lone
// sample (d ≈ 1) is spread over a wide disc.
//
// flame-v2 approximated this with a gather whose width came from the
// *destination* cell. That is wrong exactly where it matters: a dark pixel next
// to a bright filament has a wide kernel, so it averages the filament in and
// every sharp line grows a fat skirt. Here each neighbour q contributes with
// *its own* kernel, K((p − q) / r(q)) / norm(r(q)) — the scatter result,
// computed per destination pixel. Filaments stay hairline-sharp; only genuinely
// sparse cells are diffused.
//
// Fully deterministic (pure texelFetch math) — safe for golden-image tests.

uniform sampler2D uAccum;     // RT_accum: RGB = palette colour sum, A = density
uniform float uMaxRadius;     // estimator_radius (pixels)
uniform float uCurve;         // estimator_curve
uniform float uMinRadius;     // estimator_minimum (pixels)

in vec2 v_uv;
out vec4 fragColor;

const float HALF_PI = 1.5707963;

void main() {
    ivec2 ipos = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uAccum, 0);
    int   R    = int(ceil(uMaxRadius));
    vec4  sum  = vec4(0.0);

    for (int dy = -R; dy <= R; dy++) {
        for (int dx = -R; dx <= R; dx++) {
            ivec2 q = ipos + ivec2(dx, dy);
            if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;

            vec4  s = texelFetch(uAccum, q, 0);
            float d = s.a;
            if (d <= 0.0) continue;

            // Source cell's kernel radius. d < 1 only occurs for fractional
            // (already-filtered) inputs; treat it as the sparsest case.
            float r  = clamp(uMaxRadius * pow(max(d, 1.0), -uCurve), max(uMinRadius, 1e-3), uMaxRadius);
            float r2 = r * r;
            float d2 = float(dx * dx + dy * dy);
            if (d2 >= r2) {
                // Kernel narrower than one pixel keeps all of its mass at home.
                if (dx == 0 && dy == 0) sum += s;
                continue;
            }

            // Epanechnikov kernel, normalised so each source cell conserves its
            // mass: the lattice sum of (1 − d²/r²) is ≈ π r² / 2 (and 1 for r ≤ 1).
            float w = (1.0 - d2 / r2) / max(1.0, HALF_PI * r2);
            sum += s * w;
        }
    }

    fragColor = sum;
}
