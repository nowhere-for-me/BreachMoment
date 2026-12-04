'use strict';

const assert = require('node:assert/strict');
const { frozenInput } = require('../tools/audit/frozen-replay.cjs');
const { load } = require('../tools/audit/combat-diagnostic.cjs');

function scene(gear, specials = {}, options = {}) {
  const f = frozenInput('multi-2');
  f.loadout.gear = gear;
  const diagnostics = load({ enabled: false });
  const session = diagnostics.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster,
    { ...f.opts, alert: 0, specials, ...options });
  assert(session.valid);
  return { session, fixture: diagnostics.fixture() };
}

function firstMove(gear) {
  const { session, fixture } = scene(gear);
  let move;
  for (let i = 0; i < 250 && !move && !session.done(); i++) {
    session.step(0.1);
    move = session.drain().find(event => event.kind === 'move' && event.side === 'op');
  }
  assert(move, 'operator movement fixture must exercise a real move');
  return { path: structuredClone(move.path), speed: fixture.ops.find(op => op.id === move.id).routeSpeed };
}

const light = firstMove({});
const heavy = firstMove({ heavyArmor: true });
assert.deepEqual(heavy.path, light.path);
assert(Math.abs(heavy.speed / light.speed - 0.94) < 1e-10, 'plates slow the same movement by 6%');

const alert = ({ fixture }) => Array.from(fixture.enemies, enemy => enemy.alert);
const base = alert(scene({}));
const costly = alert(scene({}, { riftEye: { name: '裂隙之眼', opId: 'A1', backlash: 1 } }));
assert(costly.some((a, i) => a > base[i]), 'backlash must affect the ongoing operation');
assert.deepEqual(costly, base.map(a => Math.min(6, a + 1)));
console.log('PASS heavy armor route speed and opening backlash', light.speed, heavy.speed, base, costly);
