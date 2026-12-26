/* WebGL2로 직접 그리는 3차원 보기. 동굴 벽은 "빈칸 쪽에서만 보이는 면"이라 바깥에서 보면 속이 저절로 들여다보인다. */
(function () {
'use strict';
const E = globalThis.CaveEngine;
const M4 = {
  mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3]; return o; },
  persp(f, asp, n, fr) { const t = 1 / Math.tan(f / 2), o = new Float32Array(16); o[0] = t/asp; o[5] = t; o[10] = (fr+n)/(n-fr); o[11] = -1; o[14] = 2*fr*n/(n-fr); return o; },
  look(e, c) { const n = (v) => { const l = Math.hypot(...v) || 1; return v.map(x => x/l); }, x3 = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
    const z = n([e[0]-c[0], e[1]-c[1], e[2]-c[2]]), x = n(x3([0,1,0], z)), y = x3(z, x), d = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    return new Float32Array([x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -d(x,e),-d(y,e),-d(z,e),1]); }
};
const COMMON = `#version 300 es
precision highp float; precision highp int;
uniform mat4 uVP; uniform vec3 uEye; uniform float uT, uSteps, uFar, uBand, uCut, uDim, uTime, uFogA, uFogB;
`;
const WALL_VS = COMMON + `
layout(location=0) in uvec4 aCell; layout(location=1) in uint aAO; layout(location=2) in vec2 aLit;
uniform int uPass; // 0 안쪽 벽, 1 앞을 가리는 벽, 2 땅 겉면
flat out vec3 vN; flat out uint vMat; flat out float vLit; flat out float vFar; flat out float vWet; flat out float vRnd; out float vAO; out vec3 vP;
void main(){
  int d = int(aCell.w & 7u), ax = d >> 1; float sg = (d & 1) == 0 ? 1. : -1.;
  bool sky = (aCell.w & 128u) != 0u;
  vec3 A = vec3(ax==0, ax==1, ax==2), T = vec3(ax==2, ax==0, ax==1), B = vec3(ax==1, ax==2, ax==0);
  vec3 c = vec3(aCell.xyz) + .5 + A * sg * .5, n = -A * sg;
  float u = float(gl_VertexID & 1), v = float(gl_VertexID >> 1);
  vP = c + T * (u - .5) + B * (v - .5); vN = n;
  bool face = dot(n, uEye - c) > 0.;
  bool ok = uPass == 2 ? (sky && face) : (!sky && (uPass == 0 ? face : !face));
  if (float(aCell.y) > uCut) ok = false;
  vMat = (aCell.w >> 3) & 15u; vWet = float((aCell.w >> 8) & 3u); vLit = aLit.x; vFar = aLit.y;
  vAO = float((aAO >> uint(gl_VertexID * 2)) & 3u) / 3.;
  vRnd = float((aAO >> 8) & 255u) / 255.;
  gl_Position = ok ? uVP * vec4(vP, 1.) : vec4(2., 2., 2., 1.);
}`;
const WALL_FS = COMMON + `
uniform float uAlpha; uniform int uPass;
flat in vec3 vN; flat in uint vMat; flat in float vLit; flat in float vFar; flat in float vWet; flat in float vRnd; in float vAO; in vec3 vP; out vec4 o;
vec3 rock(uint m){ return m==1u?vec3(.47,.48,.50): m==2u?vec3(.16,.42,.70): m==3u?vec3(.95,.33,.10): m==4u?vec3(.30,.47,.27): m==5u?vec3(.50,.39,.27): m==6u?vec3(.33,.35,.42): m==7u?vec3(.62,.50,.33): vec3(.80,.72,.45); }
vec3 ramp(float x){ // 가까운 곳 청록 → 먼 곳 남보라
  vec3 a=vec3(.36,.86,.72), b=vec3(.13,.62,.72), c=vec3(.20,.38,.72), d=vec3(.36,.27,.62);
  x=clamp(x,0.,1.)*3.; return x<1.?mix(a,b,x):x<2.?mix(b,c,x-1.):mix(c,d,x-2.); }
void main(){
  float shade = vN.y>.5?1.: vN.y<-.5?.52: abs(vN.x)>.5?.80:.68;
  shade *= mix(.42,1.,vAO) * (.93+.14*vRnd);
  vec3 base = rock(vMat); if (vWet>.5) base = mix(base, vWet>1.5?vec3(.9,.3,.08):vec3(.12,.40,.72), .55);
  bool lit = vLit <= uT; vec3 c; float a = uAlpha;
  if (uPass == 1) { c = base * shade * .75; if (lit) c = mix(c, ramp(vFar/uFar)*shade, .35); }
  else if (uPass == 2) { c = mix(base, vec3(.50,.64,.42), .55) * shade * 1.15; if (mod(floor(vP.y-.01),3.)<1. && abs(vN.y)<.5) c*=1.35; if (lit) { c = ramp(vFar/uFar)*shade; a = max(a,.75); } }
  else if (!lit) { c = base * shade * .66; if (vMat==3u) c = base*.8; }
  else {
    float age = uT - vLit, glow = exp(-age / max(1.5, uSteps*.012));
    c = mix(base, ramp(vFar/uFar), vMat==2u||vMat==3u?.35:.80) * shade * 1.22;
    if (mod(floor(vFar), uBand) < 1.) c = c*1.18 + .07;       // 같은 거리를 잇는 띠
    c = mix(c, vec3(.52)*dot(c,vec3(.3,.5,.2)) + c*.32, uDim);
    c += vec3(1.,.62,.20) * glow * .85 * (.4+.6*shade) * (1.-uDim);
  }
  float f = smoothstep(uFogA, uFogB, distance(vP, uEye)); c = mix(c, vec3(.043,.063,.086), f*.5);
  o = vec4(c*a, a);
}`;
const CUBE_VS = COMMON + `
layout(location=0) in vec3 aP; uniform float uSize; out vec3 vN; out vec3 vQ;
const vec3 C[8]=vec3[8](vec3(-1,-1,-1),vec3(1,-1,-1),vec3(-1,1,-1),vec3(1,1,-1),vec3(-1,-1,1),vec3(1,-1,1),vec3(-1,1,1),vec3(1,1,1));
const int I[36]=int[36](1,3,7,1,7,5, 0,4,6,0,6,2, 2,6,7,2,7,3, 0,1,5,0,5,4, 4,5,7,4,7,6, 0,2,3,0,3,1);
void main(){ int f=gl_VertexID/6; vN = f==0?vec3(1,0,0):f==1?vec3(-1,0,0):f==2?vec3(0,1,0):f==3?vec3(0,-1,0):f==4?vec3(0,0,1):vec3(0,0,-1);
  vQ = C[I[gl_VertexID]]; gl_Position = aP.y > uCut+1. ? vec4(2,2,2,1) : uVP * vec4(aP + vQ*uSize*.5, 1.); }`;
