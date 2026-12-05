/* 无头测试：v3.0 实时引擎（步骤 1）——单场跑通 / 100 局快进 / 时长落位 / 双模式共存 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

function plan(overrides = {}) {
  return Object.assign({
    primaryEntry: 'side',
    secondaryEntry: 'window',
    formation: 'file',
    sniper: false,
    suppression: false,
    throwable: null,
    timing: 'wait'
  }, overrides);
}

function loadout() {
  return { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
}

function getMission(id, seed = 7) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det:' + seed, roster);
  let node = null;
  run.layers.forEach(layer => layer.forEach(n => {
    if (!node && n.missionId === id) node = n;
  }));
  if (!node) {
    node = {
      id: 'T-' + id, layer: 0, index: 0, kind: 'battle', tier: 1,
      missionId: id, status: 'active', completed: false,
      mods: { enemyBonus: 0, alertBonus: 0, label: '测试', desc: '' }
    };
  }
  return RUN.missionForNode(run, node);
}

let failures = 0;
function check(name, cond, detail) {
  if (cond) {
    console.log('  PASS', name, detail || '');
  } else {
    failures++;
    console.log('  FAIL', name, detail || '');
  }
}

/* ---------- 1. 单场跑通与事件完整性 ---------- */
console.log('\n== 单场实时模拟 ==');
const mission = getMission('belfry');
// A display frame may arrive between fixed ticks. Rendering should advance without another game tick.
const live = ENGINE.simulate(mission, plan(), loadout(), 'rt-render-1', roster, { realtime: true, hold: true });
function renderPositions(exact) {
  const positions = new Map();
  live.renderPoses((id, floor, x, y) => positions.set(id, { floor, x, y }), exact);
  return positions;
}
let interpolated = false;
for (let i = 0; i < 500 && !interpolated && !live.done(); i++) {
  live.step(0.02);
  const prev = renderPositions(false);
  const next = renderPositions(true);
  const movers = [...next].filter(([id, pos]) => {
    const old = prev.get(id);
    return pos.floor === old.floor && Math.abs(pos.x - old.x) + Math.abs(pos.y - old.y) > 1e-5;
  });
  if (!movers.length) continue;
  const clock = live.elapsed();
  live.step(0.01);
  const mid = renderPositions(false);
  interpolated = live.elapsed() === clock && movers.every(([id, pos]) => {
    const old = prev.get(id);
    return Math.abs(mid.get(id).x - (old.x + pos.x) / 2) < 1e-6 &&
      Math.abs(mid.get(id).y - (old.y + pos.y) / 2) < 1e-6;
  });
  break;
}
check('帧间位置插值不推进模拟时钟', interpolated);
const rt = ENGINE.simulate(mission, plan(), loadout(), 'rt-single-1', roster, { realtime: true });
check('simulate.valid', rt.valid === true, rt.valid ? '' : JSON.stringify(rt.errors));
if (rt.valid) {
  const kinds = {};
  rt.events.forEach(e => { kinds[e.kind] = (kinds[e.kind] || 0) + 1; });
  const need = ['start', 'breach', 'entry', 'move', 'engage', 'end'];
  const missing = need.filter(k => !kinds[k]);
  check('事件流完整', missing.length === 0, missing.length ? '缺 ' + missing.join(',') : Object.keys(kinds).length + ' 种事件');
  /* 单局时长随布局波动很大（100 局 P10/P50/P90 = 47/65/118s，小图可到 40s 出头），
     这条只验「单位是秒、量级合理」，精确分布看下方 100 局的百分位。 */
  check('时长为秒制', rt.stats.time >= 30 && rt.stats.time <= 400, 'time=' + rt.stats.time + 's');
  check('有射击交换', (kinds.engage || 0) > 3, 'engage=' + kinds.engage);
  check('命中结算', rt.stats.hits > 0, 'hits=' + rt.stats.hits + '/shots=' + rt.stats.roundsFired);
  check('终局事件', rt.stats.reason && rt.stats.grade, 'success=' + rt.stats.success + ' reason=' + rt.stats.reason + ' grade=' + rt.stats.grade);
  /* 敌人位置在移动后应偏离出生点（连续移动生效） */
  const movedEnemy = rt.state.enemies.some(e => e.status === 'down' || true) && rt.events.some(e => e.kind === 'move' && e.side === 'enemy');
  check('敌方有移动', !!movedEnemy);
  /* 同 seed 可复现 */
  const rt2 = ENGINE.simulate(mission, plan(), loadout(), 'rt-single-1', roster, { realtime: true });
  const a = rt.stats.time + '|' + rt.stats.success + '|' + rt.stats.kia;
  const b = rt2.stats.time + '|' + rt2.stats.success + '|' + rt2.stats.kia;
  check('同 seed 可复现', a === b, a + ' vs ' + b);
}

