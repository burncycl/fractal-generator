// IQ cosine palette function. Palette (a,b,c,d) arrive as vec3 uniforms — no hardcoded
// palette table here (decision #1). Included in fractal.frag before coloring.glsl.
vec3 cosPalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
    return a + b * cos(6.28318530718 * (c * t + d));
}