const CUBE_FS = COMMON + `
uniform vec4 uCol; uniform float uEdge; in vec3 vN; in vec3 vQ; out vec4 o;
void main(){ float s = .62+.38*max(0.,dot(vN,normalize(vec3(.4,.8,.3)))); vec3 q=abs(vQ); float m=max(min(max(q.x,q.y),q.z),max(min(q.x,q.y),0.)); 
  float mid = q.x+q.y+q.z-max(q.x,max(q.y,q.z))-min(q.x,min(q.y,q.z)); float e = smoothstep(.80,.90,mid)*uEdge; vec3 c=mix(uCol.rgb*s, vec3(1.), e*.75); float a=max(uCol.a,e); o=vec4(c*a,a); }`;
const TUBE_VS = COMMON + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in float aS; uniform float uRad; out float vS; out vec3 vN;
void main(){ vS=aS; vN=aN; float r = max(uRad, distance(aP,uEye)*.0032); gl_Position=uVP*vec4(aP+aN*r,1.); }`;
const TUBE_FS = COMMON + `
uniform float uLo, uHi, uAlpha, uFlow; in float vS; in vec3 vN; out vec4 o;
void main(){ if (vS<uLo||vS>uHi) discard; float s=.7+.3*vN.y; float w=fract(vS/9. - uTime*.9); float d=smoothstep(.0,.08,w)*(1.-smoothstep(.30,.42,w));
  vec3 c=mix(vec3(1.,.40,.31), vec3(1.,.95,.84), d*uFlow*.9)*s; o=vec4(c*uAlpha,uAlpha); }`;
const LINE_VS = COMMON + `layout(location=0) in vec3 aP; void main(){ gl_Position=uVP*vec4(aP,1.); }`;
const LINE_FS = COMMON + `uniform vec4 uCol; out vec4 o; void main(){ o=vec4(uCol.rgb*uCol.a,uCol.a); }`;

class View3D {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2를 쓸 수 없습니다');
    this.canvas = canvas; this.dirty = true; this.n = 0;
    this.opt = { near: 0, land: .22, cut: 1e9, spin: false, frontier: true };
    this.cam = { yaw: .7, pitch: .55, dist: 100, target: [0, 0, 0] };
    const P = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); } return { p, u }; };
    this.wall = P(WALL_VS, WALL_FS); this.cube = P(CUBE_VS, CUBE_FS); this.tube = P(TUBE_VS, TUBE_FS); this.line = P(LINE_VS, LINE_FS);
    const B = () => gl.createBuffer(), VA = f => { const v = gl.createVertexArray(); gl.bindVertexArray(v); f(); gl.bindVertexArray(null); return v; };
    this.b = { cell: B(), ao: B(), lit: B(), front: B(), dug: B(), frame: B(), tube: B(), box: B(), dot: B() };
    const at = (b, l, n, st = 0, off = 0, div = 0) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, st, off); gl.vertexAttribDivisor(l, div); };
    this.vWall = VA(() => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.b.cell); gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_SHORT, 0, 0); gl.vertexAttribDivisor(0, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.b.ao); gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
      at(this.b.lit, 2, 2, 0, 0, 1);
    });
    this.vFront = VA(() => at(this.b.front, 0, 3, 0, 0, 1)); this.vDug = VA(() => at(this.b.dug, 0, 3, 0, 0, 1)); this.vDot = VA(() => at(this.b.dot, 0, 3, 0, 0, 1));
    this.vTube = VA(() => { at(this.b.tube, 0, 3, 28, 0); at(this.b.tube, 1, 3, 28, 12); at(this.b.tube, 2, 1, 28, 24); });
    this.vFrame = VA(() => at(this.b.frame, 0, 3)); this.vBox = VA(() => at(this.b.box, 0, 3));
    this.nFront = this.nDug = this.nTube = this.nBox = this.nDot = 0;
    this._input();
  }
  put(b, d, use) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, use || gl.STATIC_DRAW); this.dirty = true; }

  setWorld(w) {
    this.w = w; const { NX, NY, NZ, N, mat, sky } = w, L = NX * NZ, solid = new Uint8Array(N); for (let i = 0; i < N; i++) solid[i] = E.isSolid(mat[i]) ? 1 : 0;
    const step = [1, -1, L, -L, NX, -NX], tan = [L, L, NX, NX, 1, 1], bit = [NX, NX, 1, 1, L, L]; // 셰이더의 T, B 축과 같은 순서
    let n = 0; const ok = (x, y, z, d) => d === 0 ? x < NX - 1 : d === 1 ? x > 0 : d === 2 ? y < NY - 1 : d === 3 ? y > 0 : d === 4 ? z < NZ - 1 : z > 0;
    const each = f => { for (let y = 0, i = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++, i++) { if (solid[i]) continue; for (let d = 0; d < 6; d++) { if (!ok(x, y, z, d)) continue; const j = i + step[d]; if (solid[j] || (mat[i] === 0 && mat[j] !== 0)) f(i, x, y, z, d, j); } } };
    each(() => n++);
    const cell = new Uint16Array(n * 4), ao = new Uint32Array(n), own = this.own = new Int32Array(n); let k = 0;
    const s = i => i >= 0 && i < N ? solid[i] : 0;
    each((i, x, y, z, d, j) => {
      const m = mat[i]; cell[k*4] = x; cell[k*4+1] = y; cell[k*4+2] = z;
      cell[k*4+3] = d | mat[j] << 3 | (sky[i] ? 128 : 0) | (m === E.WATER ? 256 : m === E.LAVA ? 512 : 0);
      let a = 0; for (let v = 0; v < 4; v++) { const t = (v & 1 ? 1 : -1) * tan[d], b = (v >> 1 ? 1 : -1) * bit[d], p = s(i + t), q = s(i + b), r = s(i + t + b); a |= (p && q ? 0 : 3 - p - q - r) << (v * 2); }
      ao[k] = a | (Math.imul(j, 2654435761) >>> 24) << 8; own[k++] = i;
    });
    this.n = n; this.put(this.b.cell, cell); this.put(this.b.ao, ao); this.setResult(null); this.put(this.b.frame, this._edges([0, 0, 0, NX - 1, NY - 1, NZ - 1])); this.fit();
  }
  /* 면마다 "언제 닿았는지"와 "시작에서 얼마나 먼지"를 넣어 두면 재생은 시각 하나만 바꾸면 된다 */
  setResult(r, slot, rules) {
    const n = this.n, lit = new Float32Array(n * 2), own = this.own; this.steps = r ? Math.max(1, r.steps) : 1; this.far = 1; this.r = r;
    const hist = new Int32Array(this.steps + 2), L = this.w.NX * this.w.NZ;
    if (r) for (const f of r.far) if (f > this.far) this.far = f;
    for (let k = 0; k < n; k++) {
      let t = 1e9, f = 0;
      if (r) for (let h = 0; h < (rules.walk && rules.tall ? 2 : 1); h++) { const q = own[k] - h * L, s = q >= 0 ? slot[q] : -1; if (s >= 0 && r.closeT[s] < t) { t = r.closeT[s]; f = r.far[s]; } }
      if (t > 1e9) t = 1e9; lit[k*2] = t; lit[k*2+1] = f; if (t <= this.steps) hist[t]++;
    }
    for (let i = 1; i < hist.length; i++) hist[i] += hist[i - 1];
    this.wallCum = hist; this.put(this.b.lit, lit); this._path(r);
    const pts = l => { const a = new Float32Array(l.length * 3); l.forEach((i, k) => { const p = this.w.xyz(i); a[k*3] = p[0]+.5; a[k*3+1] = p[1]+.5; a[k*3+2] = p[2]+.5; }); return a; };
    const dg = r ? Array.from(r.digs) : []; this.nDug = dg.length; this.put(this.b.dug, pts(dg));
  }
  _path(r) {
    this.nTube = 0; this.pathPts = null; if (!r || !r.path || r.path.length < 2) return;
    const walk = r.walk; let P = Array.from(r.path, i => { const p = this.w.xyz(i); return [p[0]+.5, p[1]+(walk ? .7 : .5), p[2]+.5]; }); const raw = P;
    for (let k = 0; k < 2; k++) P = P.map((p, i) => i && i < P.length - 1 ? p.map((v, j) => (P[i-1][j] + 2*v + P[i+1][j]) / 4) : p);
    this.pathPts = raw; const S = 8, V = new Float32Array((P.length - 1) * S * 6 * 7); let o = 0, up = [0, 1, 0]; const rings = [];
    const nrm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x/l); }, X = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
    for (let i = 0; i < P.length; i++) { const a = P[Math.max(0, i-1)], b = P[Math.min(P.length-1, i+1)], t = nrm([b[0]-a[0], b[1]-a[1], b[2]-a[2]]); let u = X(t, up); if (Math.hypot(...u) < .1) u = X(t, [1, 0, .01]); u = nrm(u); up = nrm(X(u, t));
      rings.push(Array.from({ length: S }, (_, k) => { const c = Math.cos(k/S*6.28318), s = Math.sin(k/S*6.28318); return [0,1,2].map(j => u[j]*c + up[j]*s); })); }
    for (let i = 0; i + 1 < P.length; i++) for (let k = 0; k < S; k++) { const l = (k+1) % S; for (const [a, b] of [[i,k],[i+1,k],[i+1,l],[i,k],[i+1,l],[i,l]]) { V.set(P[a], o); V.set(rings[a][b], o+3); V[o+6] = a; o += 7; } }
    this.nTube = V.length / 7; this.put(this.b.tube, V);
  }
  setFront(a, n) { this.nFront = n; this.put(this.b.front, a.subarray(0, n * 3), this.gl.DYNAMIC_DRAW); }
  setDots(list) { this.nDot = list.length; this.put(this.b.dot, new Float32Array(list.flat())); }
  setBox(r) { if (!r) { this.nBox = 0; this.dirty = true; return; } this.nBox = 24; this.put(this.b.box, this._edges(r)); }
  _edges(r) { const a = [r[0], r[1], r[2]], b = [r[3]+1, r[4]+1, r[5]+1], v = [], c = k => [k&1?b[0]:a[0], k&2?b[1]:a[1], k&4?b[2]:a[2]]; for (const [p, q] of [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]]) v.push(...c(p), ...c(q)); return new Float32Array(v); }

  fit() { const { NX, NY, NZ } = this.w; this.cam.target = [NX/2, NY*.42, NZ/2]; this.size = Math.hypot(NX, NY, NZ); const asp = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight); this.cam.dist = this.size * (asp < 1 ? 1.25 / Math.max(.6, asp) : 1.12); this.cam.yaw = NZ > NX * 1.5 ? 1.15 : .7; this.cam.pitch = .5; this.dirty = true; }
  _input() {
    const c = this.canvas, pts = new Map(); let gap = 0;
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); gap = 0; this.opt.spin = false; this.onspin && this.onspin(); });
    const pan = (dx, dy) => { const { yaw, pitch, dist, target } = this.cam, k = dist / c.clientHeight * .8, r = [Math.cos(yaw), 0, -Math.sin(yaw)], u = [-Math.sin(yaw)*Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw)*Math.sin(pitch)]; for (let j = 0; j < 3; j++) target[j] += (-dx * r[j] + dy * u[j]) * k; };
    c.addEventListener('pointermove', e => { const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()], g = Math.hypot(a[0]-b[0], a[1]-b[1]); if (gap) this.zoom(gap / g); gap = g; pan(dx/2, dy/2); }
      else if (e.buttons & 6 || e.shiftKey) pan(dx, dy); else { this.cam.yaw -= dx * .006; this.cam.pitch = Math.max(-1.45, Math.min(1.5, this.cam.pitch + dy * .006)); }
      this.dirty = true; });
    const up = e => { pts.delete(e.pointerId); gap = 0; }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * .003)); }, { passive: false });
  }
  zoom(k) { this.cam.dist = Math.max(6, Math.min(this.size * 3, this.cam.dist * k)); this.dirty = true; }
  project(p) { const m = this.vp, w = m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15]; if (w <= 0) return null; return [(m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12]) / w * .5 + .5, .5 - (m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13]) / w * .5]; }

  /* s = {t: 번지기 시각, lo, hi: 드러낼 길 구간, dim, flow, dug: 부술 칸을 보일지} */
  draw(s, time) {
    const gl = this.gl, c = this.canvas, dpr = Math.min(devicePixelRatio || 1, this.n > 250000 ? 1.25 : 2), W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (!W || !H) return; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const { yaw, pitch, dist, target } = this.cam, e = [target[0] + Math.sin(yaw)*Math.cos(pitch)*dist, target[1] + Math.sin(pitch)*dist, target[2] + Math.cos(yaw)*Math.cos(pitch)*dist];
    this.vp = M4.mul(M4.persp(.75, W/H, Math.max(.3, dist*.01), dist + this.size*2), M4.look(e, target));
    gl.viewport(0, 0, W, H); gl.clearColor(.043, .063, .086, 1); gl.depthMask(true); gl.colorMask(true, true, true, true); gl.clear(16640); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const use = P => { gl.useProgram(P.p); const u = P.u; gl.uniformMatrix4fv(u.uVP, false, this.vp); const f = (n, v) => u[n] && gl.uniform1f(u[n], v); if (u.uEye) gl.uniform3fv(u.uEye, e);
      f('uT', s.t); f('uSteps', this.steps); f('uFar', this.far); f('uBand', this.far > 700 ? 50 : this.far > 250 ? 25 : 10); f('uCut', this.opt.cut); f('uDim', s.dim); f('uTime', time); f('uFogA', dist*.7); f('uFogB', dist + this.size*.75); return u; };
    const walls = (pass, alpha) => { const u = use(this.wall); gl.uniform1i(u.uPass, pass); gl.uniform1f(u.uAlpha, alpha); gl.bindVertexArray(this.vWall);
      if (alpha >= 1) { gl.disable(gl.BLEND); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n); return; }
      gl.colorMask(false, false, false, false); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n); gl.colorMask(true, true, true, true); gl.enable(gl.BLEND); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n); };
    const cubes = (va, n, size, col, edge) => { if (!n) return; const u = use(this.cube); gl.uniform1f(u.uSize, size); gl.uniform4fv(u.uCol, col); gl.uniform1f(u.uEdge, edge); gl.bindVertexArray(va); gl.enable(gl.BLEND); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, n); };
    const tube = a => { if (!this.nTube || s.hi < s.lo) return; const u = use(this.tube); gl.uniform1f(u.uLo, s.lo); gl.uniform1f(u.uHi, s.hi); gl.uniform1f(u.uAlpha, a); gl.uniform1f(u.uRad, .2); gl.uniform1f(u.uFlow, s.flow); gl.bindVertexArray(this.vTube); gl.enable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, this.nTube); };
    walls(0, 1);
    { const u = use(this.line); gl.uniform4f(u.uCol, .55, .66, .76, .22); gl.bindVertexArray(this.vFrame); gl.enable(gl.BLEND); gl.drawArrays(gl.LINES, 0, 24); }
    if (this.opt.frontier) cubes(this.vFront, this.nFront, .62 * (1 - s.dim * 1.3), [1, .70, .26, .92 - s.dim], 0);
    const dots = k => cubes(this.vDot, this.nDot, Math.max(1, dist * .012), [1, .97, .88, k], 0);
    tube(1); dots(1); if (s.dug) cubes(this.vDug, this.nDug, 1.02, [.70, .52, 1, .55], 1);
    // 벽에 가려진 길도 옅게 비친다
    gl.disable(gl.DEPTH_TEST); tube(.34); dots(.4); if (s.dug) cubes(this.vDug, this.nDug, 1.02, [.70, .52, 1, .30], .6); gl.enable(gl.DEPTH_TEST);
    if (this.opt.near > .01) walls(1, Math.min(.98, this.opt.near));
    if (this.opt.land > .01) walls(2, Math.min(.98, this.opt.land));
    if (this.nBox) { const u = use(this.line); gl.uniform4f(u.uCol, 1, .70, .26, .8); gl.bindVertexArray(this.vBox); gl.enable(gl.BLEND); gl.drawArrays(gl.LINES, 0, this.nBox); }
    gl.bindVertexArray(null);
  }
}
globalThis.View3D = View3D;
})();
