/* 准备 -> 自动配装/战术 -> 引擎边界回归。
 * 只用公开 API；不加载 DOM，不替自动计划纠错，不将已知缺陷标成预期通过。
 * 固定种子只生成三张地图；矩阵只做廉价 validatePlan，伤势验证仅开启三个 hold session。
 */
'use strict';
const assert = require('assert');
global.CQB_DATA = require('../app/src/js/missions.js');
const DATA = global.CQB_DATA;
const RUN = require('../app/src/js/run.js');
const GEN = require('../app/src/js/generator.js');
const CHARS = require('../app/src/js/characters.js');
const PREP = require('../app/src/js/preparation.js');
const ENGINE = require('../app/src/js/engine.js');
const clone = value => JSON.parse(JSON.stringify(value));
let checks = 0;
const failures = [];
function check(condition, label, detail) {
  checks++;
  if (!condition) failures.push({ label, detail });
}

/* 与 app.ensurePlanFields 在新 mission 上完全相同的自动默认值。
 * 不改入口/工具/投掷，也不调用非导出函数或修改生产源码。 */
function ensurePlanFields(plan) {
  Object.assign(plan, {
    priority: 'threat', sweepOrder: 'none', retreatHp: 0, retreatLoss: 0,
    reloadAt: 0.35, gearWhen: 'auto'
  });
  return plan;
}
function auto(mission, posture, roster) {
  const result = RUN.autoLoadout(mission, posture, roster);
  const plan = ensurePlanFields(RUN.autoPlan(mission, posture, result.loadout, roster).plan);
  return { loadout: result.loadout, plan };
}
function rosterFor(size, gunner) {
  const ordinary = DATA.SQUAD.slice(0, 3).map((op, i) => Object.assign({}, op, {
    cls: ['scout', 'breacher', 'assaulter'][i], hpMax: 100
  }));
  const fourth = Object.assign({}, gunner ? DATA.SQUAD[3] : DATA.SQUAD[0], {
    id: gunner ? 'A4' : 'A5', cls: gunner ? 'gunner' : 'scout', hpMax: 100
  });
  // Include a gunner even for 1–2 member samples to prove suppression stays disabled.
  return gunner ? [fourth].concat(ordinary).slice(0, size) : ordinary.concat([fourth]).slice(0, size);
}
function namedNode(id) {
  return { id: 'PREP-' + id, layer: 0, index: 0, kind: 'battle', tier: 1,
    missionId: id, mods: { enemyBonus: 0, alertBonus: 0, label: '准备测试', desc: '固定输入' } };
}
const generated = ['prep-plan-1', 'prep-plan-2', 'prep-plan-3'].map(seed => ({
  name: seed, mission: GEN.generate(seed)
}));
const missions = generated.slice();
const legacyRun = { seed: 'prep-plan-fixed', difficulty: 'standard', alert: 0 };
for (const id of ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward']) {
  missions.push({ name: id, mission: RUN.missionForNode(legacyRun, namedNode(id)) });
}
for (const item of generated) {
  const low = clone(item.mission); low.budget = 3;
  missions.push({ name: item.name + '-budget3', mission: low });
}
/* Feasible boundary: budget1 has a wooden entrance, so a valid 0/1-cost plan exists. */
const cheap = clone(generated[0].mission); cheap.budget = 1;
missions.push({ name: 'mixed-wood-steel-budget1', mission: cheap });
const zero = clone(cheap); zero.budget = 0;
missions.push({ name: 'mixed-wood-steel-budget0', mission: zero });
/* Feasible boundary: steel-only is affordable (explosive costs2, budget3). */
const steel = clone(generated[0].mission);
steel.entries = steel.entries.filter(entry => entry.door === 'steel'); steel.budget = 3;
assert(steel.entries.length > 0, 'fixed seed must include steel entrance');
missions.push({ name: 'steel-only-budget3', mission: steel });

const coverage = { types: new Set(), gunner: new Set(), sizes: new Set(), postures: new Set() };
let plans = 0;
for (const item of missions) {
  const m = item.mission;
  coverage.types.add(m.type);
  const before = clone(m);
  for (const posture of RUN.POSTURES.map(p => p.id)) {
    for (let size = 1; size <= 4; size++) {
      for (const gunner of [false, true]) {
        const roster = rosterFor(size, gunner);
        const { plan, loadout } = auto(m, posture, roster);
        const validation = ENGINE.validatePlan(m, plan, loadout);
        const label = item.name + '/' + posture + '/n=' + size + '/gunner=' + gunner;
        check(validation.ok, label, {
          errors: validation.errors, budget: m.budget, cost: ENGINE.loadoutCost(loadout),
          tool: loadout.breachTool, entry: plan.primaryEntry
        });
        assert.strictEqual(plan.priority, 'threat');
        assert.strictEqual(plan.sweepOrder, 'none');
        assert.strictEqual(plan.retreatHp, 0); assert.strictEqual(plan.retreatLoss, 0);
        assert.strictEqual(plan.reloadAt, 0.35); assert.strictEqual(plan.gearWhen, 'auto');
        assert.strictEqual(plan.suppression, posture !== 'stealth' && size >= 3 && gunner, label);
        if (size < 3) assert.strictEqual(plan.secondaryEntry, null, label);
        assert(ENGINE.findEntry(m, plan.primaryEntry), label + ': primary exists');
        assert.deepStrictEqual(m, before, label + ': auto methods must not mutate mission');
        coverage.gunner.add(gunner); coverage.sizes.add(size); coverage.postures.add(posture);
        plans++;
      }
    }
  }
}
assert(coverage.types.has('rescue') && coverage.types.has('capture') && coverage.types.has('clear'));
assert.strictEqual(coverage.sizes.size, 4); assert.strictEqual(coverage.gunner.size, 2);
assert.strictEqual(coverage.postures.size, 3);

