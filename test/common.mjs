// 시험이 함께 쓰는 것: 동굴 표본과, 엔진과 따로 짠 느리지만 단순한 검산기
import assert from 'node:assert/strict'; import '../src/engine.js';
const E = globalThis.CaveEngine, SEEDS = ['1', '2', '3', '동굴', '개미', 'x7'];
const TYPES = ['cave', 'ant'], W = { walk: true }, S = { walk: false };
const cache = new Map(), gen = o => { const k = JSON.stringify(o); if (!cache.has(k)) cache.set(k, E.generate({ size: 's', ...o })); return cache.get(k); };
const each = (o, f) => { for (const type of TYPES) for (const seed of SEEDS) f(gen({ type, seed, ...o }), `${type}/${seed}`); };

/* ---- 검산기: 칸 재료만 보고 이동 규칙을 다시 적은 것 ---- */
function checkPath(w, path, rules, digs = new Int32Array(0), name = '') {
  const R = { ...E.DEFAULT_RULES, ...rules }, dug = new Set(), all = new Set(digs), used = new Set();
  const m = (x, y, z) => x < 0 || y < 0 || z < 0 || x >= w.NX || y >= w.NY || z >= w.NZ ? 1 : dug.has(w.at(x, y, z)) ? 0 : w.mat[w.at(x, y, z)];
  const free = (x, y, z) => { const i = w.at(x, y, z); if (E.isSolid(m(x, y, z)) && all.has(i)) { dug.add(i); used.add(i); } const k = m(x, y, z); return k === 0 || (k === 2 && R.swim) || (k === 3 && !R.avoidLava); };
  const wet = (x, y, z) => m(x, y, z) === 2 || m(x, y, z) === 3, H = R.tall ? 2 : 1;
  for (let n = 0; n < path.length; n++) {
    const [x, y, z] = w.xyz(path[n]);
    if (n) {
      const [a, b, c] = w.xyz(path[n - 1]), side = Math.abs(x - a) + Math.abs(z - c), dy = y - b, at = `${name} ${n}번째 걸음 ${[a, b, c]} → ${[x, y, z]}`;
      if (!R.walk) assert.equal(side + Math.abs(dy), 1, at + ' 맞닿은 칸이 아님');
      else if (side === 0) { assert.ok(Math.abs(dy) === 1 && wet(a, b, c), at + ' 물 밖에서 위아래로 움직임'); }
      else {
        assert.equal(side, 1, at + ' 옆으로 두 칸 이상'); assert.ok(dy <= (R.step ? 1 : 0), at + ' 너무 높이 오름');
        if (dy > 0) assert.ok(free(a, b + H, c), at + ' 뛰어오를 머리 위가 막힘');
        if (dy < 0) { for (let h = y; h < b + H; h++) assert.ok(free(x, h, z), at + ' 떨어지는 길이 막힘'); assert.ok(-dy <= R.maxFall || wet(x, y, z), at + ' 너무 높은 낭떠러지'); }
      }
    }
    for (let h = 0; h < (R.walk ? H : 1); h++) assert.ok(free(x, y + h, z), `${name} 막힌 칸 ${[x, y + h, z]}`);
    if (R.walk) assert.ok(wet(x, y, z) || E.isSolid(m(x, y - 1, z)), `${name} 발밑이 빔 ${[x, y, z]}`);
  }
  assert.equal(used.size, all.size, name + ' 부순다고 한 칸과 실제로 부순 칸이 다름');
}
/* 검산기: 사전으로 짠 단순 번지기 */
function naiveFlood(w, start) {
  const D = new Map([[start, 0]]), q = [start]; let edge = false;
  for (const p of q) { const [x, y, z] = w.xyz(p); if (w.sky[p] && w.mat[p] === 0) return { len: D.get(p) + 1, D };
    for (const [a, b, c] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) { const X = x+a, Y = y+b, Z = z+c; if (X < 0 || Y < 0 || Z < 0 || X >= w.NX || Y >= w.NY || Z >= w.NZ) { edge = true; continue; }
      const i = w.at(X, Y, Z), k = w.mat[i]; if ((k === 0 || k === 2) && !D.has(i)) { D.set(i, D.get(p) + 1); q.push(i); } } }
  return { len: null, D, edge };
}
/* 검산기: 벽 1, 빈칸 0으로 치는 0-1 탐색으로 최소 부수기 수를 구한다 */
function naiveMinDig(w, start) {
  const D = new Int32Array(w.N).fill(1e9); let cur = [start], k = 0; D[start] = 0;
  while (cur.length) { const next = []; for (let h = 0; h < cur.length; h++) { const p = cur[h]; if (D[p] < k) continue; if (w.sky[p] && w.mat[p] === 0) return k; const [x, y, z] = w.xyz(p);
      for (const [a, b, c] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) { const X = x+a, Y = y+b, Z = z+c; if (X < 0 || Y < 0 || Z < 0 || X >= w.NX || Y >= w.NY || Z >= w.NZ) continue; const i = w.at(X, Y, Z), g = E.isSolid(w.mat[i]) ? 1 : 0; if (k + g < D[i]) { D[i] = k + g; (g ? next : cur).push(i); } } }
    cur = next; k++; }
  return null;
}

const RULESETS = [S, W, { walk: true, maxFall: 1 }, { walk: true, maxFall: 12 }, { walk: true, tall: false }, { walk: true, step: false }, { walk: true, swim: false }, { walk: true, avoidLava: false }, { walk: false, swim: false }];
export { E, SEEDS, TYPES, W, S, gen, each, checkPath, naiveFlood, naiveMinDig, RULESETS };
