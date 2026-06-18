#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

// RT_graded (linear; sized at W*ssaa × H*ssaa).
uniform sampler2D uGraded;

// SSAA downsample factor (graded resolution / output resolution), ≥ 1.
// When > 1, PresentPass explicitly box-averages an uSsaa×uSsaa block of texels
// at their exact centres — this is correct for ANY factor (not just 2×) and does
// NOT rely on hardware bilinear, so it still antialiases when the graded RT uses
// a NEAREST filter (rgba32f without OES_texture_float_linear).
uniform int  uSsaa;
uniform vec2 uTexel;   // 1.0 / graded resolution (x, y)

// -----------------------------------------------------------------
// sRGB OETF — the ONLY display-gamma encode in the pipeline (G5).
// Applied per-channel: linearise < 0.0031308 uses linear segment.
// -----------------------------------------------------------------
vec3 linearToSRGB(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    vec3 lo = 12.92 * c;
    vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - vec3(0.055);
    return mix(lo, hi, vec3(greaterThanEqual(c, vec3(0.0031308))));
}

void main() {
    vec3 col;
    if (uSsaa <= 1) {
        // No supersampling (or upscale during drag preview): single tap; the
        // hardware filter handles any up-/equal scaling. Byte-identical to the
        // pre-box-average behaviour, so golden references (rendered at ssaa=1)
        // remain valid.
        col = texture(uGraded, v_uv).rgb;
    } else {
        // Box average over the uSsaa×uSsaa source block this output texel covers.
        // The block footprint in graded-uv space is uSsaa*uTexel; centre it on v_uv
        // and sample each sub-texel centre.
        float n = float(uSsaa);
        vec2 base = v_uv - (n - 1.0) * 0.5 * uTexel;
        vec3 acc = vec3(0.0);
        for (int j = 0; j < uSsaa; j++) {
            for (int i = 0; i < uSsaa; i++) {
                acc += texture(uGraded, base + vec2(float(i), float(j)) * uTexel).rgb;
            }
        }
        col = acc / (n * n);
    }
    fragColor = vec4(linearToSRGB(col), 1.0);
}
