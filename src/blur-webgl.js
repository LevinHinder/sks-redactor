// WebGL2 directional motion-blur ("smear") confined to a feathered ellipse.
// For each output pixel inside the ellipse we average samples along the smear
// direction (and a few perpendicular ones for softness), then blend the result
// into the original through a smoothstep feather. Pixels outside the ellipse take
// a single tap, so cost scales with the (small) face region, not the whole photo.

import { computeKernel } from './store.js';

const MAX_DIR = 160;  // max samples along the smear direction
const MAX_PERP = 40;  // max perpendicular samples (softness)

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_img;
uniform vec2  u_out;        // output size in px
uniform vec2  u_center;     // px
uniform vec2  u_radii;      // rx, ry (px)
uniform float u_angle;      // radians
uniform float u_len;        // total smear length (px)
uniform float u_spread;     // perpendicular spread (px)
uniform float u_feather;    // feather fraction (0..~0.9)
uniform int   u_nDir;
uniform int   u_nPerp;

void main() {
  // image-space pixel coords, y-down (matches the UI). v_uv.y=1 is the top row.
  vec2 px = vec2(v_uv.x * u_out.x, (1.0 - v_uv.y) * u_out.y);

  float ca = cos(u_angle), sa = sin(u_angle);
  vec2 dir  = vec2(ca, sa);
  vec2 perp = vec2(-sa, ca);

  // normalized elliptical distance in the rotated frame
  vec2 rel = px - u_center;
  float lx = dot(rel, dir);
  float ly = dot(rel, perp);
  float d = sqrt((lx * lx) / (u_radii.x * u_radii.x + 1e-3)
                + (ly * ly) / (u_radii.y * u_radii.y + 1e-3));

  float mask = 1.0 - smoothstep(1.0 - u_feather, 1.0, d);

  vec4 original = texture(u_img, vec2(v_uv.x, 1.0 - v_uv.y));
  if (mask <= 0.003) { outColor = original; return; }

  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  float nD = float(max(u_nDir, 1));
  float nP = float(max(u_nPerp, 1));

  for (int j = 0; j < ${MAX_PERP}; j++) {
    if (j >= u_nPerp) break;
    float tp = (nP > 1.0) ? (float(j) / (nP - 1.0) - 0.5) : 0.0;
    float wj = exp(-3.0 * (2.0 * tp) * (2.0 * tp)); // clean Gaussian falloff
    vec2 poff = perp * (tp * u_spread);
    for (int i = 0; i < ${MAX_DIR}; i++) {
      if (i >= u_nDir) break;
      float td = (nD > 1.0) ? (float(i) / (nD - 1.0) - 0.5) : 0.0;
      float w = wj * exp(-3.0 * (2.0 * td) * (2.0 * td));
      vec2 sp = px + dir * (td * u_len) + poff;
      vec2 uv = vec2(sp.x / u_out.x, sp.y / u_out.y);
      acc += texture(u_img, clamp(uv, 0.0, 1.0)).rgb * w;
      wsum += w;
    }
  }

  vec3 smeared = acc / max(wsum, 1e-4);
  outColor = vec4(mix(original.rgb, smeared, mask), 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('Shader compile failed: ' + log);
  }
  return sh;
}

export function createWebGLRenderer() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    premultipliedAlpha: false,
    preserveDrawingBuffer: true, // so we can drawImage() the result immediately
    antialias: false,
  });
  if (!gl) return null;

  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('Program link failed: ' + gl.getProgramInfoLog(program));
    }
  } catch (e) {
    console.warn('[blur-webgl]', e);
    return null;
  }

  gl.useProgram(program);

  // full-screen quad
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  for (const n of ['u_img','u_out','u_center','u_radii','u_angle','u_len','u_spread','u_feather','u_nDir','u_nPerp']) {
    U[n] = gl.getUniformLocation(program, n);
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  let imgW = 0, imgH = 0;
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);

  function setImage(bitmap) {
    imgW = bitmap.width;
    imgH = bitmap.height;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  }

  function render(outW, outH, blur) {
    outW = Math.max(1, Math.round(outW));
    outH = Math.max(1, Math.round(outH));
    if (canvas.width !== outW) canvas.width = outW;
    if (canvas.height !== outH) canvas.height = outH;

    const scale = outW / imgW;
    const k = computeKernel(blur, scale);

    const nDir = Math.min(MAX_DIR, Math.max(8, Math.round(k.L) + 1));   // ~1px steps -> no banding
    const nPerp = Math.min(MAX_PERP, Math.max(1, Math.round(k.S) + 1)); // ~1px steps

    gl.viewport(0, 0, outW, outH);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);

    gl.uniform1i(U.u_img, 0);
    gl.uniform2f(U.u_out, outW, outH);
    gl.uniform2f(U.u_center, k.cx, k.cy);
    gl.uniform2f(U.u_radii, k.rx, k.ry);
    gl.uniform1f(U.u_angle, k.angle);
    gl.uniform1f(U.u_len, k.L);
    gl.uniform1f(U.u_spread, k.S);
    gl.uniform1f(U.u_feather, k.featherFrac);
    gl.uniform1i(U.u_nDir, nDir);
    gl.uniform1i(U.u_nPerp, nPerp);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Self-test: some drivers create a WebGL2 context but render nothing/garbage
  // (transparent output -> the "checkerboard in the oval" symptom). Render a known
  // 2x2 texture as a pass-through and read it back; bail to the CPU path if wrong.
  try {
    const probe = new Uint8Array([200, 120, 40, 255, 200, 120, 40, 255, 200, 120, 40, 255, 200, 120, 40, 255]);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, probe);
    imgW = 2; imgH = 2;
    render(2, 2, { cx: 1, cy: 1, rx: 0.001, ry: 0.001, angle: 0, intensity: 0, softness: 0, feather: 0 });
    const out = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    imgW = 0; imgH = 0;
    if (out[3] !== 255 || (out[0] === 0 && out[1] === 0 && out[2] === 0)) {
      console.warn('[blur-webgl] self-test failed; using CPU renderer', Array.from(out));
      return null;
    }
  } catch (e) {
    console.warn('[blur-webgl] self-test error; using CPU renderer', e);
    return null;
  }

  return { canvas, setImage, render, isWebGL: true, maxSize };
}
