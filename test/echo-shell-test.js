'use strict';
const assert = require('node:assert/strict');
global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const ENGINE = require('../app/src/js/engine.js');
const { load } = require('../tools/audit/combat-diagnostic.cjs');
const { input } = require('../tools/audit/combat-baseline.cjs');
const roster = global.CQB_DATA.SQUAD;
const create = (meta, seed = 'det:echo-pilot-6') => RUN.createRun(meta, seed, roster, 'standard', { single: true });

const meta = RUN.defaultMeta();
const run = create(meta);
const mission = RUN.missionForNode(run, run.node);
const shells = mission.enemies.filter(e => e.anomalyId === RUN.ECHO.id);
assert.equal(shells.length, 1);
const [shell] = shells;
assert.equal(shell.floor, mission.echoFloor);
assert.equal(shell.behavior, 'standard');
assert.deepEqual(create(meta).mission.enemies, mission.enemies);
assert(!RUN.canSalvage(meta, 'phaseClamp'));
assert(!run.inventory.includes('phaseClamp'));
const { loadout } = RUN.autoLoadout(mission, 'rescue', roster);
const { plan } = RUN.autoPlan(mission, 'rescue', loadout, roster);
const sim = ENGINE.simulate(mission, plan, loadout, run.seed, roster, {
  realtime: true, difficulty: RUN.difficultyById('standard')
});
assert.equal(sim.valid, true);
assert.equal(sim.stats.success, true);
const pulses = sim.events.filter(e => e.kind === 'echoInstability');
assert.equal(pulses.length, 1);
assert.equal(pulses[0].enemyId, shell.id);
const capture = sim.events.find(e => e.kind === 'contain' && e.anomalyId === RUN.ECHO.id);
assert(capture && capture.t > pulses[0].t);
assert.equal(capture.enemyId, shell.id);

const failedRun = create(meta);
const failed = RUN.applyMissionResult(failedRun, failedRun.node, {
  ...sim, stats: { ...sim.stats, success: false }
}, meta);
assert(failed.notes.some(s => /同一场行动中封存并获胜/.test(s)));
assert.equal(meta.echoCapture, null);
assert(!meta.armory.includes('phaseClamp'));
const noCapture = create(meta);
RUN.applyMissionResult(noCapture, noCapture.node, {
  ...sim, events: sim.events.filter(e => e !== capture)
}, meta);
assert.equal(meta.echoCapture, null, 'a win without containment cannot award the item');
const rec = RUN.applyMissionResult(run, run.node, sim, meta);
assert(rec.notes.some(s => /稳相夹永久开放配发/.test(s)));
assert.equal(meta.echoCapture.floor, capture.floor);
assert.equal(meta.echoCapture.time, capture.t);
assert.equal(meta.echoCapture.operator, capture.callsign);
assert.equal(run.inventory.filter(id => id === 'phaseClamp').length, 1);
assert(!run.pendingLoot.choices.includes('phaseClamp'));
const saved = JSON.stringify(meta);
assert.equal(RUN.applyMissionResult(run, run.node, sim, meta), rec);
assert.equal(JSON.stringify(meta), saved);
const restored = RUN.normalizeMeta(JSON.parse(saved));
assert.deepEqual(restored.echoCapture, meta.echoCapture);
assert.equal(restored.blueprints.filter(id => id === 'phaseClamp').length, 1);
assert.equal(restored.armory.filter(id => id === 'phaseClamp').length, 1);
const next = create(restored, 'det:next-action');
assert.equal(next.inventory.filter(id => id === 'phaseClamp').length, 1);
assert.equal(RUN.assignSpecial(next, roster[0].id, 'phaseClamp'), true);
assert.equal(RUN.assignSpecial(next, roster[1].id, 'phaseClamp'), false);
assert.equal(RUN.canSalvage(restored, 'phaseClamp'), false);
assert.equal(RUN.salvageSpecial(restored, next, 'phaseClamp'), null);
const lost = RUN.applyMissionResult(next, next.node, {
  stats: { success: false, operatorStates: [{ ...roster[0], status: 'kia' }] }, events: []
}, restored);
assert(lost);
assert.equal(create(restored, 'det:third-action').inventory.filter(id => id === 'phaseClamp').length, 1);

function interrupted({ equipped = true, wearer = true, status = 'ok', retreat = false } = {}) {
  const d = load();
  const f = input('drydock');
  if (equipped) f.opts.specials = { phaseClamp: { opId: f.roster[wearer ? 0 : 1].id, name: '稳相夹' } };
  const session = d.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, f.opts);
  const h = d.fixture();
  const op = h.ops[0];
  const target = h.enemies[0];
  Object.assign(op, { busy: 'contain', containTarget: target.id, containT: 2, containHp0: op.hp,
    hp: op.hp - 3 * op.hpScale, status });
  Object.assign(target, { status: 'active', hp: 20 });
  if (retreat) session.setRetreat(true);
  h.containTick(0.25);
  return { session, h, op, target };
}
for (const scenario of [{ equipped: false }, { wearer: false }, { status: 'downed' }, { retreat: true }]) {
  const { session, op } = interrupted(scenario);
  assert.equal(op.busy, null);
  assert(!session.drain().some(e => e.kind === 'phaseClamp'));
}
const { session, h, op, target } = interrupted();
assert.equal(op.containT, 1.75);
assert.equal(op.containHp0, op.hp, 'clamp preserves actual damage and resets the interruption baseline');
assert.equal(session.drain().filter(e => e.kind === 'phaseClamp').length, 1);
h.containTick(1.75);
assert.equal(target.status, 'contained', 'saved containment completes');
const other = h.enemies[1];
Object.assign(other, { status: 'active', hp: 20 });
Object.assign(op, { busy: 'contain', containT: 2, containTarget: other.id, containHp0: op.hp + 3 * op.hpScale });
h.containTick(0.25);
assert.equal(op.busy, null, 'the item can save just one containment per action');
assert(!session.drain().some(e => e.kind === 'phaseClamp'));
console.log('PASS generated echo shell, live containment and victory, provenance, permanent issue and one-use containment protection');
