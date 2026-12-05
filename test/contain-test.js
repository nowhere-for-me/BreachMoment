/* 无头测试：v3.6.0 收容判定
   1) 满血且未晕的目标拒绝收容指令；
   2) 闪光震晕后可以派队员封存，成功计入 stats.contained / samples / containedKinds；
   3) 归档匣把每具样本翻倍；
   4) 维持成本每场固定扣一次（被动效果也要付费）；
   5) 撤销指令后不再派人。
   说明：引擎会按敌量把血量放大（单敌 ×6），「残血」无法用模板构造；
   残血与眩晕在 enemyContainable 里是相邻两行同一判定，这里用眩晕覆盖主流程。 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function plan(flash) {
  return {
    primaryEntry: 'side', secondaryEntry: 'window', formation: 'file',
    sniper: false, suppression: false, timing: 'wait',
    throwable: flash ? { type: 'flash', count: 1, depth: 'near', timing: 'pre' } : null
  };
}
function loadout(flash) {
  return { breachTool: 'ram', gear: {}, throwables: { flash: flash ? 1 : 0, smoke: 0, frag: 0 } };
}

/* E1 贴在第一组队员的起点旁（13,39 一带），E2 远在角落保证战斗不会立刻结束 */
function buildMission(seed, hp) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det:' + seed, roster);
  let node = null;
  run.layers.forEach(layer => layer.forEach(n => { if (!node) node = n; }));
  const m = RUN.missionForNode(run, node);
  m.enemies = [
    {
      id: 'E1', label: '测试收容体', short: '测试体', depth: 'near',
      x: 15, y: 42, floor: 0, status: 'active', hp: hp || 2, hpMax: 3,
      behavior: 'guard', weapon: 'pistol', cover: 0.1, alert: 0,
      traits: [], facing: 0
    },
    {
      id: 'E2', label: '远处看守', short: '看守', depth: 'far',
      x: 85, y: 20, floor: 0, status: 'active', hp: 2, hpMax: 3,
      behavior: 'guard', weapon: 'pistol', cover: 0.1, alert: 0,
      traits: [], facing: 0
    }
  ];
  m.spawnCount = [2, 2];
  return m;
}

function advance(sim, seconds, sink) {
  const steps = Math.round(seconds / 0.05);
  for (let i = 0; i < steps && !sim.done(); i++) {
    sim.step(0.05);
    const evts = sim.drain();
    if (sink && evts.length) sink.push.apply(sink, evts);
  }
}
function countKind(evts, kind) { return evts.filter(e => e.kind === kind).length; }

console.log('== 1. 条件不满足时拒绝 ==');
{
  const m = buildMission('contain-full');
  const sim = ENGINE.simulate(m, plan(false), loadout(false), 'contain-full', roster, {
    realtime: true, hold: true, specials: {}
  });
  check('会话有效', sim.valid === true, sim.valid ? '' : JSON.stringify(sim.errors));
  check('满血且未眩晕被拒绝', sim.setContain('E1') === false);
  check('不存在的目标被拒绝', sim.setContain('NOT_EXIST') === false);
  const e = sim.snapshot().enemies.find(x => x.id === 'E1');
  check('快照带 containable=false', e && e.containable === false);
}

console.log('\n== 2. 闪光眩晕后可收容 ==');
{
  const evts = [];
  const m = buildMission('contain-stun');
  const sim = ENGINE.simulate(m, plan(true), loadout(true), 'contain-stun', roster, {
    realtime: true, hold: true, specials: {}
  });
  check('会话有效', sim.valid === true, sim.valid ? '' : JSON.stringify(sim.errors));
  const e0 = sim.snapshot().enemies.find(x => x.id === 'E1');
  check('闪光命中后 containable=true', e0 && e0.containable === true,
    JSON.stringify(e0 && { stunned: e0.stunned, containable: e0.containable }));
  check('眩晕目标接受指令', sim.setContain('E1') === true);
  advance(sim, 40, evts);
  const st = sim.result().stats;
  check('产生收容事件', countKind(evts, 'contain') >= 1, 'contain=' + countKind(evts, 'contain'));
  check('stats.contained ≥ 1', (st.contained || 0) >= 1, 'contained=' + st.contained);
  check('无归档匣时样本=具数', st.samples === st.contained,
    'samples=' + st.samples + ' contained=' + st.contained);
  check('记录收容种类', (st.containedKinds || []).length >= 1, JSON.stringify(st.containedKinds));
}

