#version 300 es
precision highp float;

// Flame accumulation vertex shader.
// Each vertex is one chaos-game sample: (x, y, colorIndex).
// Additively rasterized as gl.POINTS into the float density histogram RT_accum.

layout(location = 0) in vec3 a_sample; // (x, y, colorIndex)

uniform vec2  uFlameCenter;   // IFS-space center to map to clip (0,0)
uniform float uFlameZoom;     // IFS→clip scale factor
uniform float uAspect;        // target width/height — keeps IFS pixels square
uniform float uFlameRotation; // view.rotation (radians)

out float v_colorIndex;

void main() {
    vec2 pos = (a_sample.xy - uFlameCenter) * uFlameZoom;
    // Rotation: forward map is the inverse of fractal.frag's screen→plane R(θ), so we
    // apply R(−θ) here (before the aspect divide) — a given view.rotation then turns the
    // flame the same visual direction as the escape-time path. No-op when rotation = 0.
    float cosR = cos(uFlameRotation);
    float sinR = sin(uFlameRotation);
    pos = vec2( cosR * pos.x + sinR * pos.y,
               -sinR * pos.x + cosR * pos.y);
    // Aspect correction (mirrors fractal.frag: ndc.x *= w/h). Without this the
    // square IFS domain is stretched horizontally on non-square targets (e.g. 16:9).
    pos.x /= uAspect;
    gl_Position  = vec4(pos, 0.0, 1.0);
    gl_PointSize = 1.0;
    v_colorIndex = a_sample.z;
}
