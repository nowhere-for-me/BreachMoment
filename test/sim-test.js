/* 无头测试：验证随机中庭生成、推演引擎与日志渲染 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));
const LOG = require(path.join(__dirname, '..', 'app/src/js/log.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

function baseLoadout(overrides = {}) {
  return Object.assign({
    breachTool: 'ram',
    gear: {},
    throwables: { flash: 0, smoke: 0, frag: 0 }
  }, overrides);
}

function plan(overrides = {}) {
  return Object.assign({
    primaryEntry: null,
    secondaryEntry: null,
    formation: 'file',
    sniper: false,
    suppression: false,
    throwable: null,
    timing: 'wait'
  }, overrides);
}

function getMission(id, seed = 1) {
  const run = RUN.createRun(RUN.defaultMeta(), seed, roster);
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

function run(name, m, p, l, n = 25) {
  let success = 0, grades = {}, wia = 0, kia = 0, sample = null;
  for (let i = 0; i < n; i++) {
    const sim = ENGINE.simulate(m, p, l, 'test-' + name + '-' + i, roster);
    if (!sim.valid) { console.log('INVALID', name, sim.errors); return; }
    if (sim.stats.success) success++;
    grades[sim.stats.grade] = (grades[sim.stats.grade] || 0) + 1;
    wia += sim.stats.wia; kia += sim.stats.kia;
    if (!sample) sample = sim;
  }
  console.log(`\n== ${name} == 成功率 ${success}/${n} | 平均伤 ${(wia/n).toFixed(2)} 亡 ${(kia/n).toFixed(2)} | 评级 ${JSON.stringify(grades)}`);
  const log = LOG.render(sample);
  console.log('样例结果:', sample.stats.success, sample.stats.reason, sample.stats.grade, 'lines', log.lines.length);
  console.log(log.lines.slice(0, 8).map(l => `[${l.kind}] ${l.text}`).join('\n'));
  return { sim: sample, log };
}

const m1 = getMission('belfry', 1);
const m2 = getMission('tinhouse', 2);
const m3 = getMission('whitenoise', 3);
const m4 = getMission('drydock', 4);
const m5 = getMission('ward', 5);

console.log('M1 生成:', m1.enemies.length, '敌 /', m1.layout.covers.length, '掩体 /', m1.hostage ? '人质 ' + m1.hostage.x + ',' + m1.hostage.y : '无人质');
console.log('M4 生成:', m4.enemies.length, '敌 /', m4.layout.covers.length, '掩体 /', m4.enemies.map(e => e.short + ':' + (e.traits || []).join('+')).join(' | '));

run('M1 中庭回收', m1, plan({
  primaryEntry: 'side', secondaryEntry: 'window', formation: 'file', sniper: true,
  throwable: { type: 'flash', count: 2, depth: 'far', timing: 'pre' }, timing: 'sync'
}), baseLoadout({
  breachTool: 'pick', gear: { nvg: true }, throwables: { flash: 2, smoke: 0, frag: 0 }
}));

run('M2 冷链封存', m2, plan({
  primaryEntry: 'main', secondaryEntry: 'side', formation: 'bounding', sniper: true,
  throwable: { type: 'emp', count: 1, depth: 'far', timing: 'pre' }, timing: 'sync'
}), baseLoadout({
  breachTool: 'explosive', gear: { thermal: true },
  throwables: { flash: 0, smoke: 0, frag: 0, emp: 1 }
}));

run('M3 核心处置', m3, plan({
  primaryEntry: 'side', secondaryEntry: 'window', formation: 'bounding', sniper: true,
  throwable: { type: 'flash', count: 2, depth: 'far', timing: 'pre' }, timing: 'sync'
}), baseLoadout({
  breachTool: 'pick', gear: { nvg: true, suppressor: true }, throwables: { flash: 2, smoke: 0, frag: 0 }
}));

run('M4 中庭净化', m4, plan({
  primaryEntry: 'main', secondaryEntry: 'side', formation: 'wedge', sniper: true,
  throwable: { type: 'emp', count: 1, depth: 'mid', timing: 'pre' }, timing: 'sync'
}), baseLoadout({
  breachTool: 'explosive', gear: { thermal: true, breachShield: true },
  throwables: { flash: 0, smoke: 0, frag: 0, emp: 1 }
}));

run('M5 隔离区救援', m5, plan({
  primaryEntry: 'side', secondaryEntry: null, formation: 'bounding', sniper: false,
  throwable: { type: 'flash', count: 1, depth: 'far', timing: 'pre' }, timing: 'wait'
}), baseLoadout({
  breachTool: 'ram', gear: { thermal: true, breachShield: true },
  throwables: { flash: 1, smoke: 0, frag: 0 }
}));

const sample = run('M3 样例日志', m3, plan({
  primaryEntry: 'side', secondaryEntry: 'window', formation: 'bounding', sniper: true,
  throwable: { type: 'flash', count: 2, depth: 'far', timing: 'pre' }, timing: 'sync'
}), baseLoadout({
  breachTool: 'pick', gear: { nvg: true, suppressor: true }, throwables: { flash: 2, smoke: 0, frag: 0 }
}));

console.log('\n---- FULL SAMPLE LOG ----');
if (sample) console.log(sample.log.lines.map(l => `${Math.round(l.t || 0)}s [${l.kind}] ${l.speaker ? l.speaker + ': ' : ''}${l.text}`).join('\n'));

/* ---------- 回归：卡壳状态与边界健壮性 ---------- */
let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