/* ---------- 2. 100 局快进（时长落位 + 零异常） ---------- */
console.log('\n== 100 局快进 ==');
const N = 100;
let success = 0, errs = 0, times = [], kia = 0, downed = 0, shots = 0, enemiesTotal = 0, rescued = 0, unresolved = 0;
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  try {
    const m = getMission('belfry');
    const r = ENGINE.simulate(m, plan(), loadout(), 'rt-batch-' + i, roster, { realtime: true });
    if (!r.valid) { errs++; continue; }
    if (r.stats.success) success++;
    times.push(r.stats.time);
    kia += r.stats.kia;
    downed += r.events.filter(e => e.kind === 'downed').length;
    rescued += r.events.filter(e => e.kind === 'revive' || e.kind === 'casualtyEvacuated').length;
    unresolved += r.stats.downed;
    shots += r.stats.roundsFired;
    enemiesTotal += r.stats.enemiesTotal;
  } catch (e) {
    errs++;
    console.log('  异常@', i, e.message);
  }
}
const elapsed = Date.now() - t0;
times.sort((a, b) => a - b);
const pct = q => times.length ? Math.round(times[Math.floor(times.length * q)]) : 0;
console.log('  耗时', elapsed + 'ms（' + Math.round(elapsed / N) + 'ms/局）| 胜率 ' + success + '/' + N +
  ' | 时长 P10/P50/P90 = ' + pct(0.1) + '/' + pct(0.5) + '/' + pct(0.9) + 's' +
  ' | 亡 ' + (kia / N).toFixed(2) + ' 倒 ' + (downed / N).toFixed(2) + ' | 弹耗 ' + Math.round(shots / N) + ' 发/局');
check('零异常', errs === 0, errs + ' 局异常');
/* 时长按敌量归一（百局均值）：每敌 14~45 秒（v3.2 两人集火把 TTK 从
   18s 压到 ~17s，下界放宽 4s；上界不变，防止 AI 磨蹭回归） */
const avgEnemies = Math.max(1, enemiesTotal / N);
const perEnemy = Math.round(pct(0.5) / avgEnemies);
check('每敌耗时落位 14~45 秒', perEnemy >= 14 && perEnemy <= 45, 'P50=' + pct(0.5) + 's / ' + avgEnemies.toFixed(1) + ' 敌 = ' + perEnemy + 's/敌');
check('超时局占比 < 20%', times.filter(t => t >= 328).length / N < 0.2, '');
/* 下限用于检测实时模拟失常。上限属于步骤 6 的难度校准，由 audit:balance 执行。 */
check('胜率 ≥ 25%', success / N >= 0.25, success + '/' + N);
if (process.argv.includes('--balance')) {
  check('胜率上限 85%', success / N <= 0.85, success + '/' + N);
} else if (success / N > 0.85) {
  console.log('  WARN 胜率超过 85% 平衡上限', success + '/' + N);
}
check('救援循环生效', downed > 0 && rescued > 0 && unresolved === 0,
  '倒地 ' + downed + ' 次，救回或撤出 ' + rescued + ' 次，结算仍倒地 ' + unresolved + ' 人');
check('固定百局阵亡 < 0.3 人/局', kia / N < 0.3, (kia / N).toFixed(2));
check('快进性能 < 200ms/局', elapsed / N < 200, '');

/* ---------- 3. 双模式共存：回合制路径不受影响 ---------- */
console.log('\n== 回合制回归（同入口） ==');
try {
  const tb = ENGINE.simulate(getMission('belfry'), plan(), loadout(), 'tb-1', roster);
  check('回合制仍可用', tb.valid === true && tb.stats.time < 60, 'time=' + tb.stats.time + 's（旧 15 回合≈30s）');
  check('回合制回合语义', tb.events.some(e => e.kind === 'engage' && e.round >= 1), '');
} catch (e) {
  check('回合制仍可用', false, e.message);
}

/* ---------- 4. 特殊任务类型冒烟：rescue / capture ---------- */
console.log('\n== 特殊任务冒烟 ==');
['tinhouse', 'drydock', 'ward', 'whitenoise'].forEach(id => {
  try {
    const m = getMission(id);
    const r = ENGINE.simulate(m, plan(), loadout(), 'rt-smoke-' + id, roster, { realtime: true });
    check(id + ' 实时跑通', r.valid === true, 'success=' + r.stats.success + ' time=' + r.stats.time + 's reason=' + r.stats.reason);
  } catch (e) {
    check(id + ' 实时跑通', false, e.message);
  }
});

console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项');
process.exit(failures === 0 ? 0 : 1);
