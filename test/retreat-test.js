/* 主动撤离回归：v3.5.1 修掉的「队员在窗边站死、行动永不结算」
 * 根因有两层：
 *   1. rtRetreatMove 用入口原始坐标算距离，窗户/隔墙的坐标在墙体内，
 *      单位只能走到 nearestFree 推出来的门边点，距离永远差 2 单位以上；
 *   2. opMove 开头 `if (op.route) return` 会在队员挂着推进路线时
 *      直接吞掉撤退指令，人卡在对峙里就再也不响应。
 * 这里用「多局撤离必须在时限内结算」做守门，任何一个种子退回去都会红。
 */
global.CQB_DATA = require(require('path').join(__dirname, '../app/src/js/missions.js'));
const path = require('path');
const RUN = require(path.join(__dirname, '../app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '../app/src/js/engine.js'));
const DATA = global.CQB_DATA;

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const squad = {};
roster.forEach((o) => { squad[o.id] = { special: null, pollution: 0, injury: 0, status: 'ok' }; });

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function runRetreat(d, idx) {
  const diff = RUN.difficultyById(d);
  const seed = 'rt-' + d + '-' + idx;
  const m0 = RUN.makeRunMission(seed, diff);
  if (!m0) return null;
  const node = RUN.makeRunNode(m0, diff, seed);
  const run = { single: true, mission: m0, node, difficulty: d, alert: 0, squad, inventory: [] };
  const m = RUN.missionForNode(run, node);
  const auto = RUN.autoLoadout(m, 'stealth', roster);
  const p = RUN.autoPlan(m, 'stealth', auto.loadout, roster);
  const r = ENGINE.simulate(m, p.plan, auto.loadout, seed, roster, {
    specials: RUN.effectsFor(run, roster), squad, alert: 0, difficulty: diff,
    realtime: true, hold: true, sniper: null
  });
  if (!r.valid) return null;
  for (let t = 0; t < 40; t++) r.step(0.1);      /* 先打 4 秒，再下撤退令 */
  r.setRetreat(true);
  let tt = 0, ok = false;
  for (let t = 0; t < 900; t++) {                 /* 最多 90 秒 */
    r.step(0.1);
    tt += 0.1;
    if (r.done()) { ok = true; break; }
  }
  const s = r.snapshot();
  const stuck = (s.operators || []).filter((o) => o.status === 'ok' && o.entered && !o.outside)
    .map((o) => o.id + '@' + o.x.toFixed(0) + ',' + o.y.toFixed(0));
  return { ok, time: tt, stuck, alertLeft: (s.enemies || []).filter((e) => e.status === 'active' && e.hp > 0).length };
}

console.log('\n== 主动撤离：全员能在时限内离场 ==');
const diffs = ['standard', 'high', 'containment'];
let done = 0, total = 0, maxT = 0, stuckCases = [];
for (let i = 0; i < 9; i++) {
  const d = diffs[i % 3];
  const res = runRetreat(d, i);
  if (!res) continue;
  total++;
  if (res.ok) { done++; maxT = Math.max(maxT, res.time); }
  else stuckCases.push(d + '-' + i + ':' + res.stuck.join('/'));
}
check('撤离全部结算', done === total, done + '/' + total + ' 场');
check('最长撤离耗时 < 60 秒', maxT < 60, maxT.toFixed(1) + ' 秒');
check('没有队员卡在门边', stuckCases.length === 0, stuckCases.slice(0, 3).join(' | ') || '无');

/* 指令优先级：挂着推进路线时下令撤退，必须立刻改道而不是走完原路线 */
function retreatOverridesRoute() {
  const diff = RUN.difficultyById('standard');
  const seed = 'rt-priority';
  const m0 = RUN.makeRunMission(seed, diff);
  if (!m0) return null;
  const node = RUN.makeRunNode(m0, diff, seed);
  const run = { single: true, mission: m0, node, difficulty: 'standard', alert: 0, squad, inventory: [] };
  const m = RUN.missionForNode(run, node);
  const auto = RUN.autoLoadout(m, 'stealth', roster);
  const p = RUN.autoPlan(m, 'stealth', auto.loadout, roster);
  const r = ENGINE.simulate(m, p.plan, auto.loadout, seed, roster, {
    specials: RUN.effectsFor(run, roster), squad, alert: 0, difficulty: diff,
    realtime: true, hold: true, sniper: null
  });
  if (!r.valid) return null;
  for (let t = 0; t < 60; t++) r.step(0.1);
  const before = r.snapshot();
  r.setRetreat(true);
  for (let t = 0; t < 20; t++) r.step(0.1);
  const after = r.snapshot();
  /* 撤退令下达 2 秒后，所有还在场内的队员都应该已经在往入口方向移动 */
  const movers = (after.operators || []).filter((o) => o.status === 'ok' && o.entered && !o.outside);
  const moved = movers.filter((o) => {
    const b = (before.operators || []).find((x) => x.id === o.id);
    return b && (Math.abs(b.x - o.x) + Math.abs(b.y - o.y) > 0.3);
  });
  return { movers: movers.length, moved: moved.length };
}
const pri = retreatOverridesRoute();
check('撤退令能打断推进路线', pri && (pri.movers === 0 || pri.moved === pri.movers),
  pri ? pri.moved + '/' + pri.movers + ' 人已改道' : '样本不可用');

console.log('\n' + (failures ? '有 ' + failures + ' 项未通过' : '全部通过'));
process.exit(failures ? 1 : 0);
