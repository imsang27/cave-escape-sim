(function () {
'use strict';
const E = globalThis.CaveEngine, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], num = n => Math.round(n).toLocaleString('ko-KR');
const REAL = /*REAL*/null;
const METHODS = {
  bfs: { name: '번지기', sub: 'BFS', tip: '가까운 칸부터 고르게 번져 나갑니다' },
  dijkstra: { name: '비용 따지기', sub: '다익스트라', tip: '오르막과 물처럼 힘든 칸을 비싸게 치고, 싼 길부터 봅니다' },
  astar: { name: '출구 쪽 먼저', sub: 'A*', tip: '출구 위치를 미리 알 때, 가까워지는 쪽부터 봅니다' },
  dig: { name: '가장 적게 부수기', sub: '벽을 비싸게', tip: '벽을 부수는 값을 아주 비싸게 쳐서 가장 적게 부수는 길을 구합니다' },
  wall: { name: '오른손 벽 짚기', sub: '벽 따라가기', tip: '오른손을 벽에서 떼지 않고 걷습니다. 3차원에서는 맴돌 수 있습니다' },
  memory: { name: '기억하며 걷기', sub: '가까운 새 갈래로', tip: '지나온 곳을 기억하고 가장 가까운 안 가 본 갈래로 갑니다' }
};
const STATUS = { found: '찾음', none: '출구 없음', range: '범위 모자람', loop: '맴돎', trapped: '갇힘', limit: '걸음 한도', badstart: '설 수 없음' };
const PRESETS = [
  { id: 'open', name: '출구 있음', gen: {} }, { id: 'none', name: '출구 없음', gen: { exits: 0 } },
  { id: 'sealed', name: '얇은 벽에 막힘', gen: { sealed: 2 } }, { id: 'edge', name: '지도가 모자람', gen: { exits: 0, toEdge: true } },
  { id: 'real', name: '실제 동굴', real: true }
];
const SLIDERS = [['thick', '굴 굵기', .8, 1.6, .1, v => v.toFixed(1) + '배'], ['branches', '갈림길', 0, 14, 1, v => v + '개'], ['deadEnds', '막다른 길', 0, 14, 1, v => v + '개'], ['exits', '출구', 0, 5, 1, v => v ? v + '개' : '없음'], ['sealed', '시작 방을 막은 벽', 0, 3, 1, v => v ? v + '칸' : '없음'], ['water', '물 높이', 0, .5, .05, v => v ? Math.round(v * 100) + '%' : '없음'], ['lava', '용암 높이', 0, .3, .05, v => v ? Math.round(v * 100) + '%' : '없음']];

const S = { preset: 'open', real: false, gen: { ...E.DEFAULT_GEN }, rules: { ...E.DEFAULT_RULES }, back: false, crop: 100, method: 'bfs', w: null, start: -1, res: {}, verdict: null, t: 0, playing: false, level: 0, follow: true };
let view, job = 0, cur = null, slot = null, front = null, realWorld = null;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = () => new Promise(r => setTimeout(r, 0)), paint = () => new Promise(r => { const k = setTimeout(r, 120); requestAnimationFrame(() => setTimeout(() => { clearTimeout(k); r(); }, 0)); });

/* ---------- 재생할 때 "번지는 앞면"을 유지하는 목록 ---------- */
class Front {
  constructor(r) { this.r = r; const n = r.order.length; this.pos = new Int32Array(n).fill(-1); this.set = new Int32Array(n); this.xyz = new Float32Array(n * 3); this.byT = new Int32Array(r.steps + 2).fill(-1); if (!r.blind) for (let i = 0; i < n; i++) if (r.closeT[i] <= r.steps) this.byT[r.closeT[i]] = i; this.reset(); }
  reset() { this.n = 0; this.hi = 0; this.t = -1; this.pos.fill(-1); }
  to(t) {
    if (t < this.t) this.reset(); const { r, pos, set } = this;
    while (this.hi < r.order.length && r.openT[this.hi] <= t) { const i = this.hi++; if (!r.blind && r.closeT[i] > t) { pos[i] = this.n; set[this.n++] = i; } }
    if (!r.blind) for (let k = Math.max(0, this.t + 1); k <= t; k++) { const i = this.byT[k]; if (i >= 0 && pos[i] >= 0) { const p = pos[i], l = set[--this.n]; set[p] = l; pos[l] = p; pos[i] = -1; } }
    this.t = t;
  }
  // 벽 부수기는 벽 속까지 후보로 올리므로, 3차원에는 빈칸만 그린다
  points(w) { let c = 0; for (let k = 0; k < this.n; k++) { const i = this.r.order[this.set[k]]; if (E.isSolid(w.mat[i])) continue; const p = w.xyz(i); this.xyz[c++] = p[0]+.5; this.xyz[c++] = p[1]+.5; this.xyz[c++] = p[2]+.5; } this.shown = c / 3; return this.xyz; }
}

/* ---------- 세계 만들기 ---------- */
async function loadReal() {
  if (realWorld) return realWorld; const bin = Uint8Array.from(atob(REAL.gz), c => c.charCodeAt(0));
  const mat = new Uint8Array(await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  realWorld = E.makeWorld(...REAL.dim, mat, { origin: REAL.origin, minExitY: 58 - REAL.origin[1], real: true });
  const at = p => realWorld.at(...p.map((v, k) => v - REAL.origin[k])); realWorld.places = [['스포너 방', at(REAL.room)], ['큰 동굴 끝', at(REAL.cave_end)]]; realWorld.start = realWorld.places[0][1];
  return realWorld;
}
async function rebuild() {
  const my = ++job; S.playing = false; $('#busy').hidden = false; syncUI(); await paint(); if (my !== job) return;
  const w = S.real ? await loadReal() : E.generate(S.gen); if (my !== job) return;
  S.w = w; S.start = w.start; view.setWorld(w); S.level = w.xyz(S.start)[1]; $('#level').max = w.NY - 1; $('#busy').hidden = true;
  await solve(my);
}
const range = () => S.crop >= 100 ? null : E.cropRange(S.w, S.start, S.crop);
function compute(method, over = {}) {
  const blind = method === 'wall' || method === 'memory', rules = { ...S.rules, ...over, ...(blind ? { walk: true } : {}) }, start = rules.walk ? E.makeMover(S.w, rules).settle(S.start) : S.start;
  const r = E.run(S.w, { method, start, rules, range: range(), back: S.back && !blind }); r.walk = rules.walk; r.start = start; return r;
}
async function solve(my = ++job) {
  S.res = {}; S.verdict = null; cur = null; const blind = S.method === 'wall' || S.method === 'memory'; if (S.back && blind) S.method = 'bfs';
  view.setBox(range()); S.res[S.method] = compute(S.method); select(S.method, true); syncUI(); renderVerdict(); renderTable();
  for (const m of Object.keys(METHODS)) { if (S.res[m] || (S.back && (m === 'wall' || m === 'memory'))) continue; await wait(); if (my !== job) return; S.res[m] = compute(m); renderTable(); }
  await wait(); if (my !== job) return;
  const same = S.rules.walk; const v = { space: same ? compute('bfs', { walk: false }) : S.res.bfs }; await wait(); if (my !== job) return;
  v.walk = same ? S.res.bfs : compute('bfs', { walk: true }); v.dig = S.res.dig; S.verdict = v; renderVerdict();
}
function select(m, play) {
  S.method = m; cur = S.res[m]; if (!slot || slot.length !== S.w.N) slot = new Int32Array(S.w.N); slot.fill(-1); cur.order.forEach((c, i) => { slot[c] = i; });
  view.setResult(cur, slot, { ...S.rules, walk: cur.walk }); front = new Front(cur); S.trace = cur.path ? cur.path.length : 0; S.total = cur.steps + S.trace;
  $('#time').max = S.total; $('#tick').hidden = !S.trace; $('#tick').style.left = `calc(8px + (100% - 16px) * ${cur.steps / Math.max(1, S.total)} - 1px)`;
  S.t = 0; const still = calm && !S.used; S.playing = !!play && !still; if (still) S.t = S.total; S.used = true; renderRoute(); renderTable(); touch();
}

/* ---------- 재생 ---------- */
let stale = true; const touch = () => { stale = true; };
const speed = () => 2 ** +$('#speed').value;
function rate() { return S.t < cur.steps ? Math.max(2, cur.steps / Math.min(11, 3 + cur.steps / 500)) : S.trace / 3; }
function phase() {
  const T = Math.floor(S.t); if (T < cur.steps || !cur.steps) return cur.steps ? 'scan' : 'done'; if (cur.status !== 'found') return 'fail'; return S.t < S.total ? 'trace' : 'done';
}
let lastFrame = 0, clock = 0, wasShown = '';
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.1, (now - lastFrame) / 1000 || 0); lastFrame = now; if (!cur || !S.w) return;
  if (S.playing) { S.t = Math.min(S.total, S.t + dt * rate() * speed()); if (S.t >= S.total) { S.t = S.total; S.playing = false; } touch(); }
  if (view.opt.spin) { view.cam.yaw += dt * .12; view.dirty = true; }
  const flowing = S.trace && S.t >= S.total && !calm; if (flowing) clock += dt; if (stale) update();
  if (view.dirty || flowing) { view.dirty = false; draw(); }
}
function update() {
  stale = false; const T = Math.min(cur.steps, Math.floor(S.t)); front.to(T); { const a = front.points(S.w); view.setFront(a, front.shown); };
  const w = S.w, dots = [], add = i => { const p = w.xyz(i); dots.push([p[0]+.5, p[1]+(cur.walk?.8:.5), p[2]+.5]); }; if (cur.start >= 0) add(cur.start);
  if (cur.blind) { if (cur.trail.length) add(cur.trail[Math.min(T, cur.trail.length - 1)]); } else if (cur.path && T >= cur.steps) add(cur.goal); view.setDots(dots);
  if (S.follow && cur.order.length) { let i; if (S.t > cur.steps && cur.path) { const k = Math.min(S.trace - 1, Math.floor(S.t - cur.steps)); i = cur.path[S.back ? k : S.trace - 1 - k]; if (S.t >= S.total) i = cur.path[S.back ? S.trace - 1 : 0]; } else i = cur.blind ? cur.trail[Math.min(T, cur.trail.length - 1)] : cur.order[Math.max(0, front.hi - 1)]; S.level = w.xyz(i)[1]; $('#level').value = S.level; }
  const range = $('#time'); if (document.activeElement !== range || S.playing) range.value = S.t;
  range.setAttribute('aria-valuetext', `${num(S.t)} / ${num(S.total)}`);
  $('#playIcon').setAttribute('d', S.playing ? 'M4 3h3v10H4zM9 3h3v10H9z' : S.t >= S.total ? 'M8 2a6 6 0 1 0 6 6h-2a4 4 0 1 1-4-4v3l5-4-5-4z' : 'M4 2.5v11L13 8z'); $('#play').setAttribute('aria-label', S.playing ? '멈춤' : '재생');
  $('#nums').innerHTML = [['단계', num(T)], [cur.blind ? '밟은 칸' : '본 칸', num(front.hi)], ['닿은 벽면', num(view.wallCum[Math.min(T, view.wallCum.length - 1)])], cur.blind ? null : ['앞면', num(front.n)], cur.path && S.t > cur.steps ? ['되짚은 길', num(Math.min(S.trace, S.t - cur.steps)) + '칸'] : null].filter(Boolean).map(([a, b]) => `<span>${a}<b>${b}</b></span>`).join('');
  say(); drawSlice(); view.dirty = true;
}
function say() {
  const p = phase(), blind = cur.blind, from = S.back ? '지상에서 안쪽으로' : '안쪽에서 지상으로'; let a, b;
  if (cur.status === 'badstart') { a = '이곳에서는 시작할 수 없습니다'; b = '단면에서 다른 빈칸을 눌러 주세요.'; }
  else if (p === 'scan') { a = blind ? '눈앞만 보고 걷는 중' : S.method === 'dig' ? '벽을 부술 값을 따지며 번지는 중' : '이어진 빈칸으로 번지는 중'; b = METHODS[S.method].tip + '.'; }
  else if (p === 'trace') { a = blind ? '맴돈 부분을 걷어 내는 중' : '출구에 닿아 온 길을 되짚는 중'; b = blind ? '헤맨 걸음을 빼고 이어지는 길만 남깁니다.' : '칸마다 적어 둔 "어디서 왔는지"를 거꾸로 따라갑니다.'; }
  else if (p === 'fail') [a, b] = { none: ['출구 없음', '이어진 빈칸을 모두 봤지만 바깥에 닿지 않았습니다.'], range: ['범위가 모자람', '번지다가 아는 범위의 끝에 닿았습니다. 길이 없다고 말할 수 없습니다.'], loop: ['같은 곳을 맴돎', '같은 칸에 같은 방향으로 다시 왔습니다. 벽이 기둥처럼 떨어져 있으면 이렇게 됩니다.'], trapped: ['갇힘', '뛰어내린 뒤 다시 올라올 수 없는 곳만 남았습니다.'], limit: ['걸음 한도', '정해 둔 걸음 수를 다 썼습니다.'] }[cur.status];
  else { a = `${from} ${num(cur.path.length - 1)}걸음`; b = S.method === 'dig' ? (cur.digs.length ? `벽 ${cur.digs.length}칸을 부수면 이어집니다.` : '부수지 않아도 이어집니다.') : blind ? `실제로는 ${num(cur.steps)}걸음을 헤맸습니다.` : `이어진 칸 ${num(cur.seen)}개를 보고 찾았습니다.`; }
  const h = `${a}<small>${b}</small>`; if (h !== wasShown) { $('#say').innerHTML = h; wasShown = h; }
}
function draw() {
  const k = S.t - cur.steps, n = S.trace; let lo = 1, hi = 0;
  if (n && k > 0) { if (S.back) { lo = -1; hi = k; } else { lo = n - 1 - k; hi = n; } }
  view.draw({ t: Math.floor(S.t), lo, hi, dim: n ? Math.min(.55, Math.max(0, k / n) * .55) : 0, flow: S.t >= S.total ? 1 : 0, dug: k > 0 }, clock);
  const g = $('#gl'), put = (el, i, up) => { if (i == null || i < 0) { el.hidden = true; return; } const p = S.w.xyz(i), q = view.project([p[0]+.5, p[1]+1+up, p[2]+.5]); el.hidden = !q || q[0] < .02 || q[0] > .98 || q[1] < .03 || q[1] > .98; if (q) el.style.transform = `translate(${q[0]*g.clientWidth}px,${q[1]*g.clientHeight}px) translate(-50%,calc(-100% - 16px))`; };
  put($('#mStart'), cur.start, 0); put($('#mExit'), cur.path && S.t >= cur.steps ? cur.goal : -1, 0); $('#needle').setAttribute('transform', `rotate(${view.cam.yaw * 180 / Math.PI})`); $('#needle text').setAttribute('transform', `rotate(${-view.cam.yaw * 180 / Math.PI} 0 -26)`);
}

