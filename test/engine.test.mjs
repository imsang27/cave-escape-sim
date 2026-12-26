// 실행: node --test test/*.test.mjs  (파일끼리 동시에 돈다)
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import zlib from 'node:zlib';
import { E, SEEDS, TYPES, W, S, gen, each, checkPath, naiveFlood, naiveMinDig, RULESETS } from './common.mjs';

test('같은 시드면 같은 동굴, 다른 시드면 다른 동굴', () => {
  for (const type of TYPES) for (const extra of [{}, { sealed: 2 }, { toEdge: true, exits: 0 }, { water: .3, lava: .1 }]) {
    const o = { type, seed: '같은값', size: 's', ...extra }, a = E.generate(o), b = E.generate(o), c = E.generate({ ...o, seed: '다른값' });
    assert.deepEqual(a.mat, b.mat); assert.equal(a.start, b.start); assert.notDeepEqual(a.mat, c.mat);
  }
});

test('출구가 있는 동굴: 번지기가 단순 검산기와 같은 길이로 출구를 찾는다', () => each({ exits: 2 }, (w, n) => {
  const r = E.run(w, { method: 'bfs', start: w.start, rules: S }); assert.equal(r.status, 'found', n);
  assert.equal(r.path.length, naiveFlood(w, w.start).len, n); assert.equal(r.path[0], w.start);
}));
test('출구가 있는 동굴: 기본 규칙으로 걸어서도 나갈 수 있다', () => each({ exits: 2 }, (w, n) => assert.equal(E.run(w, { method: 'bfs', start: w.start, rules: W }).status, 'found', n)));

test('출구가 없는 동굴: "출구 없음"이고, 이어진 칸을 빠짐없이 봤다', () => each({ exits: 0 }, (w, n) => {
  const f = naiveFlood(w, w.start); assert.equal(f.len, null, n); assert.equal(f.edge, false, n);
  for (const method of ['bfs', 'dijkstra', 'astar', 'memory']) { const r = E.run(w, { method, start: w.start, rules: S }); assert.equal(r.status, 'none', n + method); assert.equal(r.seen, f.D.size, n + method); }
}));

test('벽 1~3칸으로 막힌 방: 그냥은 못 나가고, 꼭 그 두께만큼만 부순다', () => { for (const sealed of [1, 2, 3]) each({ exits: 2, sealed }, (w, n) => {
  assert.equal(E.run(w, { method: 'bfs', start: w.start, rules: S }).status, 'none', n);
  const r = E.run(w, { method: 'dig', start: w.start, rules: S });
  assert.equal(r.status, 'found', n); assert.equal(r.digs.length, naiveMinDig(w, w.start), n); assert.equal(r.digs.length, sealed, n); checkPath(w, r.path, S, r.digs, n);
}); });

test('범위 끝에 닿는 동굴: "출구 없음"이 아니라 "범위가 모자람"', () => each({ exits: 0, toEdge: true }, (w, n) => { for (const method of ['bfs', 'dijkstra', 'astar', 'memory']) assert.equal(E.run(w, { method, start: w.start, rules: S }).status, 'range', n + method); }));
test('출구가 있어도 탐색 범위를 좁게 자르면 "범위가 모자람"', () => each({ exits: 2 }, (w, n) => {
  const r = E.run(w, { method: 'bfs', start: w.start, rules: S, range: E.cropRange(w, w.start, 25) }); assert.equal(r.status, 'range', n);
  assert.equal(E.run(w, { method: 'bfs', start: w.start, rules: S, range: E.cropRange(w, w.start, 100) }).status, 'found', n);
}));

test('뒤집은 이동은 원래 이동과 정확히 짝이 맞는다', () => {
  for (const type of TYPES) for (const rules of RULESETS) for (const digging of [false, true]) {
    const w = gen({ type, seed: '1', exits: 2, water: .3, lava: .1 }), M = E.makeMover(w, rules), r = E.run(w, { method: 'bfs', start: w.start, rules });
    const from = new Map(); let n = 0;
    const cells = r.order.filter((_, k) => k % 3 === 0).slice(0, 1500);
    for (const p of cells) { M.from(p, false, digging); for (let k = 0; k < M.n; k++) { const key = p + '>' + M.c[k]; from.set(key, Math.min(from.get(key) ?? Infinity, M.w[k])); } }
    for (const [key, cost] of from) { const [p, q] = key.split('>').map(Number); M.from(q, true, digging); let best = Infinity; for (let k = 0; k < M.n; k++) if (M.c[k] === p) best = Math.min(best, M.w[k]); assert.equal(best, cost, `${type} ${JSON.stringify(rules)} 파기=${digging} ${w.xyz(p)}→${w.xyz(q)}`); n++; }
    for (const q of cells) { M.from(q, true, digging); const back = Array.from(M.c.slice(0, M.n)); for (const p of back) { M.from(p, false, digging); assert.ok(M.c.slice(0, M.n).includes(q), `거꾸로에만 있음 ${w.xyz(p)}→${w.xyz(q)} ${JSON.stringify(rules)} 파기=${digging}`); } }
    assert.ok(n > 0 || !r.order.length);
  }
});

