'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const DATA = global.CQB_DATA = require('../app/src/js/missions');
const RUN = require('../app/src/js/run');
const GEN = require('../app/src/js/generator');
const ENGINE = require('../app/src/js/engine');
const { compileEngine } = require('../tools/audit/frozen-replay.cjs');

const roster = DATA.SQUAD.slice(0, 2);
const layout = { room: { x: 5, y: 5, w: 90, h: 60 }, walls: [], covers: [] };
const west = { id: 'west-door', code: 'A', label: 'West', type: 'door', door: 'wood', x: 5, y: 35, arrow: 'right', zones: ['near', 'mid'] };
const east = { ...west, id: 'east-door', code: 'B', label: 'East', x: 95, arrow: 'left' };
const mission = {
  id: 'rescue-objective-fixture', type: 'rescue', budget: 12, objective: { title: 'Rescue' }, layout,
  entries: [west, east], intel: { armedMin: 1, armedMax: 1 },
  floors: [
    { index: 0, name: 'F1', layout, entries: [west, east], stairs: [{ x: 45, y: 20, w: 8, h: 8, toFloors: [1] }] },
    { index: 1, name: 'F2', layout, entries: [], stairs: [{ x: 45, y: 20, w: 8, h: 8, toFloors: [0] }] },
    { index: 2, name: 'F3', layout, entries: [], stairs: [] }
  ],
  briefingAreas: [
    { id: 'west', label: 'West wing', floor: 1, x: 5, y: 32, w: 43, h: 32 },
    { id: 'east', label: 'East wing', floor: 1, x: 52, y: 32, w: 43, h: 32 }
  ],
  hostage: { label: 'Technician', name: 'A', depth: 'far', x: 17, y: 57, floor: 1 },
  enemies: [{ id: 'unrelated', label: 'Isolated', pinned: true, x: 68, y: 21, floor: 2,
    cover: 0, hp: 50, depth: 'far', weapon: 'pistol', alert: 1 }]
};
const enabled = RUN.prepareAutonomousMission(mission);
const kit = { breachTool: 'ram', gear: {}, throwables: {} };
const seed = 'rescue-objective-test';
const opts = { realtime: true, hold: true };
function proposal(site, dir) { return RUN.autoPlan(site, 'stealth', kit, roster, dir); }
function start(site, dir, engine = ENGINE) { return engine.simulate(site, proposal(site, dir).plan, kit, seed, roster, opts); }
function until(battle, predicate, maxSeconds = 200) {
  for (let i = 0; i < maxSeconds * 5 && !battle.done() && !predicate(); i++) battle.step(0.2);
  assert(predicate(), 'expected state before the limit');
}
function complete(battle) { until(battle, () => battle.done()); return battle.result(); }

{
  const generated = GEN.generate('rescue-public-floor', { objective: 'rescue' });
  const upgraded = RUN.missionForNode({ mission: generated }, { gen: true }, { autonomy: true });
  assert.equal(upgraded.rescueObjective, true);
  assert.equal(generated.briefingAreas, undefined);
  assert.equal(RUN.missionForNode({ mission: generated }, { gen: true }).rescueObjective, undefined);
  assert.equal(upgraded.briefingAreas.length, 2);
  assert.deepEqual(upgraded.briefingAreas.map(a => a.floor), Array(2).fill(generated.hostage.floor));
  assert.equal(upgraded.briefingAreas.filter(a => a.lead).length, 1);
  const publicLead = lead => ({ ...enabled, briefingAreas: enabled.briefingAreas.map(a => ({ ...a, lead: a.id === lead })) });
  assert.equal(proposal(publicLead('east')).plan.rescueDirection, 'east');
  assert.equal(proposal(publicLead('west')).plan.rescueDirection, 'west');
  assert.equal(proposal(publicLead('east'), 'west').plan.rescueDirection, 'west');
  const original = proposal(enabled, 'west');
  const altered = { ...enabled, hostage: { ...enabled.hostage, x: 85, depth: 'near' },
    enemies: [{ ...enabled.enemies[0], x: 20, traits: ['lurker'] }] };
  assert.deepEqual(proposal(altered, 'west'), original, 'briefing has no hidden coordinates or enemy roster inputs');
  assert.deepEqual(RUN.autoLoadout(altered, 'rescue', roster), RUN.autoLoadout(enabled, 'rescue', roster));
  assert.deepEqual(original.rescueDirections.map(d => d.id), ['west', 'east']);
  assert.notEqual(proposal(enabled, 'east').plan.rescueDirection, original.plan.rescueDirection);
  console.log('PASS public briefing opt-in, direction comparison, and hidden-data independence');
}