/* ---------- 단면 ---------- */
let img = null;
function drawSlice() {
  const w = S.w, c = $('#slice'), g = c.getContext('2d'), { NX, NZ, mat } = w, y = S.level, T = Math.floor(S.t), base = y * NX * NZ, H = cur.walk && S.rules.tall ? 2 : 1;
  if (c.width !== NX || c.height !== NZ) { c.width = NX; c.height = NZ; img = null; const k = Math.min(314 / NX, 380 / NZ); c.style.width = NX * k + 'px'; c.style.height = NZ * k + 'px'; } if (!img) img = g.createImageData(NX, NZ);
  const D = img.data, far = view.far, ramp = [[92,219,184],[33,158,184],[51,97,184],[92,69,158]], r = range(), L = NX * NZ;
  const seen = i => { let s = slot[i]; if (s >= 0 && cur.openT[s] <= T) return s; if (H === 2 && i >= L) { s = slot[i - L]; if (s >= 0 && cur.openT[s] <= T) return s; } return -1; };
  for (let z = 0, k = 0; z < NZ; z++) for (let x = 0; x < NX; x++, k++) {
    const i = base + k, m = mat[i], s = seen(i); let q;
    if (E.isSolid(m) && s < 0) { const e = (x && seen(i-1) >= 0) || (x < NX-1 && seen(i+1) >= 0) || (z && seen(i-NX) >= 0) || (z < NZ-1 && seen(i+NX) >= 0); q = e ? [176,170,154] : m === E.DIRT ? [52,43,33] : m === E.LEAF ? [30,46,30] : [30,38,47]; }
    else if (s >= 0) { if (cur.closeT[s] > T) q = E.isSolid(m) ? [122,92,40] : [255,178,66]; else { const u = Math.min(.999, cur.far[s] / far) * 3, a = ramp[u|0], b = ramp[(u|0)+1], f = u % 1; q = a.map((v, j) => v + (b[j] - v) * f); if (E.isSolid(m)) q = q.map(v => v * .35 + 14); } }
    else q = m === E.WATER ? [32,72,120] : m === E.LAVA ? [190,70,26] : w.sky[i] ? [112,142,166] : [82,94,106];
    const o = r && (x < r[0] || x > r[3] || z < r[2] || z > r[5] || y < r[1] || y > r[4]) ? .35 : 1; D[k*4] = q[0]*o; D[k*4+1] = q[1]*o; D[k*4+2] = q[2]*o; D[k*4+3] = 255;
  }
  const dot = (i, q, f = 1) => { const p = w.xyz(i), k = (p[2] * NX + p[0]) * 4; for (let j = 0; j < 3; j++) D[k+j] = D[k+j] * (1 - f) + q[j] * f; };
  if (cur.path && S.t > cur.steps) { const n = Math.min(S.trace, S.t - cur.steps); for (let k = 0; k < n; k++) { const i = cur.path[S.back ? k : S.trace - 1 - k], d = Math.abs(w.xyz(i)[1] - y); dot(i, [255,111,86], d < H ? 1 : .32); } for (const i of cur.digs) if (Math.abs(w.xyz(i)[1] - y) < 1) dot(i, [180,140,255]); }
  if (cur.start >= 0) dot(cur.start, [255,255,255], Math.abs(w.xyz(cur.start)[1] - y) < 2 ? 1 : .55); if (cur.blind && cur.trail.length) dot(cur.trail[Math.min(T, cur.trail.length-1)], [255,178,66]);
  g.putImageData(img, 0, 0); $('#levelOut').textContent = y + w.origin[1]; view.opt.cut = $('#cut').checked ? y : 1e9;
}