test('A*는 다익스트라와 같은 비용을 찾고, 더 많이 보지 않는다', () => { let less = 0; each({ exits: 2, water: .2 }, (w, n) => { for (const rules of [S, W]) for (const back of [false, true]) {
  const d = E.run(w, { method: 'dijkstra', start: w.start, rules, back }), a = E.run(w, { method: 'astar', start: w.start, rules, back });
  assert.equal(a.status, d.status, n); assert.equal(a.cost, d.cost, n); assert.ok(a.steps <= d.steps * 1.02 + 5, `${n} ${a.steps} ${d.steps}`); if (a.steps < d.steps) less++;
} }); assert.ok(less > 20); });

test('들어가는 길과 나오는 길은 다를 수 있다 (낭떠러지)', () => {
  // 위쪽 선반에서 4칸 아래 방으로 뛰어내릴 수만 있는 작은 동굴
  const NX = 9, NY = 12, NZ = 5, mat = new Uint8Array(NX * NY * NZ).fill(1), at = (x, y, z) => (y * NZ + z) * NX + x;
  for (let y = 7; y < NY; y++) mat[at(1, y, 2)] = 0; for (let x = 1; x < 5; x++) for (let y = 7; y < 10; y++) mat[at(x, y, 2)] = 0; for (let x = 5; x < 8; x++) for (let y = 3; y < 10; y++) mat[at(x, y, 2)] = 0;
  const w = E.makeWorld(NX, NY, NZ, mat), start = at(7, 3, 2), rules = { walk: true, maxFall: 4 };
  assert.equal(E.run(w, { method: 'bfs', start, rules }).status, 'none'); const r = E.run(w, { method: 'bfs', start, rules, back: true });
  assert.equal(r.status, 'found'); checkPath(w, r.path, rules); assert.equal(E.run(w, { method: 'bfs', start, rules: { walk: true, maxFall: 3 }, back: true }).status, 'none');
  assert.equal(E.run(w, { method: 'bfs', start, rules: S }).status, 'found');
});

test('탐색 기록은 재생할 수 있는 순서로 남는다', () => each({ exits: 2 }, (w, n) => { for (const method of ['bfs', 'astar', 'dig', 'memory']) {
  const r = E.run(w, { method, start: w.start, rules: S }); assert.equal(new Set(r.order).size, r.order.length, n);
  for (let i = 0; i < r.order.length; i++) { if (i) assert.ok(r.openT[i] >= r.openT[i - 1], n); assert.ok(r.closeT[i] >= r.openT[i], n); }
} }));

test('실제 동굴: 방은 504칸으로 닫혀 있고 2칸을 부수면 나간다. 동굴 끝은 지상까지 이어진다', () => {
  const J = JSON.parse(fs.readFileSync(new URL('../src/real.json', import.meta.url)));
  const w = E.makeWorld(...J.dim, new Uint8Array(zlib.gunzipSync(Buffer.from(J.gz, 'base64'))), { origin: J.origin, minExitY: 58 - J.origin[1] });
  const at = p => w.at(...p.map((v, k) => v - J.origin[k])), pos = i => w.xyz(i).map((v, k) => v + J.origin[k]);
  const room = E.run(w, { method: 'bfs', start: at(J.room), rules: S }); assert.equal(room.status, 'none'); assert.equal(room.seen, 504);
  const dig = E.run(w, { method: 'dig', start: at(J.room), rules: S }); assert.equal(dig.status, 'found'); assert.equal(dig.digs.length, 2); checkPath(w, dig.path, S, dig.digs, '방');
  const end = E.run(w, { method: 'bfs', start: at(J.cave_end), rules: S }); assert.equal(end.status, 'found'); checkPath(w, end.path, S);
  const g = pos(end.goal), e = J.surface_entrance; assert.ok(Math.hypot(...g.map((v, k) => v - e[k])) < 10, `입구에서 멀다 ${g}`);
  for (const back of [false, true]) { const r = E.run(w, { method: 'dig', start: E.makeMover(w, W).settle(at(J.room)), rules: W, back }); assert.equal(r.status, 'found'); assert.ok(r.digs.length > 0); checkPath(w, r.path, W, r.digs, '방 걷기'); }
});