/* Genuinely impossible input is rejected: no affordable tool opens steel at budget1. */
for (const posture of RUN.POSTURES.map(p => p.id)) {
  const impossible = clone(steel); impossible.budget = 1;
  const { plan, loadout } = auto(impossible, posture, rosterFor(4, true));
  const result = ENGINE.validatePlan(impossible, plan, loadout);
  check(!result.ok, 'impossible-steel-budget1/' + posture, { errors: result.errors });
}

/* A newly selected normal/elite must carry meta health into run and then engine.
 * Use deterministic templates, not random character generation. */
for (const posture of RUN.POSTURES.map(p => p.id)) {
  const meta = RUN.defaultMeta();
  meta.characters = DATA.SQUAD.slice(0, 3).map((op, i) => Object.assign({}, op, {
    id: 'P' + i, cls: ['scout', 'breacher', 'assaulter'][i], hpMax: i === 2 ? 11 : 100,
    elite: i === 2, eliteId: i === 2 ? 'prep-injury-elite' : null,
    status: 'ok', injury: i === 0 ? 0 : 3, pollution: i * 21
  }));
  meta.squadIds = ['P0'];
  const run = { squad: { P0: { special: null, injury: 1, pollution: 4, status: 'ok' } },
    inventory: ['quietBell', 'coldPlate'] };
  const d = PREP.create(meta, run, 'injury-' + posture);
  assert(PREP.toggleMember(d, meta, 'P1').ok); assert(PREP.toggleMember(d, meta, 'P2').ok);
  d.posture = posture;
  const before = clone(meta.characters);
  assert(PREP.commit(d, meta, run).ok);
  assert.deepStrictEqual(run.squad.P1, { special: null, injury: 3, pollution: 21, status: 'ok' });
  assert.deepStrictEqual(run.squad.P2, { special: null, injury: 3, pollution: 42, status: 'ok' });
  assert.strictEqual(run.squad.P0.injury, 1, 'existing run injury is authoritative');
  const roster = meta.squadIds.map(id => CHARS.findCharacter(meta, id));
  const effects = RUN.effectsFor(run, roster);
  assert.deepStrictEqual(effects, {}, 'inventory items must not create effects without assignment');
  const m = generated[0].mission, { plan, loadout } = auto(m, posture, roster);
  const session = ENGINE.simulate(m, plan, loadout, 'prep-hold-' + posture, roster, {
    realtime: true, hold: true, squad: run.squad, specials: effects
  });
  assert(session.valid, posture + ': hold session must validate');
  const ops = session.snapshot().operators;
  for (const c of roster) {
    const op = ops.find(value => value.id === c.id);
    assert(op, 'selected member reaches engine');
    const expected = DATA.operatorMaxHp(c, run.squad[c.id].injury);
    assert.strictEqual(op.hpMax, expected, c.id + ': inherited injury lowers initial cap');
    assert.strictEqual(op.hp, expected, c.id + ': initial HP uses injured cap');
  }
  assert.strictEqual(ops.find(op => op.id === 'P1').hpMax, 70);
  assert.strictEqual(ops.find(op => op.id === 'P2').hpMax, 8);
  assert.deepStrictEqual(meta.characters, before, 'engine must not mutate persistent character health');
  assert.deepStrictEqual(run.squad.P1, { special: null, injury: 3, pollution: 21, status: 'ok' });
  assert.deepStrictEqual(RUN.effectsFor(run, roster), {});
  checks++;
}
console.log('preparation-plan-test: ' + plans + ' feasible plan cases + 3 impossible-budget checks + 3 injury/effect boundaries; ' +
  (checks - failures.length) + '/' + checks + ' checks passed');
if (failures.length) {
  // Group identical root causes rather than printing every matrix permutation.
  const groups = new Map();
  for (const failure of failures) {
    const key = failure.label.split('/')[0] + '/' + failure.label.split('/')[1] + ': ' + failure.detail.errors.join('; ');
    if (!groups.has(key)) groups.set(key, { count: 0, sample: failure });
    groups.get(key).count++;
  }
  for (const [key, group] of groups) {
    console.error('FAIL ' + key + ' (' + group.count + ' cases) ' + JSON.stringify(group.sample.detail));
  }
  process.exitCode = 1;
} else console.log('All automatic preparation plans validate.');