/* ---------- 결과 글과 표 ---------- */
function renderVerdict() {
  const v = S.verdict; if (!v) { $('#verdict').innerHTML = '<p>따져 보는 중</p>'; return; }
  const word = r => r.status === 'found' ? ['예', 'yes'] : r.status === 'range' ? ['모름 (범위 끝)', 'unk'] : r.status === 'badstart' ? ['설 수 없는 칸', 'unk'] : ['아니요', 'no'];
  const d = v.dig, digs = d.status === 'found' ? [d.digs.length ? `${d.digs.length}칸` : '필요 없음', 'dig'] : ['못 구함', 'unk'], sp = v.space.status, wk = v.walk.status;
  const head = sp === 'range' ? '범위가 모자라서 아직 답할 수 없습니다. 범위를 넓혀 다시 봐야 합니다.' : sp !== 'found' ? (d.status === 'found' ? `닫힌 공간입니다. 벽을 ${d.digs.length}칸 부수면 나갈 수 있습니다.` : '닫힌 공간입니다.') : wk === 'found' ? '걸어서 나갈 수 있는 길이 있습니다.' : '공간은 이어졌지만 그대로 걸어서는 갈 수 없습니다.';
  $('#verdict').innerHTML = `<p>${S.back ? head.replace('나갈', '들어갈') : head}</p><dl>` + [['공간이 지상까지 이어졌나', word(v.space)], [S.back ? '걸어서 들어올 수 있나' : '걸어서 나갈 수 있나', word(v.walk)], [`부술 벽 (${S.rules.walk ? '걸을 때' : '공간만'})`, digs]].map(([a, [b, c]]) => `<dt>${a}</dt><dd class="${c}">${b}</dd>`).join('') + '</dl>';
}
function renderTable() {
  const max = Math.max(1, ...Object.values(S.res).map(r => r.seen)), row = m => { const M = METHODS[m], r = S.res[m]; if (S.back && (m === 'wall' || m === 'memory')) return `<tr><td>${M.name}<small>${M.sub}</small></td><td colspan="3"><small>밖에서 들어올 때는 해당 없음</small></td></tr>`;
    const c = r ? r.status === 'found' ? 'yes' : r.status === 'range' ? 'unk' : 'no' : ''; return `<tr data-m="${m}" aria-selected="${S.method === m}" title="${M.tip}"><td><button>${M.name}</button><small>${M.sub}</small></td><td>${r ? num(r.seen) + `<i class="meter" style="width:${Math.max(3, r.seen / max * 46)}px"></i>` : '…'}</td><td>${r ? num(r.steps) : ''}</td><td>${!r ? '' : r.path ? num(r.path.length - 1) + (r.digs.length ? `<small class="dig">${r.digs.length}칸 부숨</small>` : r.method === 'bfs' || r.blind ? '' : `<small>비용 ${num(r.cost / 10)}</small>`) : `<span class="${c}">${STATUS[r.status]}</span>`}</td></tr>`; };
  $('#cmp').innerHTML = `<thead><tr><th>방법</th><th>본 칸</th><th>단계</th><th>길 길이</th></tr></thead><tbody><tr><th colspan="4">지도를 전부 아는 경우</th></tr>${['bfs', 'dijkstra', 'astar', 'dig'].map(row).join('')}<tr><th colspan="4">눈앞만 아는 경우 (늘 걷기 규칙으로)</th></tr>${['wall', 'memory'].map(row).join('')}</tbody>`;
  $('#cmpNote').textContent = '두 묶음은 서로 다른 문제입니다. 위는 머릿속 계산이고 단계는 살펴본 횟수, 아래는 실제로 걸은 걸음 수입니다. 줄을 누르면 그 방법을 재생합니다.';
}
function renderRoute() {
  const el = $('#route'); if (!cur.path) { el.innerHTML = '<li class="none">찾은 길이 없습니다.</li>'; return; }
  const w = S.w, K = E.simplify(w, cur.path), dug = new Set(cur.digs), names = ['동', '남동', '남', '남서', '서', '북서', '북', '북동'], L = w.NX * w.NZ;
  el.innerHTML = K.map((k, n) => { const p = w.xyz(cur.path[k]), c = p.map((v, j) => v + w.origin[j]).join(', '); if (!n) return `<li>${S.back ? '지상 입구' : '시작'}<span>${c}</span></li>`;
    const q = w.xyz(cur.path[K[n-1]]), dx = p[0]-q[0], dy = p[1]-q[1], dz = p[2]-q[2], h = Math.round(Math.hypot(dx, dz)), t = []; if (h) t.push(`${names[Math.round(Math.atan2(dz, dx) / (Math.PI/4) + 8) % 8]}쪽 ${h}칸`); if (dy) t.push(`${Math.abs(dy)}칸 ${dy > 0 ? '위로' : '아래로'}`);
    let g = 0; if (dug.size) for (let j = K[n-1] + 1; j <= k; j++) if (dug.has(cur.path[j]) || (cur.walk && dug.has(cur.path[j] + L))) g++; return `<li><div>${t.join(', ') || '제자리'}${n === K.length - 1 ? (S.back ? ' → 도착' : ' → 지상') : ''}${g ? ' <em>벽 부수기</em>' : ''}</div><span>${c}</span></li>`; }).join('');
}