{
  const westBattle = start(enabled, 'west');
  const eastBattle = start(enabled, 'east');
  assert.equal(westBattle.snapshot().hostage, null);
  assert.equal(westBattle.snapshot().rescueObjective.areaId, 'west');
  assert.equal(eastBattle.snapshot().rescueObjective.areaId, 'east');
  const westResult = complete(westBattle);
  const eastResult = complete(eastBattle);
  const firstSearchAfterClimb = result => {
    const climb = result.events.findIndex(e => e.kind === 'floorChange' && e.floor === 1 && e.side === 'op');
    assert(climb >= 0);
    return result.events.slice(climb + 1).find(e => e.kind === 'move' && e.reason === 'objectiveSearch');
  };
  assert(firstSearchAfterClimb(westResult).toX < 50);
  assert(firstSearchAfterClimb(eastResult).toX > 50);
  assert(eastResult.events.some(e => e.kind === 'rescueSearchArea' && e.areaId === 'west'));
  for (const result of [westResult, eastResult]) {
    assert(result.stats.success);
    assert.equal(result.stats.hostage, 'extracted');
    assert(result.state.enemies.some(e => e.status === 'active'));
    assert.equal(result.state.rescueObjective.phase, 'extracted');
    const discovered = result.events.find(e => e.kind === 'hostageFound');
    const escort = result.events.find(e => e.kind === 'hostageEscort');
    const extracted = result.events.find(e => e.kind === 'hostageExtracted');
    assert(discovered.t <= escort.t && escort.t < extracted.t);
    assert.equal(extracted.floor, 0);
    assert.equal(extracted.opId, escort.opId);
    assert(mission.entries.some(e => e.id === extracted.entryId));
  }
  console.log('PASS distinct search regions, fallback search, and extraction with a surviving enemy');
}

{
  const legacy = start(mission, 'west');
  assert.equal(legacy.snapshot().rescueObjective, undefined);
  assert.equal(legacy.snapshot().hostage.status, 'safe');
  const plan = proposal(mission, 'west').plan;
  const a = ENGINE.simulate(mission, plan, kit, seed, roster);
  const b = ENGINE.simulate(enabled, { ...plan, rescueObjective: true, rescueDirection: 'east' }, kit, seed, roster);
  assert.deepEqual(a.stats, b.stats);
  assert.deepEqual(a.events, b.events);
  console.log('PASS legacy realtime remains opt-in and round outcomes are identical');
}

const anchor = '        step: rtStepOnce,';
const source = fs.readFileSync(require.resolve('../app/src/js/engine'), 'utf8');
assert.equal(source.split(anchor).length, 2);
const fixtureEngine = compileEngine(source.replace(anchor, `
        fixture: { ops: operators, enemies: enemies, hostage: hostage, space: spOf,
          exit: function (op) { return rescueExitPlan(op, objectiveExitThreats(), [op.floor]); },
          setTime: function (value) { rtElapsed = value; beatAcc = RTC.BEAT - RTC.STEP / 2; } },
${anchor}`));

{
  const battle = start(enabled, 'west', fixtureEngine);
  const { ops, enemies, setTime } = battle.fixture;
  until(battle, () => !!battle.snapshot().rescueObjective.escortId);
  const before = battle.snapshot();
  const escort = ops.find(op => op.id === before.rescueObjective.escortId);
  const victim = ops.find(op => op !== escort);
  const safePoint = battle.fixture.space(escort).nearestFree(escort.x + 1, escort.y + 1);
  Object.assign(victim, safePoint, { floor: escort.floor, status: 'downed', hp: 0, entered: true,
    outside: false, withdrawn: false, bleedOut: 60, route: null, stun: 0, stairT: 0, stairTarget: null });
  setTime(Math.max(25, battle.elapsed()));
  battle.step(0.05);
  assert(escort.aidTarget === victim.id || escort.evacTarget === victim.id, 'casualty assignment preempts escort');
  assert(battle.drain().some(e => e.kind === 'hostageEscortLost' && e.opId === escort.id));
  assert.equal(battle.snapshot().rescueObjective.escortId, null);
  assert(enemies.some(e => e.status === 'active'));
  const result = complete(battle);
  assert(result.events.some(e => (e.kind === 'revive' && e.victimId === victim.id) ||
    (e.kind === 'casualtyEvacuated' && e.opId === victim.id)));
  assert.equal(result.stats.success, true);
  console.log('PASS casualty interrupts escort and evacuation resumes');
}

{
  const closed = { ...west, disabled: true };
  const site = { ...enabled, entries: [closed, east], floors: [
    { ...enabled.floors[0], entries: [closed, east] }, ...enabled.floors.slice(1)
  ] };
  const outcome = complete(start(site, 'west'));
  assert.equal(outcome.stats.success, true);
  assert.equal(outcome.state.rescueObjective.exitId, east.id);

  const battle = start(enabled, 'west', fixtureEngine);
  const [operator] = battle.fixture.ops;
  Object.assign(operator, { x: 14, y: 35, floor: 0, entered: true, outside: false, stairT: 0 });
  const [foe] = battle.fixture.enemies;
  Object.assign(foe, { x: 20, y: 30, floor: 0, status: 'active', hp: 50, hidden: false, stun: 0 });
  assert.equal(battle.fixture.exit(operator).entry.id, east.id, 'observed danger rules out the nearer exit');
  foe.hidden = true;
  assert.equal(battle.fixture.exit(operator).entry.id, west.id, 'a hidden foe has no effect on exit scoring');
  console.log('PASS alternate exit selection considers usable exits and observed danger');
}
