'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compileEngine, frozenInput } = require('../tools/audit/frozen-replay.cjs');

// Add fixture controls to a VM-only copy of the battle engine. The game bundle has no test hooks.
const source = fs.readFileSync(require.resolve('../app/src/js/engine'), 'utf8');
const anchor = '    function rtSession() {';
assert.equal(source.split(anchor).length, 2);
const engine = compileEngine(source.replace(anchor, `    function rtSession() {
      return { valid: true, operators: operators, enemies: enemies, spOf: spOf,
        shoot: enemyShoot, blast: blastAt, rescue: finishRescue, killEnemy: downEnemy,
        events: events, setRng: function (fn) { rng = fn; },
        charges: function () { gainSkillCharge(); } };`));

function scene({ knightSlot = 1, gear = {}, specials = {} } = {}) {
  const { mission, plan, loadout, seed, roster, opts } = frozenInput('multi-2');
  const knightId = roster[knightSlot].id;
  Object.assign(roster[knightSlot], {
    elite: true, eliteId: 'whiteKnight', hpMax: 200,
    skill: { name: '舍己', timing: 'passive', effect: 'whiteKnightSacrifice' },
  });
  const sim = engine.simulate(mission, plan, { ...loadout, gear }, seed, roster,
    { ...opts, specials, realtime: true, hold: true });
  assert(sim.valid);
  const knight = sim.operators.find(op => op.id === knightId);
  const [ally, ally2] = sim.operators.filter(op => op !== knight);
  for (const op of sim.operators) Object.assign(op, { entered: false, outside: false });
  Object.assign(ally, { entered: true, floor: 0, x: 34, y: 20, suppressed: 0 });
  Object.assign(knight, { entered: true, floor: 1, x: 35, y: 20, suppressed: 0 });
  const enemy = sim.enemies[0];
  Object.assign(enemy, { status: 'active', hp: 10, floor: 0, x: 30, y: 20, hidden: false,
    stun: 0, suppressed: 0, hesitated: false, peekOn: false, facing: 0, weapon: 'rifle', sense: null });
  const space = sim.spOf(enemy);
  space.sight = () => true;
  space.coverAt = () => 0;
  sim.setRng(() => 0);
  sim.events.length = 0;
  return { sim, knight, ally, ally2, enemy };
}

const skillProcs = sim => Array.from(sim.events.filter(event => event.kind === 'skillProc' && event.name === '舍己'));

{
  const { sim, knight, ally, enemy } = scene({ gear: { heavyArmor: true } });
  assert.equal(knight.hp, 200);
  for (let i = 0; i < 10; ++i) sim.charges();
  assert.equal(knight.chargeMax, 0);
  assert.equal(knight.charge, 0);
  assert(sim.shoot(enemy, 3));
  const damage = 200 - knight.hp;
  assert(damage >= 10 && damage % 10 === 0, 'preserve the original target’s displayed HP unit');
  assert.equal(ally.hp, 100);
  assert.equal(ally.suppressed, 0);
  assert(knight.suppressed > 0);
  assert.equal(knight.hpLost, damage);
  assert.equal(knight.hpLost / knight.hpScale + knight.damageScoreAdjustment, damage / 10);
  const [proc] = skillProcs(sim);
  assert.equal(proc.targetIds[0], ally.id);
  assert.equal(proc.dmg, damage);
  const hit = sim.events.find(event => event.kind === 'wound');
  assert.equal(hit.opId, knight.id);
  assert.equal(hit.protectedOpId, ally.id);
}

{
  const { sim, knight, ally, enemy } = scene();
  knight.hp = 15;
  ally.hp = 5;
  ally.woundSave = true;
  knight.woundSave = true;
  assert(sim.shoot(enemy, 3));
  assert.equal(ally.hp, 5);
  assert(ally.woundSave, 'teammate’s one-time save is not consumed');
  assert.equal(knight.hp, 10);
  assert.equal(knight.woundSave, false);
  assert(sim.shoot(enemy, 3));
  assert.equal(knight.status, 'downed');
  assert.equal(knight.hp, 0);
  assert.equal(knight.downFloor, 1);
  assert.equal(ally.hp, 5, 'the lethal hit has no spillover');
  assert(sim.shoot(enemy, 3));
  assert.equal(ally.woundSave, false, 'the next bullet can hurt the unprotected teammate');
  sim.rescue(ally, knight);
  assert.equal(knight.status, 'ok');
  assert.equal(knight.hp, 30, 'revival uses the normal operator treatment scale');
  const allyHp = ally.hp;
  assert(sim.shoot(enemy, 3));
  assert.equal(ally.hp, allyHp, 'protection returns with rescue');
}

