#version 300 es

// Fullscreen quad generated from gl_VertexID — no VBO needed.
// Draw with gl.drawArrays(TRIANGLE_STRIP, 0, 4).
//
// ID layout (triangle strip → two triangles covering [-1,1]²):
//   0 = BL(-1,-1)   1 = BR(1,-1)   2 = TL(-1,1)   3 = TR(1,1)
// x = (ID & 1) → {0,1} → {-1,+1};   y = (ID >> 1) → {0,1} → {-1,+1}

out vec2 v_uv;

void main() {
    vec2 pos = vec2(
        float((gl_VertexID & 1) != 0) * 2.0 - 1.0,
        float((gl_VertexID >> 1) != 0) * 2.0 - 1.0
    );
    v_uv = pos * 0.5 + 0.5;   // [0,1]² with (0,0) at bottom-left
    gl_Position = vec4(pos, 0.0, 1.0);
}
