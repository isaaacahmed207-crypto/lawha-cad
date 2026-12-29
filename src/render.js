// WebGL2 line/fill renderer: thick lines as instanced quads. Colours carry a "foreground" flag in the top byte.
const LV = `#version 300 es
in vec2 q; in vec4 s; in vec4 c; uniform vec2 ctr, res; uniform float k, w; uniform vec3 fg; out vec3 v;
void main(){ vec2 a=(s.xy-ctr)*k, b=(s.zw-ctr)*k, d=b-a; float l=length(d); vec2 u=l>1e-4?d/l:vec2(1.,0.); float ww=l<.6?max(w,2.2):w; vec2 n=vec2(-u.y,u.x); vec2 p=mix(a,b,q.x)+u*(q.x*2.-1.)*ww*.4+n*q.y*ww*.5; gl_Position=vec4(p/res*2.,0.,1.); v=c.a>0.002?fg:c.zyx; }`;
const TV = `#version 300 es
in vec2 p; in vec4 c; uniform vec2 ctr, res; uniform float k; uniform vec3 fg; out vec3 v; void main(){ gl_Position=vec4((p-ctr)*k/res*2.,0.,1.); v=c.a>0.002?fg:c.zyx; }`;
const F = `#version 300 es
precision mediump float; in vec3 v; uniform float al; out vec4 o; void main(){ o=vec4(v*al,al); }`;
export class Renderer {
  constructor(cv) { this.cv = cv; this.init(); cv.addEventListener('webglcontextlost', e => e.preventDefault()); cv.addEventListener('webglcontextrestored', () => { this.init(); if (this.last) this.load(...this.last); this.onrestore?.(); }); }
  init() {
    const g = this.g = this.cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true }); if (!g) throw new Error('المتصفح ده مش بيدعم WebGL2');
    const P = (vs, fs) => { const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]]) { const h = g.createShader(t); g.shaderSource(h, s); g.compileShader(h); if (!g.getShaderParameter(h, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(h)); g.attachShader(p, h); } g.linkProgram(p); const u = {}; for (const n of ['ctr', 'res', 'k', 'w', 'fg', 'al']) u[n] = g.getUniformLocation(p, n); return { p, u, a: n => g.getAttribLocation(p, n) }; };
    this.lp = P(LV, F); this.tp = P(TV, F); this.b = {}; for (const n of ['q', 's', 'sc', 't', 'tc']) this.b[n] = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, this.b.q); g.bufferData(g.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), g.STATIC_DRAW);
    const at = (p, n, b, sz, ty, nr, dv) => { const l = p.a(n); g.bindBuffer(g.ARRAY_BUFFER, b); g.enableVertexAttribArray(l); g.vertexAttribPointer(l, sz, ty, nr, 0, 0); g.vertexAttribDivisor(l, dv); };
    this.lv = g.createVertexArray(); g.bindVertexArray(this.lv); at(this.lp, 'q', this.b.q, 2, g.FLOAT, false, 0); at(this.lp, 's', this.b.s, 4, g.FLOAT, false, 1); at(this.lp, 'c', this.b.sc, 4, g.UNSIGNED_BYTE, true, 1);
    this.tv = g.createVertexArray(); g.bindVertexArray(this.tv); at(this.tp, 'p', this.b.t, 2, g.FLOAT, false, 0); at(this.tp, 'c', this.b.tc, 4, g.UNSIGNED_BYTE, true, 0); g.bindVertexArray(null); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); this.ns = this.nt = 0;
  }
  load(s, sc, t, tc) { const g = this.g; this.last = [s, sc, t, tc]; for (const [n, d] of [['s', s], ['sc', sc], ['t', t], ['tc', tc]]) { g.bindBuffer(g.ARRAY_BUFFER, this.b[n]); g.bufferData(g.ARRAY_BUFFER, d, g.STATIC_DRAW); } this.ns = sc.length; this.nt = tc.length; }
  draw(cx, cy, k, w, fg, clear) {
    const g = this.g, W = this.cv.width, H = this.cv.height; g.viewport(0, 0, W, H); if (clear) g.clearColor(...clear, 1); else g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    for (const [p, v, n, al] of [[this.tp, this.tv, this.nt, .85], [this.lp, this.lv, this.ns, 1]]) { if (!n) continue; g.useProgram(p.p); g.uniform2f(p.u.ctr, cx, cy); g.uniform2f(p.u.res, W, H); g.uniform1f(p.u.k, k); g.uniform3f(p.u.fg, ...fg); g.uniform1f(p.u.al, al); g.bindVertexArray(v); if (p === this.lp) { g.uniform1f(p.u.w, w); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n); } else g.drawArrays(g.TRIANGLES, 0, n); }
  }
}