/* 卡壳只应中断当前回合，不能整场只触发一次 */
{
  let seenMulti = false;
  for (let i = 0; i < 400 && !seenMulti; i++) {
    const sim = ENGINE.simulate(m1, plan({
      primaryEntry: 'side', secondaryEntry: 'window', formation: 'file',
      sniper: false, throwable: null, timing: 'sync'
    }), baseLoadout({ breachTool: 'pick' }), 'jam-regress-' + i, roster);
    if (!sim.valid) { check(false, 'jam probe simulation valid'); break; }
    const per = {};
    sim.events.forEach(e => {
      if (e.kind === 'engage' && e.result === 'jam') {
        per[e.opId] = (per[e.opId] || 0) + 1;
      }
    });
    Object.keys(per).forEach(id => { if (per[id] > 1) seenMulti = true; });
  }
  check(seenMulti, '卡壳可在同一场对同一队员再次触发');
}

/* 任务缺少 escape 配置时不应崩溃 */
{
  const mEdge = JSON.parse(JSON.stringify(m2));
  delete mEdge.escape;
  mEdge.type = 'clear';
  if (mEdge.enemies && mEdge.enemies[0]) mEdge.enemies[0].behavior = 'escape';
  let ok = true;
  try {
    const sim = ENGINE.simulate(mEdge, plan({ primaryEntry: 'main', timing: 'wait' }),
      baseLoadout({ breachTool: 'explosive' }), 'edge-escape', roster);
    ok = !!sim && sim.valid;
  } catch (e) { ok = false; }
  check(ok, '缺少 escape 配置时推演不崩溃');
}

/* 结算收到未归一化的 meta 时不应崩溃（覆盖成功/失败两条路径） */
{
  let ok = true;
  for (let k = 0; k < 8; k++) {
    const run = RUN.createRun(RUN.defaultMeta(), 'edge-meta-' + k, roster);
    const node = run.layers[0][0];
    const sim = ENGINE.simulate(m1, plan({ primaryEntry: 'side', timing: 'wait' }),
      baseLoadout({ breachTool: 'pick' }), 'edge-meta-seed-' + k, roster);
    try { RUN.applyMissionResult(run, node, sim, {}); } catch (e) { ok = false; }
  }
  check(ok, '空 meta 结算不崩溃');
}

/* ---------- 阶段二：机制纠错回归 ---------- */

/* 定向爆破应能危及人质：ward 已配置 blastRisk，且目标贴近薄墙 */
{
  let hits = 0, trials = 0;
  for (let k = 0; k < 120; k++) {
    const m = getMission('ward', 5);
    if (!m.hostage) continue;
    m.hostage.x = 12; m.hostage.y = 18; m.hostage.depth = 'far';
    const sim = ENGINE.simulate(m, plan({ primaryEntry: 'breach', timing: 'wait' }),
      baseLoadout({ breachTool: 'explosive' }), 'blast-ward-' + k, roster);
    if (!sim.valid) continue;
    trials++;
    if (sim.events.some(e => e.kind === 'hostageDown' && e.cause === 'blast')) hits++;
    if (sim.events.some(e => e.kind === 'hvtDown' && e.cause === 'blast')) hits++;
  }
  check(trials > 0 && hits > 0, '定向爆破可致人质死亡（blastRisk 生效）');
  check(hits < trials, '定向爆破并非必定致死（保留随机性）');
}

/* 未配置 blastRisk 的任务不应触发爆破致死 */
{
  let hits = 0;
  for (let k = 0; k < 120; k++) {
    const m = getMission('belfry', 1);
    if (!m.hostage) continue;
    m.hostage.x = 12; m.hostage.y = 18;
    delete m.blastRisk;
    const sim = ENGINE.simulate(m, plan({ primaryEntry: 'breach', timing: 'wait' }),
      baseLoadout({ breachTool: 'explosive' }), 'blast-off-' + k, roster);
    if (sim.valid && sim.events.some(e => e.kind === 'hostageDown' && e.cause === 'blast')) hits++;
  }
  check(hits === 0, '未配置 blastRisk 时不触发爆破致死');
}

/* 从非薄墙入口爆破不应产生 blastRisk */
{
  let hits = 0;
  for (let k = 0; k < 80; k++) {
    const m = getMission('ward', 5);
    if (!m.hostage) continue;
    m.hostage.x = 12; m.hostage.y = 18;
    const sim = ENGINE.simulate(m, plan({ primaryEntry: 'main', timing: 'wait' }),
      baseLoadout({ breachTool: 'explosive' }), 'blast-main-' + k, roster);
    if (sim.valid && sim.events.some(e => e.kind === 'hostageDown' && e.cause === 'blast')) hits++;
  }
  check(hits === 0, '主气闸爆破不会触发薄墙冲击波致死');
}