{
  const control = scene();
  control.knight.entered = false;
  assert(control.sim.shoot(control.enemy, 3));
  const directHit = scene();
  directHit.ally.entered = false;
  Object.assign(directHit.knight, { floor: 0, x: directHit.ally.x, y: directHit.ally.y });
  assert(directHit.sim.shoot(directHit.enemy, 3));
  assert.equal(200 - directHit.knight.hp, 100 - control.ally.hp,
    'a comparable direct hit uses the same damage scale for the White Knight');
  assert.equal(skillProcs(directHit.sim).length, 0);
}

{
  const { sim, knight, ally, enemy } = scene();
  knight.outside = true;
  assert(sim.shoot(enemy, 3));
  assert(ally.hp < 100);
  assert.equal(knight.hp, 200);
  assert.equal(skillProcs(sim).length, 0);
}

for (const knightSlot of [0, 3]) {
  const { sim, knight, ally, ally2 } = scene({ knightSlot, gear: { heavyArmor: true } });
  const grenade = { ownerLabel: '测试投掷物', ownerId: 'test', floor: 0, x: 34, y: 20 };
  Object.assign(knight, { hp: 1, floor: 0, x: 34, y: 20 });
  Object.assign(ally2, { entered: true, floor: 0, x: 35, y: 20, suppressed: 0 });
  sim.blast(grenade);
  assert.equal(knight.status, 'downed');
  assert.equal(ally.hp, 100);
  assert.equal(ally2.hp, 100);
  assert.equal(ally.suppressed, 0);
  assert.equal(ally2.suppressed, 0);
  assert.equal(knight.suppressed, 1);
  assert.equal(knight.hpLost, 30, 'include direct hit once plus both allies’ damage after armor');
  assert.equal(sim.events.filter(event => event.kind === 'downed').length, 1);
  assert.equal(skillProcs(sim).length, 1);
  assert.equal(skillProcs(sim)[0].dmg, 20);
  assert.equal(sim.events.find(event => event.kind === 'enemyBlast').hit, 3);
  sim.blast(grenade);
  assert.equal(ally.hp, 90);
  assert.equal(ally2.hp, 90);
  assert.equal(skillProcs(sim).length, 1);
}

{
  const { sim, knight, ally, enemy } = scene();
  // Volatile enemy blast selects the only eligible nearby fixture ally using RNG=0.
  knight.entered = false;
  sim.killEnemy(Object.assign(enemy, { traits: ['volatile'] }));
  assert.equal(ally.hp, 40);
  assert.equal(knight.hp, 200);
}
{
  const { sim, knight, ally, enemy } = scene({ knightSlot: 3 });
  sim.killEnemy(Object.assign(enemy, { traits: ['volatile'] }));
  assert.equal(ally.hp, 100);
  assert.equal(ally.suppressed, 0);
  assert.equal(knight.hp, 140);
  assert.equal(knight.suppressed, 0.6);
  assert.equal(skillProcs(sim)[0].dmg, 60);
}

// Exercise the unmodified real-time loop with all movement, targeting and timing enabled.
{
  const engine = require('../app/src/js/engine');
  const { mission, plan, loadout, seed, roster, opts } = frozenInput('multi-2');
  Object.assign(roster[1], {
    elite: true, eliteId: 'whiteKnight', hpMax: 200,
    skill: { name: '舍己', timing: 'passive', effect: 'whiteKnightSacrifice' },
  });
  const session = engine.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: true, hold: true });
  assert(session.valid);
  const knightId = roster[1].id;
  assert.equal(session.snapshot().operators.find(op => op.id === knightId).hpMax, 200);
  const events = [];
  for (let tick = 0; tick < 5000 && !session.done(); tick++) {
    session.step(0.1);
    events.push(...session.drain());
  }
  assert(session.done());
  const proc = events.find(event => event.kind === 'skillProc' && event.name === '舍己');
  assert(proc && proc.opId === knightId && proc.targetIds.some(id => id !== knightId));
  assert(session.result().stats.specialNotes.some(note => note.includes('白骑士 · 舍己')));
}

console.log('PASS White Knight cross-floor gunfire and volatile damage, transferred suppression, save priority, lethal hit, rescue, exit, order-independent grenade, and live battle');
