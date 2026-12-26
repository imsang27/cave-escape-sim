/* 동굴 생성과 길 찾기 엔진. 화면(DOM)을 전혀 쓰지 않으므로 Node에서도 그대로 돈다.
   칸 번호: i = (y*NZ + z)*NX + x   (x 동쪽+, y 위쪽+, z 남쪽+) */
(function (root) {
'use strict';

const AIR = 0, ROCK = 1, WATER = 2, LAVA = 3, LEAF = 4, DIRT = 5, DEEP = 6, BUILT = 7, ORE = 8;
const isSolid = m => m === ROCK || m >= LEAF;
const NEVER = 0x7fffffff;

/* ---------- 난수와 노이즈 ---------- */
function hashSeed(s) {
  s = String(s); let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash3(x, y, z, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ s;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
function noise3(x, y, z, s) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const f = t => t * t * (3 - 2 * t), u = f(x - xi), v = f(y - yi), w = f(z - zi);
  const L = (a, b, t) => a + (b - a) * t, g = (a, b, c) => hash3(xi + a, yi + b, zi + c, s);
  return L(L(L(g(0,0,0), g(1,0,0), u), L(g(0,1,0), g(1,1,0), u), v),
           L(L(g(0,0,1), g(1,0,1), u), L(g(0,1,1), g(1,1,1), u), v), w);
}

/* ---------- 작은 자료 구조 ---------- */
class IntList {
  constructor(n = 1024) { this.a = new Int32Array(n); this.n = 0; }
  push(v) { if (this.n === this.a.length) { const b = new Int32Array(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; }
  done() { return this.a.slice(0, this.n); }
}
class Heap { // 값이 작은 것부터 꺼내는 줄 (같으면 먼저 넣은 것부터)
  constructor() { this.k = new Float64Array(4096); this.v = new Int32Array(4096); this.n = 0; this.s = 0; }
  push(key, val) {
    if (this.n === this.k.length) { const k = new Float64Array(this.n * 2), v = new Int32Array(this.n * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v; }
    key = key * 4194304 + (this.s++ & 4194303);
    let i = this.n++; const K = this.k, V = this.v;
    while (i) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v, top = V[0]; this.key = Math.floor(K[0] / 4194304);
    const n = --this.n, key = K[n], val = V[n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= key) break; K[i] = K[c]; V[i] = V[c]; i = c; }
    K[i] = key; V[i] = val; return top;
  }
}

/* ---------- 세계 ---------- */
function makeWorld(NX, NY, NZ, mat, extra) {
  const w = Object.assign({ NX, NY, NZ, N: NX * NY * NZ, mat, origin: [0, 0, 0] }, extra);
  w.at = (x, y, z) => (y * NZ + z) * NX + x;
  w.xyz = i => { const x = i % NX, r = (i - x) / NX, z = r % NZ; return [x, (r - z) / NZ, z]; };
  refreshSky(w);
  return w;
}
/* 하늘이 열린 칸: 위에서 내려오며 처음 단단한 것(나뭇잎은 제외)을 만나기 전까지 */
function refreshSky(w) {
  const { NX, NY, NZ, mat } = w, sky = w.sky = new Uint8Array(w.N), L = NX * NZ;
  for (let c = 0; c < L; c++) for (let i = c + (NY - 1) * L; i >= 0; i -= L) {
    const m = mat[i]; if (m === AIR || m === WATER || m === LEAF) sky[i] = 1; else break;
  }
  w._mouth = null;
}

/* ---------- 이동 규칙 ---------- */
const DEFAULT_RULES = { walk: false, tall: true, step: true, maxFall: 3, swim: true, avoidLava: true };
const DX = [1, 0, -1, 0], DZ = [0, 1, 0, -1]; // 동 남 서 북 (오른쪽으로 도는 순서)
const COST = { flat: 10, up: 15, fall: 7, water: 6, swimV: 16, lava: 200, dig: 10000 };

/* range = [x0,y0,z0,x1,y1,z1] (끝 포함). 이 밖은 "모르는 곳"이며, 물어본 순간 touched가 켜진다. */
function makeMover(w, rulesIn, range) {
  const R = Object.assign({}, DEFAULT_RULES, rulesIn), { NX, NZ, NY, mat } = w, LY = NX * NZ;
  const [x0, y0, z0, x1, y1, z1] = range || [0, 0, 0, NX - 1, NY - 1, NZ - 1];
  const H = R.tall ? 2 : 1;
  const M = { c: new Int32Array(64), w: new Float64Array(64), d: new Uint8Array(64), n: 0, touched: false, H, R };
  // 칸의 상태: 0 모름, 1 단단함, 2 빈칸, 3 헤엄칠 물, 4 지나갈 수 있는 용암, 5 피해야 하는 액체
  const kind = new Uint8Array(9);
  for (let m = 0; m < 9; m++) kind[m] = isSolid(m) ? 1 : 2;
  kind[WATER] = R.swim ? 3 : 5; kind[LAVA] = R.avoidLava ? 5 : 4;
  const K = (x, y, z) => {
    if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) { M.touched = true; return 0; }
    return kind[mat[(y * NZ + z) * NX + x]];
  };
  const open = (x, y, z) => { const k = K(x, y, z); return k >= 2 && k <= 4; };
  const wet = (x, y, z) => { const k = K(x, y, z); return k === 3 || k === 4; };
  const body = (x, y, z) => { for (let h = 0; h < H; h++) if (!open(x, y + h, z)) return false; return true; };
  const stand = (x, y, z) => body(x, y, z) && (wet(x, y, z) || K(x, y - 1, z) === 1);
  const extra = (x, y, z) => { const k = K(x, y, z); return k === 3 ? COST.water : k === 4 ? COST.lava : 0; };
  const add = (x, y, z, cost, d) => { M.c[M.n] = (y * NZ + z) * NX + x; M.w[M.n] = cost; M.d[M.n++] = d; };

  M.canBe = i => { const [x, y, z] = w.xyz(i); return R.walk ? stand(x, y, z) : open(x, y, z); };
  // 출구: 하늘이 열린 마른 칸. minExitY가 있으면 그 높이 이상이어야 지상으로 친다(깊은 구덩이 바닥은 제외).
  const minGoal = (w.minExitY || 0) * LY;
  M.isGoal = i => w.sky[i] === 1 && mat[i] === AIR && i >= minGoal;

  function space(x, y, z, back) { // 공간만 따질 때: 맞닿은 여섯 칸
    const c0 = back ? extra(x, y, z) : 0;
    for (let d = 0; d < 4; d++) { const a = x + DX[d], b = z + DZ[d]; if (open(a, y, b)) add(a, y, b, 10 + (back ? c0 : extra(a, y, b)), d); }
    if (open(x, y + 1, z)) add(x, y + 1, z, 10 + (back ? c0 : extra(x, y + 1, z)), 4);
    if (open(x, y - 1, z)) add(x, y - 1, z, 10 + (back ? c0 : extra(x, y - 1, z)), 5);
  }
  function walkFwd(x, y, z) {
    for (let d = 0; d < 4; d++) {
      const a = x + DX[d], b = z + DZ[d];
      if (stand(a, y, b)) add(a, y, b, COST.flat + extra(a, y, b), d);
      else if (body(a, y, b)) { // 앞은 비었고 바닥이 없다: 떨어진다
        for (let f = 1; ; f++) {
          if (!open(a, y - f, b)) break;
          if (stand(a, y - f, b)) { if (f <= R.maxFall || wet(a, y - f, b)) add(a, y - f, b, COST.flat + COST.fall * f + extra(a, y - f, b), d); break; }
        }
      }
      if (R.step && open(x, y + H, z) && stand(a, y + 1, b)) add(a, y + 1, b, COST.up + extra(a, y + 1, b), d);
    }
    if (wet(x, y, z)) for (const s of [1, -1]) if (stand(x, y + s, z)) add(x, y + s, z, COST.swimV + extra(x, y + s, z), s > 0 ? 4 : 5);
  }
  /* walkFwd를 정확히 뒤집은 것: "여기로 올 수 있는 칸"을 준다 */
  function walkBack(x, y, z) {
    const e = extra(x, y, z), here = wet(x, y, z);
    for (let d = 0; d < 4; d++) {
      const a = x + DX[d], b = z + DZ[d], back = (d + 2) & 3;
      if (stand(a, y, b)) add(a, y, b, COST.flat + e, back);
      if (R.step && stand(a, y - 1, b) && open(a, y - 1 + H, b)) add(a, y - 1, b, COST.up + e, back);
      for (let f = 1; f <= R.maxFall || here; f++) { // 위에서 이 칸으로 떨어지는 경우
        if (!open(x, y + f + H - 1, z) || (H === 1 ? false : !open(x, y + f, z)) || stand(x, y + f, z)) break;
        if (stand(a, y + f, b)) add(a, y + f, b, COST.flat + COST.fall * f + e, back);
      }
    }
    for (const s of [1, -1]) if (stand(x, y + s, z) && wet(x, y + s, z)) add(x, y + s, z, COST.swimV + e, s > 0 ? 5 : 4);
  }

  /* 벽 부수기: 부술 수 있으면 부술 칸 수, 아니면 Infinity. 피해야 할 액체에 닿은 벽은 건드리지 않는다. */
  const hazard = (x, y, z) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1 && kind[mat[(y * NZ + z) * NX + x]] === 5;
  const dig = (x, y, z) => {
    const k = K(x, y, z); if (k >= 2 && k <= 4) return 0; if (k !== 1 || (M.keep && M.keep.has((y * NZ + z) * NX + x))) return Infinity;
    return hazard(x+1,y,z) || hazard(x-1,y,z) || hazard(x,y+1,z) || hazard(x,y-1,z) || hazard(x,y,z+1) || hazard(x,y,z-1) ? Infinity : 1;
  };
  const digBody = (x, y, z, h) => { let s = 0; for (let k = 0; k < h; k++) s += dig(x, y + k, z); return s; };
  const footing = (x, y, z) => wet(x, y, z) || K(x, y - 1, z) === 1;
  function spaceDig(x, y, z, back) {
    const self = back ? dig(x, y, z) * COST.dig + extra(x, y, z) : 0;
    for (let d = 0; d < 6; d++) {
      const a = x + (DX[d] || 0), c = y + (d === 4 ? 1 : d === 5 ? -1 : 0), b = z + (DZ[d] || 0), g = dig(a, c, b);
      if (g < Infinity) add(a, c, b, 10 + (back ? self : g * COST.dig + extra(a, c, b)), d);
    }
  }
  // 한 걸음 a→b 에서 새로 비워야 하는 칸 수
  const digStep = (ax, ay, az, bx, by, bz) => by > ay ? dig(ax, ay + H, az) + digBody(bx, by, bz, H) : digBody(bx, by, bz, H + ay - by);
  // 뒤집어 볼 때: 새로 판 자리에서 두 칸 넘게 뛰어내려 여기로 오는 경우
  function fallFromDug(x, y, z) {
    for (let f = 1; f <= R.maxFall || wet(x, y, z); f++) {
      if (!open(x, y + f + H - 1, z) || !open(x, y + f, z) || stand(x, y + f, z)) break;
      if (f > 1) for (let d = 0; d < 4; d++) {
        const a = x + DX[d], b = z + DZ[d], g = digBody(a, y + f, b, H);
        if (g > 0 && g < Infinity && footing(a, y + f, b)) add(a, y + f, b, COST.flat + COST.fall * f + extra(x, y, z), (d + 2) & 3);
      }
    }
  }
  function walkDig(x, y, z, back) {
    if (!back) walkFwd(x, y, z); else if (stand(x, y, z)) { walkBack(x, y, z); fallFromDug(x, y, z); }
    for (let d = 0; d < 4; d++) for (let s = -1; s <= 1; s++) {
      const a = x + DX[d], b = z + DZ[d], c = y + s;
      if (!footing(a, c, b)) continue;
      const climb = back ? -s : s; if (climb > 0 && !R.step) continue;
      const g = back ? digStep(a, c, b, x, y, z) : digStep(x, y, z, a, c, b);
      if (g < Infinity && (back ? digBody(a, c, b, H) < Infinity && (g > 0 || (!stand(a, c, b) && !(s > 0 && stand(x, y + 1, z)))) : g > 0))
        add(a, c, b, (climb > 0 ? COST.up : climb < 0 ? COST.flat + COST.fall : COST.flat) + g * COST.dig, back ? (d + 2) & 3 : d);
    }
  }
  M.from = (i, back, digging) => {
    M.n = 0; const x = i % NX, r = (i - x) / NX, z = r % NZ, y = (r - z) / NZ;
    if (digging) (R.walk ? walkDig : spaceDig)(x, y, z, back);
    else if (R.walk) (back ? walkBack : walkFwd)(x, y, z);
    else space(x, y, z, back);
  };
  /* 길에서 실제로 부숴야 하는 칸 목록 (path는 걷는 순서) */
  M.digCells = path => {
    const out = new Set(), hit = (x, y, z) => { if (K(x, y, z) === 1) out.add((y * NZ + z) * NX + x); };
    for (let n = 0; n < path.length; n++) {
      const [x, y, z] = w.xyz(path[n]);
      if (!R.walk) { hit(x, y, z); continue; }
      for (let h = 0; h < H; h++) hit(x, y + h, z);
      if (n) { const [ax, ay, az] = w.xyz(path[n - 1]); if (y > ay) hit(ax, ay + H, az); else for (let k = y; k < ay + H; k++) hit(x, k, z); }
    }
    return Int32Array.from(out);
  };
  M.settle = i => { // 고른 칸이 서 있을 수 없는 곳이면 아래로 내려 바닥을 찾는다
    let [x, y, z] = w.xyz(i); if (!open(x, y, z)) return -1; if (!R.walk) return i;
    for (; y > 0 && open(x, y, z); y--) if (stand(x, y, z)) return w.at(x, y, z);
    return -1;
  };
  return M;
}

/* A*가 쓰는 "출구까지 곧장 잰 거리". 벽은 무시하므로 실제보다 길게 어림하는 일이 없다. */
function mouthDistance(w) {
  if (w._mouth) return w._mouth;
  const { NX, NY, NZ, N, mat, sky } = w, L = NX * NZ, D = new Uint16Array(N).fill(60000);
  for (let y = 0, i = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++, i++) {
    if (!sky[i] || isSolid(mat[i])) continue;
    const inner = j => !sky[j] && !isSolid(mat[j]);
    if ((x && inner(i - 1)) || (x < NX - 1 && inner(i + 1)) || (z && inner(i - NX)) || (z < NZ - 1 && inner(i + NX)) || (y && inner(i - L)) || (y < NY - 1 && inner(i + L)))
      for (let j = i; j >= 0 && sky[j]; j -= L) D[j] = 0; // 입구로 나가며 떨어지는 경우까지 덮는다
  }
  for (let i = 0; i < N; i++) { const x = i % NX, z = ((i / NX) | 0) % NZ; let d = D[i];
    if (x && D[i - 1] + 1 < d) d = D[i - 1] + 1; if (z && D[i - NX] + 1 < d) d = D[i - NX] + 1; if (i >= L && D[i - L] + 1 < d) d = D[i - L] + 1; D[i] = d; }
  for (let i = N - 1; i >= 0; i--) { const x = i % NX, z = ((i / NX) | 0) % NZ; let d = D[i];
    if (x < NX - 1 && D[i + 1] + 1 < d) d = D[i + 1] + 1; if (z < NZ - 1 && D[i + NX] + 1 < d) d = D[i + NX] + 1; if (i + L < N && D[i + L] + 1 < d) d = D[i + L] + 1; D[i] = d; }
  return w._mouth = D;
}

/* ---------- 지도를 전부 아는 경우: bfs, dijkstra, astar, dig ---------- */
/* 항상 안쪽에서 시작한다. back=true면 이동 방향을 뒤집어 "지상에서 들어오는 길"을 구한다. */
function search(w, opt) {
  // 앞에서 부순 칸을 뒤에서 발판으로 밟는 길이 나오면, 그 칸은 부수지 않기로 하고 다시 찾는다
  const keep = new Set(); let res = searchOnce(w, opt, keep);
  if (opt.method !== 'dig' || !(opt.rules && opt.rules.walk)) return res;
  for (let n = 0; n < 40 && res.status === 'found'; n++) {
    const bad = brokenFloor(w, res, opt.rules); if (bad < 0) return res;
    keep.add(bad); res = searchOnce(w, opt, keep);
  }
  return res;
}
function brokenFloor(w, res, rules) {
  const M = makeMover(w, rules), L = w.NX * w.NZ, dug = new Set(), all = res.digs.length;
  if (all) for (let n = 0; n < res.path.length; n++) {
    const p = res.path[n]; if (dug.has(p - L) && w.mat[p] !== WATER && w.mat[p] !== LAVA) return p - L;
    for (const c of M.digCells(res.path.subarray(Math.max(0, n - 1), n + 1))) dug.add(c);
  }
  return -1;
}
function searchOnce(w, opt, keep) {
  const { method, start, rules, range, back = false } = opt, M = makeMover(w, rules, range);
  const digging = method === 'dig', bfs = method === 'bfs';
  if (keep.size) M.keep = keep;
  const res = { method, status: 'none', path: null, digs: new Int32Array(0), cost: 0, steps: 0, back, start };
  if (start < 0 || !M.canBe(start)) { res.status = 'badstart'; return Object.assign(res, { order: new Int32Array(0), openT: new Int32Array(0), closeT: new Int32Array(0), far: new Float32Array(0), seen: 0 }); }
  M.touched = false;
  const h = method === 'astar' ? mouthDistance(w) : null, hw = M.R.walk ? 7 : 10;
  const dist = new Int32Array(w.N).fill(NEVER), par = new Int32Array(w.N).fill(-1), slot = new Int32Array(w.N).fill(-1);
  const order = new IntList(), openT = new IntList(), closeT = new IntList();
  const discover = (i, t) => { slot[i] = order.n; order.push(i); openT.push(t); closeT.push(NEVER); };
  const heap = bfs ? null : new Heap(); let head = 0, t = 0, goal = -1;
  dist[start] = 0; discover(start, 0); const guess = i => h && !w.sky[i] ? h[i] * hw : 0; if (heap) heap.push(guess(start), start);
  if (M.isGoal(start)) goal = start;
  while (goal < 0 && (bfs ? head < order.n : heap.n)) {
    const p = bfs ? order.a[head++] : heap.pop();
    if (closeT.a[slot[p]] !== NEVER) continue;
    t++; closeT.a[slot[p]] = t;
    if (!bfs && M.isGoal(p)) { goal = p; break; }
    M.from(p, back, digging);
    for (let k = 0; k < M.n; k++) {
      const q = M.c[k], nd = dist[p] + (bfs ? 1 : M.w[k]);
      if (nd >= dist[q] || (bfs && slot[q] >= 0)) continue;
      dist[q] = nd; par[q] = p; if (slot[q] < 0) discover(q, t);
      if (heap) heap.push(nd + guess(q), q);
      if (bfs && M.isGoal(q)) { goal = q; break; }
    }
  }
  res.steps = t; res.touched = M.touched;
  if (goal >= 0) {
    const r = []; for (let c = goal; c >= 0; c = par[c]) r.push(c); // 적어 둔 "어디서 왔는지"를 되짚는다
    if (!back) r.reverse();
    res.status = 'found'; res.path = Int32Array.from(r); res.goal = goal; res.cost = pathCost(w, M, res.path, digging);
    if (digging) res.digs = M.digCells(res.path);
  } else if (M.touched) res.status = 'range';
  // 시작에서 얼마나 먼지 (띠무늬와 색에 쓴다)
  res.far = new Float32Array(order.n); for (let k = 0; k < order.n; k++) res.far[k] = bfs ? dist[order.a[k]] : (dist[order.a[k]] % COST.dig) / 10;
  res.order = order.done(); res.openT = openT.done(); res.closeT = closeT.done(); res.seen = res.order.length;
  return res;
}
function pathCost(w, M, path, digging) {
  let s = 0;
  for (let i = 0; i + 1 < path.length; i++) { M.from(path[i], false, digging); let b = Infinity; for (let k = 0; k < M.n; k++) if (M.c[k] === path[i + 1]) b = Math.min(b, M.w[k]); s += b; }
  return s;
}

/* ---------- 눈앞만 아는 경우: 직접 걷는다 ---------- */
/* wall: 오른손을 벽에 대고 걷기 / memory: 지나온 곳을 기억하고 가장 가까운 안 가 본 칸으로 */
function walkBlind(w, opt) {
  const { method, start, rules, range, limit = 400000, work = 6000000 } = opt, M = makeMover(w, rules, range);
  const res = { method, status: 'none', path: null, digs: new Int32Array(0), cost: 0, steps: 0, blind: true, start };
  const fin = o => Object.assign(res, o);
  if (start < 0 || !M.canBe(start)) return fin({ status: 'badstart', order: new Int32Array(0), openT: new Int32Array(0), closeT: new Int32Array(0), far: new Float32Array(0), trail: new Int32Array(0), seen: 0 });
  M.touched = false;
  const trail = new IntList(), order = new IntList(), openT = new IntList(), been = new Uint8Array(w.N);
  let p = start, dir = 0, done = null;
  const go = q => { p = q; trail.push(q); if (!been[q]) { been[q] = 1; order.push(q); openT.push(trail.n - 1); } };
  go(start);
  // 다시 올라올 수 없는 낭떠러지인가 (사람은 이런 곳을 마지막까지 미룬다)
  const LY = w.NX * w.NZ, lev = i => (i / LY) | 0;
  const cliff = (a, b) => M.R.walk && w.mat[b] !== WATER && lev(a) - lev(b) > (M.R.step ? 1 : 0);
  let leapt = false;
  const pick = want => { for (let k = 0; k < M.n; k++) if (M.d[k] === want && !cliff(p, M.c[k])) return M.c[k]; return -1; };
  if (method === 'wall') {
    const seenState = new Uint8Array(w.N); let hug = false; // 벽을 만날 때까지는 곧장
    while (!done) {
      if (M.isGoal(p)) { done = 'found'; break; }
      const bit = 1 << (dir + (hug ? 4 : 0));
      if (seenState[p] & bit) { done = 'loop'; break; } seenState[p] |= bit;
      if (trail.n > limit) { done = 'limit'; break; }
      M.from(p, false, false);
      if (!M.n) { done = 'none'; break; }
      let q = -1;
      if (!hug) { q = pick(dir); if (q < 0) { hug = true; dir = (dir + 3) & 3; continue; } }
      else {
        for (const turn of [1, 0, 3, 2]) { // 오른쪽, 앞, 왼쪽, 뒤
          const c = pick((dir + turn) & 3); if (c >= 0) { q = c; dir = (dir + turn) & 3; break; }
        }
        if (q < 0) { q = M.c[0]; leapt = leapt || cliff(p, q); }
      }
      go(q);
    }
  } else {
    const mark = new Int32Array(w.N), par = new Int32Array(w.N), full = new Uint8Array(w.N); let stamp = 0, used = 0, jump = false;
    // 안 가 본 이웃 고르기: 앞, 오른쪽, 왼쪽, 뒤, 위아래 순서. at에서 본 것이며 낭떠러지는 leap일 때만
    const fresh = (at, leap) => {
      for (const turn of [0, 1, 3, 2, 9]) for (let k = 0; k < M.n; k++)
        if (!been[M.c[k]] && (turn === 9 || M.d[k] === ((dir + turn) & 3)) && (leap || !cliff(at, M.c[k]))) return k;
      return -1;
    };
    while (!done) {
      if (M.isGoal(p)) { done = 'found'; break; }
      if (trail.n > limit || used > work) { done = 'limit'; break; }
      M.from(p, false, false); used++;
      const k = fresh(p, false);
      if (k >= 0) { if (M.d[k] < 4) dir = M.d[k]; go(M.c[k]); continue; }
      full[p] = 1; let hit = -1, q;
      for (const leap of [false, true]) { // 아는 칸만 밟아 가장 가까운 갈래로 돌아간다. 갈래가 없으면 그제야 뛰어내릴 곳을 찾는다
        stamp++; q = [p]; mark[p] = stamp;
        for (let i = 0; i < q.length && hit < 0; i++) {
          M.from(q[i], false, false); used++;
          if (leap || !full[q[i]]) { if (fresh(q[i], leap) >= 0) { hit = q[i]; break; } full[q[i]] = 1; }
          for (let j = 0; j < M.n; j++) { const c = M.c[j]; if (been[c] && mark[c] !== stamp) { mark[c] = stamp; par[c] = q[i]; q.push(c); } }
        }
        if (hit >= 0) { jump = leap; break; }
      }
      if (hit < 0) { done = 'none'; break; }
      const r = []; for (let c = hit; c !== p; c = par[c]) r.push(c);
      for (let j = r.length - 1; j >= 0; j--) go(r[j]);
      if (jump) { M.from(p, false, false); const k = fresh(p, true); leapt = true; go(M.c[k]); }
    }
  }
  if (done === 'none' && M.touched) done = 'range';
  res.leapt = leapt; // 뛰어내린 뒤 못 돌아온 것이면 '출구 없음'이 아니라 '갇힘'이다
  if (done === 'none' && leapt) done = 'trapped';
  if (done === 'found') { // 맴돈 부분을 걷어 낸 길
    const last = new Map(), tr = trail.a; for (let i = 0; i < trail.n; i++) last.set(tr[i], i);
    const r = []; for (let i = 0; i < trail.n; i = last.get(tr[i]) + 1) r.push(tr[i]);
    res.path = Int32Array.from(r); res.goal = p; res.cost = pathCost(w, M, res.path, false);
  }
  const o = openT.done();
  return fin({ status: done, touched: M.touched, steps: trail.n - 1, trail: trail.done(), order: order.done(), openT: o, closeT: o.slice(), far: Float32Array.from(o), seen: order.n });
}
const run = (w, o) => o.method === 'wall' || o.method === 'memory' ? walkBlind(w, o) : search(w, o);

/* ---------- 꺾이는 지점만 남기기 ---------- */
function simplify(w, path, tol = 1.6) {
  const P = Array.from(path, w.xyz), keep = new Set([0, P.length - 1]), st = [[0, P.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); if (b - a < 2) continue;
    const A = P[a], v = P[b].map((n, k) => n - A[k]), vv = v[0]**2 + v[1]**2 + v[2]**2 || 1; let best = tol, at = -1;
    for (let i = a + 1; i < b; i++) {
      const u = P[i].map((n, k) => n - A[k]), t = Math.max(0, Math.min(1, (u[0]*v[0] + u[1]*v[1] + u[2]*v[2]) / vv));
      const d = Math.hypot(u[0] - t*v[0], u[1] - t*v[1], u[2] - t*v[2]); if (d > best) { best = d; at = i; }
    }
    if (at > 0) { keep.add(at); st.push([a, at], [at, b]); }
  }
  return [...keep].sort((a, b) => a - b);
}

/* 시작 칸을 가운데 두고 percent만큼만 보는 범위 */
function cropRange(w, start, percent) {
  const c = w.xyz(start), n = [w.NX, w.NY, w.NZ], lo = [], hi = [];
  for (let k = 0; k < 3; k++) {
    if (percent >= 100) { lo[k] = 0; hi[k] = n[k] - 1; continue; }
    const h = Math.max(2, Math.round(n[k] * percent / 200)); lo[k] = Math.max(0, c[k] - h); hi[k] = Math.min(n[k] - 1, c[k] + h);
  }
  return [...lo, ...hi];
}

/* ---------- 동굴 만들기 ---------- */
const SIZES = { s: [48, 40, 48], m: [72, 52, 72], l: [112, 64, 112], xl: [160, 80, 160] };
const DEFAULT_GEN = { type: 'cave', seed: '동굴', size: 'm', thick: 1, branches: 4, deadEnds: 5, exits: 2, sealed: 0, toEdge: false, water: 0, lava: 0 };

function generate(optIn) {
  const o = Object.assign({}, DEFAULT_GEN, optIn), [NX, NY, NZ] = SIZES[o.size];
  const seed = hashSeed(o.type + '/' + o.seed), rand = rng(seed), R = (a, b) => a + (b - a) * rand();
  const N = NX * NY * NZ, L = NX * NZ, open = new Uint8Array(N), core = new Uint8Array(N), at = (x, y, z) => (y * NZ + z) * NX + x;
  const ant = o.type === 'ant', scale = NX / 72, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // 출구 자리를 먼저 정하고 땅 높이를 만든다 (개미굴은 출구마다 흙더미)
  const exits = [];
  for (let e = 0; e < o.exits; e++) {
    let best = null, bd = -1;
    for (let k = 0; k < 14; k++) { const p = [R(9, NX - 9), R(9, NZ - 9)], d = Math.min(1e9, ...exits.map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))); if (d > bd) { bd = d; best = p; } }
    exits.push(best);
  }
  const surf = new Int16Array(L); let low = NY;
  for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
    let h = NY - 13 + (noise3(x / 17, 0, z / 17, seed ^ 77) - .5) * 9 + (noise3(x / 6, 5, z / 6, seed ^ 78) - .5) * 2;
    if (ant) for (const e of exits) h += Math.max(0, 4 * (1 - Math.hypot(x - e[0], z - e[1]) / 7));
    surf[z * NX + x] = Math.min(NY - 5, Math.round(h)); low = Math.min(low, surf[z * NX + x]);
  }
  const roof = low - 5; // 출구가 아닌 굴은 이 위로 올라가지 않는다

  const ball = (cx, cy, cz, r, ry, { free = false, edge = false } = {}) => {
    const m = edge ? 0 : 2;
    for (let y = Math.max(2, Math.ceil(cy - ry)); y <= Math.min(NY - 1, cy + ry); y++)
      for (let z = Math.max(m, Math.ceil(cz - r)); z <= Math.min(NZ - 1 - m, cz + r); z++)
        for (let x = Math.max(m, Math.ceil(cx - r)); x <= Math.min(NX - 1 - m, cx + r); x++) {
          if (((x - cx) / r) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / r) ** 2 > 1) continue;
          if (!free && y > roof) continue;
          const i = at(x, y, z); open[i] = 1; core[i] = 1;
        }
  };
  const tr = () => Math.max(1.25, (ant ? R(1.25, 1.6) : R(1.4, 2.5)) * o.thick);
  const line = (a, b, r, opt) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.ceil(len * 1.5)), s = (rand() * 1e9) | 0, amp = Math.min(ant ? 1.6 : 3.5, len / 6);
    for (let k = 0; k <= n; k++) {
      const t = k / n, e = Math.sin(Math.PI * t) * amp * 2, q = [0, 1, 2].map(j => a[j] + (b[j] - a[j]) * t + (noise3(len * t / 5, j * 9.7, 0, s) - .5) * e * (j === 1 ? .35 : 1));
      const rr = r * (ant ? 1 : .8 + .5 * noise3(len * t / 4, 50, 0, s));
      ball(q[0], q[1], q[2], Math.max(1.2, rr), Math.max(1.2, rr), opt);
    }
  };
  // 너무 가파르면 옆으로 돌아가게 해서 걸어 다닐 만한 비탈을 만든다
  const link = (a, b, r, opt, depth = 0) => {
    const hz = Math.hypot(b[0] - a[0], b[2] - a[2]), need = Math.abs(b[1] - a[1]) / .55;
    if (hz >= need || depth > 3) return line(a, b, r, opt);
    const off = Math.sqrt(Math.max(9, need * need - hz * hz)) / 2, base = hz > 1 ? Math.atan2(b[2] - a[2], b[0] - a[0]) + Math.PI / 2 : R(0, 6.28), sg = rand() < .5 ? 1 : -1;
    let m = null, bd = -1;
    for (const g of [sg, -sg, sg * .5, -sg * .5]) { const c = [clamp((a[0] + b[0]) / 2 + Math.cos(base) * off * g, 5, NX - 6), (a[1] + b[1]) / 2, clamp((a[2] + b[2]) / 2 + Math.sin(base) * off * g, 5, NZ - 6)], d = Math.hypot(c[0] - a[0], c[2] - a[2]) + Math.hypot(c[0] - b[0], c[2] - b[2]); if (d > bd + 1) { bd = d; m = c; } }
    link(a, m, r, opt, depth + 1); link(m, b, r, opt, depth + 1);
  };

  // 방(마디)을 띄엄띄엄 놓고 가까운 것끼리 잇는다
  const K = Math.round((ant ? 9 : 7) * Math.sqrt(scale) + o.branches * .8), nodes = [];
  for (let n = 0; n < K; n++) {
    let best = null, bd = -1;
    for (let k = 0; k < 10; k++) { const p = [R(8, NX - 8), R(6, roof - 3), R(8, NZ - 8)], d = Math.min(1e9, ...nodes.map(q => Math.hypot(p[0] - q[0], (p[1] - q[1]) * 1.6, p[2] - q[2]))); if (d > bd) { bd = d; best = p; } }
    nodes.push(best);
  }
  nodes.sort((a, b) => b[1] - a[1]);
  const far = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * 1.5, a[2] - b[2]), joined = new Set();
  const join = (i, j) => { const k = Math.min(i, j) + ',' + Math.max(i, j); if (i === j || joined.has(k)) return; joined.add(k); link(nodes[i], nodes[j], tr()); };
  for (let i = 1; i < K; i++) { let b = 0; for (let j = 1; j < i; j++) if (far(nodes[i], nodes[j]) < far(nodes[i], nodes[b])) b = j; join(i, b); }
  for (let k = 0; k < o.branches; k++) { const i = (rand() * K) | 0, near = nodes.map((_, j) => j).filter(j => j !== i).sort((a, b) => far(nodes[i], nodes[a]) - far(nodes[i], nodes[b])); join(i, near[Math.min(near.length - 1, 1 + ((rand() * 3) | 0))]); }
  for (const p of nodes) {
    if (ant) { const r = R(3, 5) * Math.sqrt(o.thick); ball(p[0], p[1] + .5, p[2], r, R(1.7, 2.4)); }
    else { const r = R(2.5, 5) * o.thick; for (let k = 0; k < 4; k++) ball(p[0] + R(-r, r) * .7, p[1] + R(-1, 1), p[2] + R(-r, r) * .7, r * R(.6, 1), r * R(.45, .7)); }
  }
  for (let k = 0; k < o.deadEnds; k++) {
    const p = nodes[(rand() * K) | 0], a = R(0, 6.283), l = R(9, 19) * Math.sqrt(scale);
    link(p, [clamp(p[0] + Math.cos(a) * l, 5, NX - 6), clamp(p[1] + R(-.4, .4) * l, 5, roof - 2), clamp(p[2] + Math.sin(a) * l, 5, NZ - 6)], tr() * .9);
  }

  // 동굴형: 벽 근처를 흩뜨린 뒤 셀룰러 오토마타(이웃 다수결)로 다듬어 울퉁불퉁하게
  if (!ant) {
    let cur = open.slice(); const near = [], nearF = new Uint8Array(N);
    for (let y = 3; y <= roof; y++) for (let z = 3; z < NZ - 3; z++) for (let x = 3; x < NX - 3; x++) {
      const i = at(x, y, z); let hit = 0;
      for (let d = 1; d <= 2 && !hit; d++) hit = open[i + d] | open[i - d] | open[i + d * NX] | open[i - d * NX] | (y + d < NY ? open[i + d * L] : 0) | (y - d >= 0 ? open[i - d * L] : 0);
      const pocket = noise3(x / 7, y / 5, z / 7, seed ^ 5) > .8;
      if (hit || open[i] || pocket) { near.push(i); nearF[i] = 1; if (!core[i]) cur[i] = pocket || hash3(x, y, z, seed ^ 9) < .47 ? 1 : 0; }
    }
    for (let pass = 0; pass < 3; pass++) {
      const nx = cur.slice();
      for (const i of near) { let s = 0; for (let a = -L; a <= L; a += L) for (let b = -NX; b <= NX; b += NX) s += cur[i + a + b - 1] + cur[i + a + b] + cur[i + a + b + 1]; nx[i] = core[i] || s >= 14 ? 1 : 0; }
      cur = nx;
    }
    open.set(cur);
  }
  // 지도 옆면까지 이어지는 굴
  if (o.toEdge) { const p = nodes[K - 1], q = nodes[(K / 2) | 0]; const s = p[0] < NX / 2 ? 0 : NX - 1; line(p, [s, clamp(p[1] + 2, 6, roof - 2), clamp(p[2] + R(-6, 6), 6, NZ - 7)], tr(), { edge: true }); if (rand() < .5) line(q, [q[0], q[1], q[2] < NZ / 2 ? 0 : NZ - 1], tr(), { edge: true }); }
  // 출구: 가까운 윗마디에서 지상까지
  exits.forEach(e => {
    const s = surf[Math.round(e[1]) * NX + Math.round(e[0])], g = [e[0], s + 1, e[1]], c = nodes.slice(0, Math.max(3, K >> 1)).sort((a, b) => far(a, g) - far(b, g))[0];
    link(c, g, Math.max(1.4, tr()), { free: true });
  });

  // 재료 채우기
  const mat = new Uint8Array(N), wy = 2 + Math.round((roof - 2) * o.water), ly = o.lava ? 3 + Math.round((roof - 2) * o.lava) : 0;
  for (let y = 0, i = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++, i++) {
    const s = surf[z * NX + x];
    if (open[i] || y > s) mat[i] = y <= s && y <= ly ? LAVA : y <= s && o.water && y <= wy ? WATER : AIR;
    else mat[i] = s - y < 3 ? DIRT : hash3(x >> 1, y >> 1, z >> 1, seed ^ 31) < .008 ? ORE : y < NY * .3 + 4 * noise3(x / 5, 0, z / 5, seed) ? DEEP : ROCK;
  }

  const w = makeWorld(NX, NY, NZ, mat, { gen: o });
  w.start = pickStart(w, o, rand, nodes, roof);
  return w;
}