/* 破片手雷必须可达：自动配装不主动携带，但玩家可按需申请 */
{
  const m = getMission('ward', 5);
  const al = RUN.autoLoadout(m, 'rescue', roster);
  const before = RUN.costOf(al.loadout);
  const issue = RUN.planThrowableIssue(m, al.loadout, 'frag');
  check(!!issue, '破片手雷可按需申请配发');
  const p = RUN.autoPlan(m, 'rescue', al.loadout, roster).plan;
  check(RUN.applyThrowableVeto(p, al.loadout, 'frag', m), '申请破片成功');
  check(p.throwable && p.throwable.type === 'frag', '方案改为使用破片');
  check(RUN.costOf(al.loadout) <= m.budget, '申请后不超预算');
  RUN.applyThrowableVeto(p, al.loadout, null, m);
  check(RUN.costOf(al.loadout) === before, '点不使用后预算恢复');
  check(!p.throwable, '点不使用后方案不再携带投掷物');
}

/* 否决后重选投掷物，深度与数量必须与自动方案一致 */
{
  let drift = 0, cases = 0;
  for (let s = 1; s <= 12; s++) {
    const m = getMission('whitenoise', s);
    ['assault', 'rescue', 'stealth'].forEach(posture => {
      const al = RUN.autoLoadout(m, posture, roster);
      const ap = RUN.autoPlan(m, posture, al.loadout, roster);
      if (!ap.plan.throwable) return;
      const p0 = JSON.parse(JSON.stringify(ap.plan));
      const p = JSON.parse(JSON.stringify(p0));
      RUN.applyThrowableVeto(p, al.loadout, null, m);
      RUN.applyThrowableVeto(p, al.loadout, p0.throwable.type, m);
      cases++;
      if (!p.throwable || p.throwable.depth !== p0.throwable.depth ||
          p.throwable.count !== p0.throwable.count) drift++;
    });
  }
  check(cases > 0, '存在可测试的投掷物方案');
  check(drift === 0, '否决再选回保持投掷物深度与数量');
}

/* 否决主入口后，支援入口必须重新计算而不是保留冲突项 */
{
  let changed = 0, cases = 0, conflicts = 0;
  for (let s = 1; s <= 10; s++) {
    const m = getMission('whitenoise', s);
    ['assault', 'rescue'].forEach(posture => {
      const al = RUN.autoLoadout(m, posture, roster);
      const ap = RUN.autoPlan(m, posture, al.loadout, roster);
      if (!ap.plan.secondaryEntry) return;
      m.entries.forEach(e => {
        if (e.id === ap.plan.primaryEntry || !RUN.compatible(e, al.loadout.breachTool)) return;
        const p = JSON.parse(JSON.stringify(ap.plan));
        RUN.applyEntryVeto(m, p, al.loadout, e.id, posture);
        cases++;
        if (p.secondaryEntry === p.primaryEntry) conflicts++;
        if (p.secondaryEntry !== ap.plan.secondaryEntry) changed++;
      });
    });
  }
  check(cases > 0, '存在可测试的入口否决场景');
  check(conflicts === 0, '否决后支援入口不与主入口冲突');
  check(changed > 0, '否决主入口后支援入口会被重算');
}

/* 敌人武器字段混用中英文，伤害加必须真实生效。
   血量模式下不再有「阵亡率」可看，直接比单发平均伤害。 */
{
  const mk = (weapon) => {
    const m = getMission('drydock', 4);
    m.enemies = m.enemies.map(e => Object.assign({}, e, { weapon: weapon, alert: 2, traits: [] }));
    m.intel.armedMin = m.enemies.length;
    m.intel.armedMax = m.enemies.length;
    return m;
  };
  function outcome(weapon) {
    let hits = 0, dmg = 0, downed = 0;
    const m = mk(weapon);
    for (let k = 0; k < 400; k++) {
      const sim = ENGINE.simulate(m, plan({ primaryEntry: 'side', timing: 'wait' }),
        baseLoadout({ breachTool: 'pick' }), 'weapon-' + weapon + '-' + k, roster);
      if (!sim.valid) continue;
      sim.events.forEach(e => {
        if (e.kind === 'wound') { hits++; dmg += e.dmg; }
        if (e.kind === 'downed') { downed++; }
      });
    }
    return { hits, dmg, downed, avg: hits ? dmg / hits : 0 };
  }
  const rifle = outcome('rifle');
  const pistol = outcome('pistol');
  check(rifle.hits > 60 && pistol.hits > 60,
    '武器对照样本充足 (rifle ' + rifle.hits + ' 次命中 / pistol ' + pistol.hits + ' 次)');
  check(rifle.avg > pistol.avg,
    '步枪单发伤害高于手枪 (' + rifle.avg.toFixed(2) + ' vs ' + pistol.avg.toFixed(2) + ')');
}

if (failures) {
  console.error('\n' + failures + ' failure(s)');
  process.exit(1);
}
console.log('sim-test: regression checks passed');
