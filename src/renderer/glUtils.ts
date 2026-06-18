// Shared WebGL2 helpers used by all passes.
// uploadUniforms uses getActiveUniform to dispatch the correct uniform setter —
// the caller doesn't need to know which setter matches each uniform name.

export type UniformValues = Record<string, number | readonly number[]>;

export function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('gl.createShader returned null');
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown';
    gl.deleteShader(shader);
    throw new Error(`Shader compile error:\n${log}`);
  }
  return shader;
}

export function compileProgram(
  gl: WebGL2RenderingContext,
  vert: string,
  frag: string,
): WebGLProgram {
  const vs   = compileShader(gl, gl.VERTEX_SHADER,   vert);
  const fs   = compileShader(gl, gl.FRAGMENT_SHADER, frag);
  const prog = gl.createProgram();
  if (!prog) throw new Error('gl.createProgram returned null');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown';
    gl.deleteProgram(prog);
    throw new Error(`Program link error:\n${log}`);
  }
  return prog;
}

export function uploadUniforms(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  values: UniformValues,
): void {
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    // Array uniforms have a "[0]" suffix in their active name; strip it for lookup.
    const name = info.name.replace(/\[0\]$/, '');
    const val  = values[name];
    if (val === undefined) continue;
    const loc = gl.getUniformLocation(program, name);
    if (loc === null) continue;

    switch (info.type) {
      case gl.FLOAT:      gl.uniform1f(loc,  val as number); break;
      case gl.FLOAT_VEC2: gl.uniform2fv(loc, val as Iterable<number>); break;
      case gl.FLOAT_VEC3: gl.uniform3fv(loc, val as Iterable<number>); break;
      case gl.FLOAT_VEC4: gl.uniform4fv(loc, val as Iterable<number>); break;
      case gl.INT:
      case gl.BOOL:       gl.uniform1i(loc,  val as number); break;
      case gl.INT_VEC2:   gl.uniform2iv(loc, val as Iterable<number>); break;
      case gl.INT_VEC3:   gl.uniform3iv(loc, val as Iterable<number>); break;
      case gl.SAMPLER_2D:
      case gl.SAMPLER_CUBE:
        gl.uniform1i(loc, val as number); break;
      default:
        throw new Error(`uploadUniforms: unhandled uniform type 0x${info.type.toString(16)} for "${name}"`);
    }
  }
}

// Create an empty VAO for fullscreen-quad passes (no vertex attributes needed).
export function createQuadVAO(gl: WebGL2RenderingContext): WebGLVertexArrayObject {
  const vao = gl.createVertexArray();
  if (!vao) throw new Error('gl.createVertexArray returned null');
  return vao;
}
