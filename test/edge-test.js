/* 极端输入：空编队、单兵、全倒地、超时、重复指令 */
const path = require('path');
const ROOT = '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d78-02f4badde000/s3/app/src/js/';
global.CQB_DATA = require(path.join(ROOT, 'missions.js'));
const RUN = require(path.join(ROOT, 'run.js'));
const ENGINE = require(path.join(ROOT, 'engine.js'));
const DATA = global.CQB_DATA;

let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail ? ' · ' + detail : ''));
  if (!ok) fails++;
};

function make(d, seed, team) {
  const diff = RUN.difficultyById(d);
  const m0 = RUN.makeRunMission(seed, diff);
  if (!m0) return null;
  const node = RUN.makeRunNode(m0, diff, seed);
  const squad = {};
  team.forEach(o => { squad[o.id] = { special: null, pollution: 0, injury: 0, status: 'ok' }; });
  const run = { single: true, mission: m0, node, difficulty: d, alert: 0, squad, inventory: [] };
  const m = RUN.missionForNode(run, node);
  const auto = RUN.autoLoadout(m, 'stealth', team);
  const p = RUN.autoPlan(m, 'stealth', auto.loadout, team);
  return { m, auto, p, run, diff };
}

const full = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

console.log('\n== 极端输入 ==');

/* 1. 空编队 */
{
  const c = make('standard', 'edge-empty', []);
  let r = null, threw = null;
  try {
    r = ENGINE.simulate(c.m, c.p.plan, c.auto.loadout, 'edge-empty', [], {
      specials: [], squad: {}, alert: 0, difficulty: c.diff, realtime: true, sniper: null
    });
  } catch (e) { threw = e.message; }
  check('空编队不抛异常', !threw, threw || ('valid=' + (r && r.valid)));
  check('空编队有明确结果', !r || !r.valid || !!r.stats, threw ? '崩溃' : 'valid=' + r.valid);
}

/* 2. 单兵 */
{
  const c = make('standard', 'edge-one', [full[0]]);
  const r = ENGINE.simulate(c.m, c.p.plan, c.auto.loadout, 'edge-one', [full[0]], {
    specials: [], squad: { [full[0].id]: { special: null, pollution: 0, injury: 0, status: 'ok' } },
    alert: 0, difficulty: c.diff, realtime: true, sniper: null
  });
  check('单兵推演有效', r.valid === true && !!r.stats, r.valid ? ('grade=' + r.stats.grade + ' time=' + r.stats.time) : r.errors[0]);
}

/* 3. 重复设置指令（幂等性） */
{
  const c = make('standard', 'edge-cmd', full);
  const r = ENGINE.simulate(c.m, c.p.plan, c.auto.loadout, 'edge-cmd', full, {
    specials: RUN.effectsFor(c.run, full), squad: c.run.squad, alert: 0, difficulty: c.diff,
    realtime: true, hold: true, sniper: null
  });
  for (let t = 0; t < 50; t++) r.step(0.02);
  const a = r.setRetreat(true), b = r.setRetreat(true), c2 = r.setRetreat(false);
  check('重复撤离指令幂等', a === true && b === true && c2 === false, [a, b, c2].join('/'));
  const p1 = r.setPosture('assault'), p2 = r.setPosture('assault'), p3 = r.setPosture('bogus');
  check('非法姿态被忽略', p1 === 'assault' && p2 === 'assault' && p3 === 'assault', [p1, p2, p3].join('/'));
  const f1 = r.setFocus('E9999');
  check('不存在目标返回 false', f1 === false);
  let threw = null;
  try { r.setFocus(null); r.gearOrder('A1', 'flash', null); r.commands(); r.snapshot(); } catch (e) { threw = e.message; }
  check('指令接口不抛异常', !threw, threw || 'ok');
}

/* 4. 超时判定：一直不推进不撤离，330 秒硬上限 */
{
  const c = make('standard', 'edge-timeout', full);
  const r = ENGINE.simulate(c.m, c.p.plan, c.auto.loadout, 'edge-timeout', full, {
    specials: [], squad: c.run.squad, alert: 0, difficulty: c.diff, realtime: true, sniper: null
  });
  check('超时能结束', r.stats.time <= 400, 'time=' + r.stats.time + ' success=' + r.stats.success);
}

/* 5. 全员倒地：只留一人，强制围攻 */
{
  const c = make('containment', 'edge-down', [full[0]]);
  const r = ENGINE.simulate(c.m, c.p.plan, c.auto.loadout, 'edge-down', [full[0]], {
    specials: [], squad: { [full[0].id]: { special: null, pollution: 0, injury: 0, status: 'ok' } },
    alert: 3, difficulty: c.diff, realtime: true, sniper: null
  });
  check('极端劣势仍有合法结算', !!r.stats && ['F', 'D', 'C', 'B', 'A', 'S'].includes(r.stats.grade),
    'grade=' + r.stats.grade + ' hpLost=' + r.stats.hpLost);
}

/* 6. 带伤出征（injury 接近 hpMax） */
{
  const hurt = full.map(o => Object.assign({}, o));
  const squad = {};
  hurt.forEach(o => { squad[o.id] = { special: null, pollution: 60, injury: 8, status: 'ok' }; });
  const diff = RUN.difficultyById('standard');
  const m0 = RUN.makeRunMission('edge-hurt', diff);
  const node = RUN.makeRunNode(m0, diff, 'edge-hurt');
  const run = { single: true, mission: m0, node, difficulty: 'standard', alert: 0, squad, inventory: [] };
  const m = RUN.missionForNode(run, node);
  const auto = RUN.autoLoadout(m, 'stealth', hurt);
  const p = RUN.autoPlan(m, 'stealth', auto.loadout, hurt);
  let threw = null, r = null;
  try {
    r = ENGINE.simulate(m, p.plan, auto.loadout, 'edge-hurt', hurt, {
      specials: RUN.effectsFor(run, hurt), squad, alert: 0, difficulty: diff, realtime: true, sniper: null
    });
  } catch (e) { threw = e.message; }
  check('重伤出征不崩溃', !threw && r && !!r.stats, threw || ('hpLost=' + r.stats.hpLost));
  if (r && r.stats) {
    const bad = (r.stats.operatorStates || []).filter(o => o.hp < 0 || o.hp > o.hpMax);
    check('重伤局血量不越界', bad.length === 0, bad.map(o => o.id + ':' + o.hp + '/' + o.hpMax).join(',') || 'ok');
  }
}

console.log('\n' + (fails ? '有 ' + fails + ' 项未通过' : '全部通过'));
process.exit(fails ? 1 : 0);
