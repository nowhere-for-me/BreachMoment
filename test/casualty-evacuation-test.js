'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const DATA = global.CQB_DATA = require('../app/src/js/missions');
const RUN = require('../app/src/js/run');
const { compileEngine, frozenInput } = require('../tools/audit/frozen-replay.cjs');

// Expose mutable scene controls in a VM-only copy, using the actual session API to advance the game.
const anchor = '        mission: mission,\n        plan: plan,\n        loadout: loadout,\n        step: rtStepOnce,';
const source = fs.readFileSync(require.resolve('../app/src/js/engine'), 'utf8');
assert.equal(source.split(anchor).length, 2);
const engine = compileEngine(source.replace(anchor, `
        fixture: { ops: operators, enemies: enemies, space: spOf, decide: rtCasualtyDecision,
          setTime: function (value) { rtElapsed = value; beatAcc = RTC.BEAT - RTC.STEP / 2; }, rtc: RTC },
${anchor}`));

function scene(id = 'belfry') {
  const { mission, plan, loadout, seed, roster, opts } = frozenInput(id);
  const battle = engine.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: true, hold: true });
  assert(battle.valid);
  const { ops, enemies, space, setTime, decide, rtc } = battle.fixture;
  const [carrier, patient, ...others] = ops;
  const entry = mission.entries[0];
  const sp = space({ floor: 0 });
  const out = sp.nearestFree(entry.x, entry.y);
  for (const op of ops) Object.assign(op, { floor: 0, x: out.x + 8, y: out.y, status: 'ok',
    entered: false, outside: true, fireCd: 999, withdrawn: true, route: null, busy: null,
    contactId: null, reloadT: 0, stun: 0, stairTarget: null, stairT: 0, skill: null });
  Object.assign(carrier, { entered: true, outside: false, withdrawn: false });
  Object.assign(patient, { x: carrier.x + 1, status: 'downed', entered: true, outside: false, withdrawn: false,
    hp: 0, bleedOut: 45, reviving: false, downCause: 'gunfire' });
  for (const enemy of enemies) Object.assign(enemy, { hp: 0, status: 'down', fireCd: 999, route: null });
  for (const floor of mission.floors ? mission.floors.keys() : [0]) {
    const map = space({ floor });
    map.nearestFree = (x, y) => ({ x, y });
    map.findPath = (x, y, tx, ty) => [{ x: tx, y: ty }];
    map.walkable = () => true;
    map.sight = () => false;
    map.coverAt = () => 0;
  }
  setTime(25);
  battle.drain();
  return { battle, carrier, patient, others, enemies, sp, entry, out, decide, rtc, space };
}

function expose(s) {
  const foe = s.enemies[0];
  Object.assign(foe, { x: s.patient.x + 6, y: s.patient.y, floor: s.patient.floor,
    hp: 99, status: 'active', hidden: false, stun: 0, suppressed: 0, fireCd: 999, hesitated: true });
  s.space(foe).sight = () => true;
  return foe;
}

function finish(battle, limit = 90) {
  for (let i = 0; i < limit * 20 && !battle.done(); i++) battle.step(0.05);
  assert(battle.done(), 'fixture reaches a terminal result');
  return battle.result();
}

{
  const s = scene();
  const r = finish(s.battle);
  assert(r.events.some(e => e.kind === 'revive' && e.victimId === s.patient.id));
  assert.equal(r.stats.casualtyEvacuated, 0);
  assert.equal(r.stats.kia, 0);
  console.log('PASS last kill leaves time for safe treatment');
}

{
  const s = scene();
  expose(s);
  s.patient.bleedOut = 5;
  s.battle.step(0.05);
  const ordered = s.battle.drain().filter(e => e.kind === 'cmd' && e.what === 'autoRetreat');
  assert.equal(ordered.length, 1);
  assert.equal(ordered[0].reason, 'casualty');
  assert.equal(ordered[0].opId, s.patient.id);
  const r = finish(s.battle);
  assert(r.events.some(e => e.kind === 'drag' && e.phase === 'evacuate' && e.victimId === s.patient.id));
  assert(r.events.some(e => e.kind === 'casualtyEvacuated' && e.opId === s.patient.id && e.carrierId === s.carrier.id));
  assert.equal(r.stats.casualtyEvacuated, 1);
  assert.equal(r.stats.kia, 0);
  assert.equal(r.stats.operatorStates.find(o => o.id === s.patient.id).casualtyEvacuated, true);
  assert.equal(r.state.operators.find(o => o.id === s.patient.id).outside, true);
  console.log('PASS last viable evacuation triggers retreat and preserves the casualty');
}

