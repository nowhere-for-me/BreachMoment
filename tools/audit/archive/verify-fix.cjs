/* 验证 blastRisk 与破片手雷是否真正触发 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => ({
  id: o.id, callsign: 'BR-04-' + (i + 1), name: 'OP' + i, role: o.role,
  weapon: o.weapon, acc: o.acc, exposure: o.exposure, cls: ['assault', 'breacher', 'assault', 'gunner'][i]
}));

function findMission(id, seed) {
  const run = RUN.createRun(RUN.defaultMeta(), 'v', roster, 'standard');
  run.seed = seed;
  run.layers = RUN.buildMap(seed);
  for (const n of run.layers.flat()) {
    if (n.missionId === id) {
      const m = RUN.missionForNode(run, n);
      if (m) return { run, node: n, m };
    }
  }
  return null;
}

/* ---------- 1. blastRisk ---------- */
console.log('===== blastRisk =====');
[['ward', '人质'], ['whitenoise', '抓捕目标']].forEach(([id, label]) => {
  let near = 0, far = 0, death = 0, survived = 0, trials = 0, noRiskCfg = 0;
  for (let s = 0; s < 120; s++) {
    const found = findMission(id, 'blast-' + s);
    if (!found) continue;
    const { m } = found;
    if (!m.blastRisk) { noRiskCfg++; continue; }
    // 目标到薄墙距离
    const target = m.hostage || m.hvt;
    const wall = ENGINE.findEntry(m, 'breach');
    const d = target && wall ? Math.hypot(target.x - wall.x, target.y - wall.y) : 999;
    if (d <= 32) near++; else far++;
    const loadout = { breachTool: 'explosive', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
    const plan = {
      primaryEntry: 'breach', secondaryEntry: null, formation: 'file',
      sniper: false, suppression: false, throwable: null, timing: 'wait'
    };
    for (let k = 0; k < 40; k++) {
      const sim = ENGINE.simulate(m, plan, loadout, 'blast-run-' + s + '-' + k, roster, {});
      if (!sim.valid) continue;
      trials++;
      const down = sim.events.find((e) =>
        (e.kind === 'hostageDown' || e.kind === 'hvtDown') && e.cause === 'blast');
      if (down) death++; else survived++;
    }
  }
  console.log(`${id}（${label}）: 目标靠近薄墙 ${near}/${near + far} 次，缺配置 ${noRiskCfg}`);
  console.log(`  爆破致死 ${death}/${trials} = ${(death / Math.max(1, trials) * 100).toFixed(2)}%`);
});

/* ---------- 2. frag 可达性 ---------- */
console.log('\n===== 破片手雷可达性 =====');
for (const id of ['ward', 'whitenoise', 'belfry']) {
  const found = findMission(id, 'frag-seed');
  if (!found) continue;
  const { m } = found;
  const al = RUN.autoLoadout(m, 'rescue', roster);
  const before = RUN.costOf(al.loadout);
  const can = RUN.canIssueThrowable(m, al.loadout, 'frag');
  const plan = RUN.autoPlan(m, 'rescue', al.loadout, roster).plan;
  const ok = RUN.applyThrowableVeto(plan, al.loadout, 'frag', m);
  const after = RUN.costOf(al.loadout);
  let triggered = false;
  if (ok) {
    for (let k = 0; k < 60; k++) {
      const sim = ENGINE.simulate(m, plan, al.loadout, 'frag-run-' + k, roster, {});
      if (sim.valid) {
        const ev = sim.events.find((e) => e.kind === 'frag');
        if (ev) { triggered = true; break; }
      }
    }
  }
  console.log(`${id}: 预算 ${m.budget}，配发前 ${before}，可申请=${can}，申请后 ${after}，实际投出=${triggered}`);
  // 归还是否退预算
  const plan2 = RUN.autoPlan(m, 'rescue', al.loadout, roster).plan;
  RUN.applyThrowableVeto(plan2, al.loadout, null, m);
  console.log(`  点「不使用」后成本 ${RUN.costOf(al.loadout)}（应回到 ${before}）`);
}

/* ---------- 3. 敌人数上限 ---------- */
console.log('\n===== 敌人数上限与位置 =====');
let maxSeen = 0, overlap = 0, count8 = 0;
for (let s = 0; s < 200; s++) {
  const run = RUN.createRun(RUN.defaultMeta(), 'max', roster, 'containment');
  run.seed = 'max-' + s;
  run.layers = RUN.buildMap(run.seed);
  run.layers.flat().forEach((n) => {
    if (!n.missionId) return;
    const m = RUN.missionForNode(run, n);
    if (!m || !m.enemies) return;
    maxSeen = Math.max(maxSeen, m.enemies.length);
    if (m.enemies.length >= 8) count8++;
    for (let i = 0; i < m.enemies.length; i++) {
      for (let j = i + 1; j < m.enemies.length; j++) {
        if (Math.hypot(m.enemies[i].x - m.enemies[j].x, m.enemies[i].y - m.enemies[j].y) < 2) overlap++;
      }
    }
  });
}
console.log(`最大敌人数 ${maxSeen}，达到 8 人的场次 ${count8}，重叠对 ${overlap}`);
