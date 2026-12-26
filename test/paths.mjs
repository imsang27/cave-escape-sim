import test from 'node:test'; import assert from 'node:assert/strict';
import { E, SEEDS, TYPES, W, S, gen, each, checkPath, naiveFlood, naiveMinDig, RULESETS } from './common.mjs';

export default (label, extra, least) => test(label + ': 찾은 길은 모두 이어져 있고 이동 규칙을 지킨다 (모든 방법, 양방향, 물·용암 포함)', () => {
  let found = 0, digs = 0;
  each({ exits: 2, ...extra }, (w, n) => {
    for (const rules of RULESETS) for (const back of [false, true]) for (const method of ['bfs', 'dijkstra', 'astar', 'dig', ...(back ? [] : ['wall', 'memory'])]) {
      const r = E.run(w, { method, start: w.start, rules, back }); if (r.status !== 'found') continue; found++;
      const name = `${n} ${JSON.stringify(rules)} ${method} ${back ? '들어감' : '나옴'}`;
      assert.equal(r.path[back ? r.path.length - 1 : 0], w.start, name); assert.ok(w.sky[r.path[back ? 0 : r.path.length - 1]], name);
      assert.ok(Number.isFinite(r.cost), name); checkPath(w, r.path, rules, r.digs, name); if (r.digs.length) digs++;
    }
  });
  assert.ok(found > 150 && digs > least, `표본이 너무 적음 ${found}/${digs}`);
});