/* 시작 칸: 기본은 "걸어서 나갈 수 있는 곳 중 가장 먼 칸", 막힌 방이면 벽 두께를 맞춘 방을 새로 판다 */
function pickStart(w, o, rand, nodes, roof, again) {
  const { NX, NY, NZ, N, mat } = w, L = NX * NZ;
  if (o.sealed > 0) {
    // 빈칸까지의 거리(맞닿은 칸 기준). 출구와 이어진 굴(main)과 외딴 구멍까지 모두(any)를 따로 잰다
    const spread = q => { const D = new Uint8Array(N).fill(255); for (const i of q) D[i] = 0;
      for (let d = 1; d < 14; d++) { const nq = []; for (const i of q) { const x = i % NX, z = ((i / NX) | 0) % NZ; for (const j of [x ? i - 1 : -1, x < NX - 1 ? i + 1 : -1, z ? i - NX : -1, z < NZ - 1 ? i + NX : -1, i - L, i + L]) if (j >= 0 && j < N && D[j] === 255) { D[j] = d; nq.push(j); } } q = nq; } return D; };
    const all = [], sky = []; for (let i = 0; i < N; i++) if (!isSolid(mat[i])) { all.push(i); if (w.sky[i]) sky.push(i); }
    const any = spread(all), F = makeMover(w, { walk: false }), seen = new Uint8Array(N), q = o.exits ? sky : [w.at(...nodes[0].map(Math.round))];
    for (const i of q) seen[i] = 1; for (let h = 0; h < q.length; h++) { F.from(q[h], false, false); for (let k = 0; k < F.n; k++) if (!seen[F.c[k]]) { seen[F.c[k]] = 1; q.push(F.c[k]); } }
    const D = spread(q);
    for (const [r, h] of [[4, 3], [3, 3], [2, 3], [1, 2]]) for (let k = 0; k < 9000; k++) {
      const cx = r + 3 + ((rand() * (NX - 2 * r - 6)) | 0), cz = r + 3 + ((rand() * (NZ - 2 * r - 6)) | 0), cy = 4 + ((rand() * (roof - h - 8)) | 0); let m = 255, lone = 255;
      for (let y = 0; y < h && m > o.sealed; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) { const i = w.at(cx + x, cy + y, cz + z); m = Math.min(m, D[i]); lone = Math.min(lone, any[i]); }
      if (m !== o.sealed + 1 || lone < m) continue;
      for (let y = 0; y < h; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) mat[w.at(cx + x, cy + y, cz + z)] = AIR;
      refreshSky(w); w.room = [cx, cy, cz, r, h];
      return w.at(cx, cy, cz);
    }
  }
  const M = makeMover(w, { walk: true }), dist = new Int32Array(N).fill(-1), q = new IntList();
  for (let i = 0; i < N; i++) if (w.sky[i] && mat[i] === AIR && M.canBe(i)) { dist[i] = 0; q.push(i); }
  let best = -1;
  for (let h = 0; h < q.n; h++) { const p = q.a[h]; if (!w.sky[p] && mat[p] === AIR) best = p; M.from(p, true, false); for (let k = 0; k < M.n; k++) { const c = M.c[k]; if (dist[c] < 0) { dist[c] = dist[p] + 1; q.push(c); } } }
  if (best >= 0 && dist[best] > 40) return best;
  if (o.exits && !again) { // 걸어서 나갈 길이 마땅치 않으면, 깊은 마디에서 "가장 적게 부수는 길"을 구해 그만큼만 터 준다
    for (let n = nodes.length - 1; n >= 0; n--) {
      const i = M.settle(w.at(...nodes[n].map(Math.round))); if (i < 0 || mat[i] !== AIR || w.sky[i]) continue;
      const r = search(w, { method: 'dig', start: i, rules: { walk: true } }); if (r.status !== 'found') continue;
      for (const c of r.digs) mat[c] = AIR; refreshSky(w); return pickStart(w, o, rand, nodes, roof, true);
    }
  }
  if (best >= 0) return best;
  for (let n = nodes.length - 1; n >= 0; n--) { const [x, y, z] = nodes[n].map(Math.round), i = M.settle(w.at(x, y, z)); if (i >= 0 && mat[i] === AIR && !w.sky[i]) return i; }
  for (let i = 0; i < N; i++) if (mat[i] === AIR && !w.sky[i] && M.canBe(i)) return i;
  for (let i = 0; i < N; i++) if (mat[i] === AIR && !w.sky[i]) return i;
  return -1;
}

root.CaveEngine = { AIR, ROCK, WATER, LAVA, LEAF, DIRT, DEEP, BUILT, ORE, NEVER, isSolid, SIZES, DEFAULT_GEN, DEFAULT_RULES, COST, hashSeed, makeWorld, refreshSky, makeMover, mouthDistance, search, walkBlind, run, simplify, cropRange, generate };
})(typeof globalThis !== 'undefined' ? globalThis : this);