/* ---------- 조작 ---------- */
function press(box, v) { box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === String(v))); }
function syncUI() {
  press($('#presets'), S.preset); $$('[data-gen]').forEach(b => press(b, S.gen[b.dataset.gen])); $('#seed').value = S.gen.seed; $('#toEdge').checked = S.gen.toEdge;
  for (const [k, , , , , f] of SLIDERS) { $('#g-' + k).value = S.gen[k]; $('#o-' + k).textContent = f(+S.gen[k]); }
  $('#genBox').hidden = S.real; $('#realBox').hidden = !S.real; if (S.real && realWorld) press($('#places'), realWorld.places.findIndex(p => p[1] === S.start)); press($('#mode'), S.rules.walk ? 'walk' : 'space'); $('#walkRules').classList.toggle('off', !S.rules.walk); $('#walkRules').inert = !S.rules.walk;
  $$('[data-rule]').forEach(c => { c.checked = S.rules[c.dataset.rule]; }); $('#maxFall').value = S.rules.maxFall; $('#maxFallOut').textContent = S.rules.maxFall + '칸'; press($('#dir'), S.back ? 'in' : 'out');
  $('#crop').value = S.crop; $('#cropOut').textContent = S.crop >= 100 ? '전체' : S.crop + '%'; $('#spin').checked = view.opt.spin; $('#follow').checked = S.follow;
  $('#near').value = view.opt.near * 100; $('#land').value = view.opt.land * 100; showView();
}
const pct = v => v ? Math.round(v * 100) + '%' : '투명'; function showView() { $('#nearOut').textContent = pct(view.opt.near); $('#landOut').textContent = pct(view.opt.land); $('#speedOut').textContent = `${+speed().toFixed(2)}배`; }
let later = 0; const soon = f => { clearTimeout(later); later = setTimeout(f, 160); };
function seek(t) { S.t = Math.max(0, Math.min(S.total, t)); S.playing = false; touch(); }
function toggle() { if (!cur) return; if (S.t >= S.total) S.t = 0; S.playing = !S.playing; touch(); }