console.log('\n== 3. 归档匣把样本翻倍 ==');
{
  const evts = [];
  const run = RUN.createRun(RUN.defaultMeta(), 'det:contain-box', roster);
  run.squad.A1.special = 'archiveBox';
  const fx = RUN.effectsFor(run, roster);
  check('归档匣进入 effects', !!fx.sampleBox);
  const m = buildMission('contain-box');
  const sim = ENGINE.simulate(m, plan(true), loadout(true), 'contain-box', roster, {
    realtime: true, hold: true, specials: fx
  });
  sim.setContain('E1');
  advance(sim, 40, evts);
  const st = sim.result().stats;
  check('收容成功', (st.contained || 0) >= 1, 'contained=' + st.contained);
  check('样本 = 具数 × 2', st.samples === (st.contained || 0) * 2,
    'samples=' + st.samples + ' contained=' + st.contained);
}

console.log('\n== 4. 维持成本每场固定扣除 ==');
{
  const run = RUN.createRun(RUN.defaultMeta(), 'contain-cost', roster);
  run.squad.A1.special = 'twinMirror';   // 污染 15，被动效果也应付费
  run.squad.A2.special = 'foldPage';     // 反噬 1
  const fx = RUN.effectsFor(run, roster);
  const m = buildMission('contain-cost');
  const sim = ENGINE.simulate(m, plan(false), loadout(false), 'contain-cost', roster, {
    realtime: true, hold: true, specials: fx
  });
  advance(sim, 2);
  const costs = sim.result().stats.specialCosts;
  check('被动效果同样扣污染', (costs.pollution.A1 || 0) === 15, JSON.stringify(costs.pollution));
  check('反噬累计正确', costs.backlash === 1, 'backlash=' + costs.backlash);
}

console.log('\n== 5. 撤销指令后不再派人 ==');
{
  const evts = [];
  const m = buildMission('contain-cancel');
  const sim = ENGINE.simulate(m, plan(true), loadout(true), 'contain-cancel', roster, {
    realtime: true, hold: true, specials: {}
  });
  sim.setContain('E1');
  advance(sim, 1, evts);
  check('撤销返回 true', sim.setContain(null) === true);
  advance(sim, 20, evts);
  check('撤销后没有收容事件', countKind(evts, 'contain') === 0);
}

console.log('\n== 6. 熟练封存与装备同时生效 ==');
{
  function measure(trained, gear) {
    const m = buildMission('contain-stun');
    const team = roster.map(o => ({ ...o, careerEffects: { contain: trained } }));
    const sim = ENGINE.simulate(m, plan(true), loadout(true), 'contain-stun', team, {
      realtime: true, hold: true, specials: gear ? { containGear: true } : {}
    });
    const events = [];
    sim.setContain('E1');
    advance(sim, 15, events);
    return events.find(e => e.kind === 'containStart');
  }
  [false, true].forEach(gear => {
    const normal = measure(false, gear), trained = measure(true, gear);
    check('封存耗时缩短 10%' + (gear ? '（携带装备）' : ''), normal && trained && Math.abs(trained.sec - normal.sec * 0.9) < 1e-9);
  });
}

console.log('\n=== 合计 ' + (failures ? 'FAIL ' + failures : '全部通过') + ' ===');
process.exit(failures ? 1 : 0);
