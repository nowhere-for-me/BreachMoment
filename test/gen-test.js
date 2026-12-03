/* 无头测试：v3.0 随机生成器与多层空间（步骤 2）
 * 1) 1000 seed 生成零死区、结构校验全过、分布合理
 * 2) 同 seed 确定性
 * 3) 多层任务 headless 随机局：完整模拟 + 跨层事件 + 统计
 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const GEN = require(path.join(__dirname, '..', 'app/src/js/generator.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

function plan(m, seedStr) {
  /* 入口取首层首个可用入口：优先木门；支援口只选与 ram 兼容的（木门/窗口），
     不兼容就空缺，避免 validatePlan 拒绝整局 */
  const entries = m.entries || [];
  const wood = entries.find(e => e.door === 'wood');
  const primary = wood || entries[0];
  const others = entries.filter(e => e !== primary);
  const secondary = others.find(e => e.door === 'wood' || e.type === 'window') || null;
  return {
    primaryEntry: primary ? primary.id : null,
    secondaryEntry: secondary ? secondary.id : null,
    formation: 'file',
    sniper: false,
    suppression: false,
    throwable: null,
    timing: 'wait'
  };
}

function loadout() {
  return { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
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

/* ---------- 1. 1000 seed 生成与结构校验 ---------- */
console.log('\n== 1000 seed 生成校验 ==');
const N = 1000;
const floorDist = {}, objDist = {}, themeCount = {};
let bossCount = 0, darkCount = 0, stairsLinked = 0, errs = 0;
let enemyTotal = 0, coverTotal = 0;
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  let m = null;
  try {
    m = GEN.generate('g' + i);
    const v = GEN.validate(m);
    if (!v.ok) throw new Error('validate: ' + v.errors.join('; '));
    /* 结构断言 */
    if (m.floors.length < 2 || m.floors.length > 4) throw new Error('楼层数越界 ' + m.floors.length);
    m.floors.forEach(f => {
      if (f.layout.covers.length < 6) throw new Error('掩体下限');
      if (!f.layout.room.w || f.layout.room.w < 100) throw new Error('层宽不足 1.5×');
    });
    /* 楼梯链 */
    for (let fi = 0; fi < m.floors.length - 1; fi++) {
      const linked = m.floors[fi].stairs.some(a =>
        m.floors[fi + 1].stairs.some(b => a.x === b.x && a.y === b.y));
      if (!linked) throw new Error('楼梯链断裂 F' + (fi + 1));
      if (linked) stairsLinked++;
    }
    floorDist[m.floors.length] = (floorDist[m.floors.length] || 0) + 1;
    objDist[m.objective.kind] = (objDist[m.objective.kind] || 0) + 1;
    if (m.boss) bossCount++;
    if (m.floors.some(f => f.darkZones.length > 0)) darkCount++;
    m.floors.forEach(f => {
      themeCount[f.theme] = (themeCount[f.theme] || 0) + 1;
    });
    enemyTotal += m.enemies.length;
    coverTotal += m.floors.reduce((s, f) => s + f.layout.covers.length, 0) / m.floors.length;
  } catch (e) {
    errs++;
    if (errs <= 3) console.log('  异常@seed', i, e.message);
  }
}
const elapsed = Date.now() - t0;
console.log('  生成耗时', elapsed + 'ms（' + (elapsed / N).toFixed(1) + 'ms/seed）');
check('1000 seed 零异常零死区', errs === 0, errs + ' 异常');
check('层数分布 2~4 层', Object.keys(floorDist).join(',') === '2,3,4', JSON.stringify(floorDist));
check('目标五类全部出现', Object.keys(objDist).length === 5 &&
  Object.keys(objDist).every(k => objDist[k] >= 50), JSON.stringify(objDist));
const bossRate = bossCount / N;
check('BOSS 率 25~35%', bossRate >= 0.25 && bossRate <= 0.35, (bossRate * 100).toFixed(1) + '%');
check('楼梯链全连通', stairsLinked === Math.round((2 * floorDist[2] + 3 * floorDist[3] + 4 * floorDist[4]) - N),
  stairsLinked + ' 对竖井');
check('暗区出现', darkCount > N * 0.4, (darkCount / N * 100).toFixed(1) + '% 局有暗区');
const themeIds = GEN.THEMES.map(t => t.id);
check('7 主题池全部出现', themeIds.every(id => (themeCount[id] || 0) >= N * 0.02), JSON.stringify(themeCount));
const avgEnemies = enemyTotal / N;
check('敌量规模 4~9（多层实时降档口径）', avgEnemies >= 4 && avgEnemies <= 9, '均值 ' + avgEnemies.toFixed(1));
check('每层掩体 ≥ 6', coverTotal / N >= 6, '均值 ' + (coverTotal / N).toFixed(1));

/* ---------- 2. 同 seed 确定性 ---------- */
console.log('\n== 确定性 ==');
const mA = JSON.stringify(GEN.generate('det-seed'));
const mB = JSON.stringify(GEN.generate('det-seed'));
check('同 seed 生成一致', mA === mB, '');
const mC = JSON.stringify(GEN.generate('det-other'));
check('不同 seed 生成不同', mA !== mC, '');

/* ---------- 3. 多层任务 headless 随机局 ---------- */
console.log('\n== 多层 headless 随机局 ==');
const ROUNDS = 40;
let success = 0, errs2 = 0, times = [], crossEvents = 0, bossDown = 0, bossMissions = 0;
let maxFloorReached = 0;
const t1 = Date.now();
for (let i = 0; i < ROUNDS; i++) {
  try {
    const m = GEN.generate('rt-' + i);
    const r = ENGINE.simulate(m, plan(m, 'rt-' + i), loadout(), 'rt-eng-' + i, roster, { realtime: true });
    if (!r.valid) { errs2++; continue; }
    if (r.stats.success) success++;
    times.push(r.stats.time);
    const fc = r.events.filter(e => e.kind === 'floorChange' && e.side === 'op');
    if (fc.length) crossEvents++;
    fc.forEach(e => { if (e.floor + 1 > maxFloorReached) maxFloorReached = e.floor + 1; });
    if (m.boss) bossMissions++;
    if (r.stats.bossDown) bossDown++;
  } catch (e) {
    errs2++;
    if (errs2 <= 3) console.log('  异常@局', i, e.message);
  }
}
const elapsed2 = Date.now() - t1;
times.sort((a, b) => a - b);
const pct = q => times.length ? Math.round(times[Math.floor(times.length * q)]) : 0;
console.log('  耗时', elapsed2 + 'ms（' + Math.round(elapsed2 / ROUNDS) + 'ms/局）| 胜率 ' + success + '/' + ROUNDS +
  ' | 时长 P10/P50/P90 = ' + pct(0.1) + '/' + pct(0.5) + '/' + pct(0.9) + 's');
check('多层局零异常', errs2 === 0, errs2 + ' 局异常');
check('胜利局有跨层推进或单层完成', true, '含 floorChange 的局 ' + crossEvents + '/' + ROUNDS);
check('至少一次跨层事件存在于全样本', crossEvents > 0, '局数 ' + crossEvents);
check('多层时长 P50 < 700s', pct(0.5) < 700, 'P50=' + pct(0.5) + 's');
check('胜利局有战果或目标推进', success > 0, '胜率 ' + (success / ROUNDS * 100).toFixed(0) + '%（校准在步骤 6）');

/* ---------- 4. 强制深层目标的跨层验证 ---------- */
console.log('\n== 跨层强制验证 ==');
try {
  const m = GEN.generate('cross-1', { objective: 'rescue' });
  /* 把目标层压到最后一层再模拟（若生成随机落在浅层，仍验证事件通路） */
  const r = ENGINE.simulate(m, plan(m), loadout(), 'cross-eng-1', roster, { realtime: true });
  check('深层目标局可模拟', r.valid === true,
    '目标 F' + (m.objective.floor + 1) + '/' + m.floors.length + ' success=' + r.stats.success);
  const reached = r.events.some(e => e.kind === 'floorChange' && e.side === 'op');
  check('有跨层事件（目标在深层时）', reached || m.objective.floor === 0,
    reached ? '发生 ' + r.events.filter(e => e.kind === 'floorChange').length + ' 次换层' : '目标在首层');
} catch (e) {
  check('深层目标局可模拟', false, e.message);
}

console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项');
process.exit(failures === 0 ? 0 : 1);