function wire() {
  $('#presets').innerHTML = PRESETS.map(p => `<button data-v="${p.id}">${p.name}</button>`).join('');
  $('#genSliders').innerHTML = SLIDERS.map(([k, n, a, b, s]) => `<div class="field"><label for="g-${k}">${n}<output id="o-${k}"></output></label><input id="g-${k}" type="range" min="${a}" max="${b}" step="${s}"></div>`).join('');
  $('#presets').onclick = e => { const p = PRESETS.find(p => p.id === e.target.dataset.v); if (!p) return; S.preset = p.id; S.real = !!p.real; S.crop = 100; if (!p.real) S.gen = { ...S.gen, exits: 2, sealed: 0, toEdge: false, ...p.gen }; S.method = p.id === 'sealed' || p.real ? 'dig' : 'bfs'; rebuild(); };
  const regen = () => { S.preset = ''; S.real = false; rebuild(); };
  $$('[data-gen]').forEach(b => { b.onclick = e => { if (!e.target.dataset.v) return; S.gen[b.dataset.gen] = e.target.dataset.v; const p = S.preset; regen(); S.preset = p; syncUI(); }; });
  $('#places').onclick = e => { if (!e.target.dataset.v || !realWorld) return; S.start = realWorld.places[+e.target.dataset.v][1]; S.method = e.target.dataset.v === '0' ? 'dig' : 'bfs'; solve(); };
  const setSeed = v => { S.gen.seed = v; const p = S.preset; regen(); S.preset = p; syncUI(); };
  $('#seed').onchange = e => setSeed(e.target.value.trim() || '동굴'); $('#reroll').onclick = () => setSeed(String(Math.floor(Math.random() * 1e6)));
  for (const [k, , , , , f] of SLIDERS) $('#g-' + k).oninput = e => { S.gen[k] = +e.target.value; $('#o-' + k).textContent = f(S.gen[k]); soon(regen); };
  $('#toEdge').onchange = e => { S.gen.toEdge = e.target.checked; regen(); };
  $('#mode').onclick = e => { if (e.target.dataset.v) { S.rules.walk = e.target.dataset.v === 'walk'; solve(); } }; $('#dir').onclick = e => { if (e.target.dataset.v) { S.back = e.target.dataset.v === 'in'; solve(); } };
  $$('[data-rule]').forEach(c => { c.onchange = () => { S.rules[c.dataset.rule] = c.checked; solve(); }; });
  $('#maxFall').oninput = e => { S.rules.maxFall = +e.target.value; $('#maxFallOut').textContent = S.rules.maxFall + '칸'; soon(() => solve()); };
  $('#crop').oninput = e => { S.crop = +e.target.value; $('#cropOut').textContent = S.crop >= 100 ? '전체' : S.crop + '%'; soon(() => solve()); };
  $('#near').oninput = e => { view.opt.near = e.target.value / 100; view.dirty = true; showView(); }; $('#land').oninput = e => { view.opt.land = e.target.value / 100; view.dirty = true; showView(); };
  $('#spin').onchange = e => { view.opt.spin = e.target.checked; view.dirty = true; }; view.onspin = () => { $('#spin').checked = false; }; $('#resetCam').onclick = () => view.fit(); $('#speed').oninput = showView;
  $('#play').onclick = toggle; $('#first').onclick = () => seek(0); $('#last').onclick = () => seek(S.total); $('#prev').onclick = () => seek(Math.ceil(S.t) - 1); $('#next').onclick = () => seek(Math.floor(S.t) + 1); $('#time').oninput = e => seek(+e.target.value);
  $('#level').oninput = e => { S.level = +e.target.value; S.follow = false; $('#follow').checked = false; touch(); }; $('#follow').onchange = e => { S.follow = e.target.checked; touch(); }; $('#cut').onchange = touch;
  $('#slice').onclick = e => { const r = e.target.getBoundingClientRect(), x = Math.min(S.w.NX - 1, Math.floor((e.clientX - r.left) / r.width * S.w.NX)), z = Math.min(S.w.NZ - 1, Math.floor((e.clientY - r.top) / r.height * S.w.NZ)), i = S.w.at(x, S.level, z); if (E.isSolid(S.w.mat[i])) return; S.start = i; solve(); };
  $('#cmp').onclick = e => { const r = e.target.closest('[data-m]'); if (r && S.res[r.dataset.m]) { const f = document.activeElement.closest && document.activeElement.closest('[data-m]'); select(r.dataset.m, true); if (f) { const b = $(`[data-m="${r.dataset.m}"] button`); b && b.focus(); } } };
  addEventListener('keydown', e => { if (e.target.matches('input,button,summary') || e.ctrlKey || e.metaKey) return; if (e.code === 'Space') { e.preventDefault(); toggle(); } else if (e.code === 'ArrowRight') { e.preventDefault(); $('#next').click(); } else if (e.code === 'ArrowLeft') { e.preventDefault(); $('#prev').click(); } });
  new ResizeObserver(() => { view.dirty = true; }).observe($('#gl'));
}
try { view = new View3D($('#gl')); } catch (e) { $('#busy').hidden = false; $('#busy').textContent = '이 브라우저에서는 3차원 보기를 열 수 없습니다: ' + e.message; throw e; }
globalThis.APP = { S, view, seek, get cur() { return cur; } };
wire(); rebuild(); requestAnimationFrame(frame);
})();
