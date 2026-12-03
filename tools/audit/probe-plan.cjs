/* v3.10.0 探针：验证战前计划的目标优先级是否真的改变攻击分配。
   用「自爆单位」做验证对象，而不是看护：
   - 看护只在 rescue 任务出现（任务池 1/5），且被放在目标锚点旁（房间深处），
     opShoot 的候选池先按 zoneOf 过滤，深处敌人压根不进池，加权再高也选不中，
     测出来的「无变化」是假象。
   - 自爆单位（volatile）在任何任务都可能生成，且会主动逼近，必然进候选池。
   指标：打在该类目标身上的 engage 次数占全场的比例。 */
const path = require('path');
const ROOT = '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d78-02f4badde000/s3';
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

function play(seed, prio) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det:vp-' + seed, roster, 'high', { single: true });
  const m = JSON.parse(JSON.stringify(RUN.missionForNode(run, run.node)));
  const volatileIds = (m.enemies || []).filter(e => (e.traits || []).indexOf('volatile') >= 0).map(e => e.id);
  if (!volatileIds.length) return null;
  const es = m.entries || (m.floors && m.floors[0] && m.floors[0].entries) || [];
  const wood = es.find(e => e.door === 'wood') || es[0];
  const plan = {
    primaryEntry: wood ? wood.id : null, secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait', throwable: null, priority: prio
  };
  /* 必须用 hold 模式：aiDbg（含 prioHit 计数器）只在快照里，直接返回的 result 没有。
     这也是 v3.8.3 踩过的坑——不带 hold 的 sim 没有 done()/snapshot()。 */
  const sim = ENGINE.simulate(m, plan, loadout(), 'vp-' + seed + '-' + prio, roster, { realtime: true, hold: true });
  let guard = 0;
  while (!sim.done() && guard++ < 200000) sim.step(0.2);
  const r = sim.result() || {};
  const snap = sim.snapshot ? (sim.snapshot() || {}) : {};
  const dbg = snap.aiDbg || {};
  const all = (r.events || []).filter(e => e.kind === 'engage' && e.targetId);
  const onV = all.filter(e => volatileIds.indexOf(e.targetId) >= 0);
  const firstDown = (r.events || []).filter(e => e.kind === 'engage' && e.result === 'down')[0];
  return {
    n: all.length, v: onV.length,
    pct: all.length ? onV.length / all.length * 100 : 0,
    first: firstDown ? (volatileIds.indexOf(firstDown.targetId) >= 0 ? '自爆' : '其他') : '-',
    prioHit: dbg.prioHit || 0, prioPick: dbg.prioPick || 0
  };
}

let found = 0, up = 0, sumA = 0, sumB = 0;
console.log('== 自爆优先 vs 默认 ==');
for (let s = 0; s < 24 && found < 8; s++) {
  const a = play('s' + s, 'threat');
  if (!a) continue;
  const b = play('s' + s, 'volatile');
  found++;
  sumA += a.pct; sumB += b.pct;
  if (b.pct > a.pct + 0.5) up++;
  console.log(`  局${s} 默认 ${a.v}/${a.n}=${a.pct.toFixed(0)}%(偏${a.prioHit}/选${a.prioPick}) | 自爆优先 ${b.v}/${b.n}=${b.pct.toFixed(0)}%(偏${b.prioHit}/选${b.prioPick})${b.pct > a.pct ? '  ↑' : ''}`);
}
console.log(`\n  ${found} 局：平均占比 默认 ${(sumA / Math.max(1, found)).toFixed(1)}% → 自爆优先 ${(sumB / Math.max(1, found)).toFixed(1)}%（${up} 局上升）`);
