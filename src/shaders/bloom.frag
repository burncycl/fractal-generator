#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

// Input texture for both modes.
uniform sampler2D uBloom;

// Mode 0 — bright-pass prefilter; mode 1 — separable Gaussian blur.
uniform int   uBloomMode;

// Prefilter uniforms (mode 0)
uniform float uBloomThreshold;

// Blur uniforms (mode 1)
// uBlurDir = [1/width, 0] for horizontal, [0, 1/height] for vertical.
uniform vec2  uBlurDir;

// -----------------------------------------------------------------
// Mode 0 — luminance-weighted bright-pass extraction
// -----------------------------------------------------------------
vec4 prefilter() {
    vec3 col = texture(uBloom, v_uv).rgb;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    // Smoothly scale colour so only lum > threshold survives.
    float brightness = max(lum - uBloomThreshold, 0.0) / max(lum, 0.001);
    return vec4(col * brightness, 1.0);
}

// -----------------------------------------------------------------
// Mode 1 — separable 9-tap Gaussian (4 taps each side + centre)
// Weights: binomial approximation normalised to 1.0.
// -----------------------------------------------------------------
vec4 gaussianBlur() {
    // Half-kernel weights for offsets 0..4 (centre to edge).
    // Sum = w[0] + 2*(w[1]+w[2]+w[3]+w[4]) ≈ 1.0
    const float w[5] = float[5](0.22702703, 0.19459459, 0.12162162, 0.05405405, 0.01621622);

    vec3 result = texture(uBloom, v_uv).rgb * w[0];
    for (int i = 1; i < 5; i++) {
        vec2 off = uBlurDir * float(i);
        result += texture(uBloom, v_uv + off).rgb * w[i];
        result += texture(uBloom, v_uv - off).rgb * w[i];
    }
    return vec4(result, 1.0);
}

void main() {
    if (uBloomMode == 0) {
        fragColor = prefilter();
    } else {
        fragColor = gaussianBlur();
    }
}
