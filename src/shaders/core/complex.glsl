// Complex-number helpers. Included by every fractal core that needs them.
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
float cdot(vec2 z) { return dot(z, z); }