{
  const s = scene();
  expose(s);
  s.patient.bleedOut = 5;
  s.decide();
  s.battle.setRetreat(false);
  assert.equal(s.carrier.evacTarget, null);
  assert.equal(s.patient.evacBy, null);
  s.decide();
  assert.equal(s.battle.commands().retreat, false);
  console.log('PASS manual cancellation clears assignments and suppresses auto-retreat');
}

{
  const s = scene();
  expose(s);
  s.patient.bleedOut = 1;
  s.decide();
  assert.equal(s.battle.commands().retreat, false);
  assert.equal(s.patient.evacBy, undefined);
  for (const op of [s.carrier, ...s.others]) op.status = 'kia';
  const r = finish(s.battle);
  assert(r.events.some(e => e.kind === 'casualtyLost' && e.opId === s.patient.id));
  assert.equal(r.stats.operatorStates.find(o => o.id === s.patient.id).status, 'kia');
  console.log('PASS no feasible extraction produces permanent loss');
}

{
  const s = scene('multi-2');
  const [downstairs, upstairs] = s.battle.mission.floors.map(f => f.stairs[0]);
  const center = stair => ({ x: stair.x + stair.w / 2, y: stair.y + stair.h / 2 });
  Object.assign(s.carrier, center(downstairs));
  Object.assign(s.patient, center(upstairs), { floor: 1 });
  s.battle.setRetreat(true);
  const r = finish(s.battle);
  const climbs = r.events.filter(e => e.kind === 'floorChange' && e.id === s.carrier.id);
  assert.equal(climbs.length, 2);
  assert.equal(climbs[0].floor, 1);
  assert.equal(climbs[1].floor, 0);
  assert(r.events.some(e => e.kind === 'casualtyEvacuated' && e.opId === s.patient.id && e.floor === 0));
  assert(r.events.some(e => e.kind === 'retreatDone'));
  assert(r.stats.time < s.battle.timeLimit(), 'last pair withdrawn settles without waiting for timeout');
  console.log('PASS cross-floor pickup, return downstairs, and local withdrawal settlement');
}

{
  const s = scene();
  const roster = DATA.SQUAD.map((o, i) => ({ ...o, callsign: 'BR-04-' + (i + 1) }));
  const meta = RUN.defaultMeta();
  meta.characters = roster.map(o => ({ ...o, level: 1, injury: 0, pollution: 0, status: 'ok' }));
  meta.squadIds = roster.map(o => o.id);
  const run = RUN.createRun(meta, 'casualty-archive', roster, 'standard');
  const node = run.layers[0][0];
  const lost = s.others[0];
  Object.assign(lost, { status: 'downed', entered: true, outside: false, bleedOut: 1, hp: 0, reviving: false });
  s.patient.bleedOut = 5;
  expose(s);
  s.battle.step(0.05);
  const r = finish(s.battle);
  RUN.applyMissionResult(run, node, r, meta);
  const survivor = meta.characters.find(o => o.id === s.patient.id);
  assert(survivor && survivor.status === 'ok' && survivor.injury === 2);
  assert(!meta.characters.some(o => o.id === lost.id));
  assert.equal(run.squad[lost.id].status, 'kia');
  assert.equal(meta.honorRoll.length, 1);
  console.log('PASS extracted casualty persists with serious injury; failed rescue is honored and removed');
}

{
  const s = scene();
  expose(s);
  s.patient.bleedOut = 6.5;
  let evac = null;
  for (let i = 0; i < 200 && !evac; i++) {
    s.battle.step(0.05);
    evac = s.battle.drain().find(e => e.kind === 'casualtyEvacuated');
  }
  assert(evac);
  assert.equal(s.battle.commands().retreat, false);
  assert.equal(s.carrier.outside, false);
  assert.equal(s.carrier.entered, true);
  assert.equal(s.patient.outside, true);
  console.log('PASS local evacuation leaves the casualty outside and returns the carrier to duty');
}
