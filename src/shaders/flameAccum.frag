#version 300 es
precision highp float;

// Flame accumulation fragment shader.
// Writes palette(colorIndex) → RGB, 1.0 → A (density counter).
// Called with blendFunc(ONE, ONE) so each fragment additively accumulates
// into the float histogram RT_accum (rgba32f or rgba16f).
//
// The palette is a 256×1 sRGB LUT texture (uPalette), linearised by the GPU on
// sampling. FlamePass builds it for any flame palette family — IQ-cosine (baked),
// Apophysis cmap, or designed gradient — so all share one sampling path
// (see src/flame/flamePalettes.ts).

uniform sampler2D uPalette; // 256×1 RGB gradient (colorIndex → RGB)

in float v_colorIndex;

out vec4 fragColor;

void main() {
    vec3 rgb = texture(uPalette, vec2(clamp(v_colorIndex, 0.0, 1.0), 0.5)).rgb;
    fragColor = vec4(rgb, 1.0); // RGB = palette color; A = hit density (1 per sample)
}
