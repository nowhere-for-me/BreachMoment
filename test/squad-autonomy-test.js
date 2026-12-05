'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { compileEngine, readEngine, frozenInput } = require('../tools/audit/frozen-replay.cjs');

const source = fs.readFileSync(require.resolve('../app/src/js/engine'), 'utf8');
const anchor = '        step: rtStepOnce,';
assert.equal(source.split(anchor).length, 2);
const engine = compileEngine(source.replace(anchor, `
        fixture: { operators: operators, enemies: enemies, space: spOf, shoot: opShoot,
          decide: rtCasualtyDecision, tick: rtTick, refreshCover: rtRefreshCover, rtc: RTC,
          move: function (op, path) { return emitMove(op, 'op', path, 'los', 15); },
          setElapsed: function (t) { rtElapsed = t; }, setRng: function (fn) { rng = fn; } },
${anchor}`));

function scene() {
  const f = frozenInput('multi-2');
  const battle = engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster,
    { ...f.opts, realtime: true, hold: true });
  assert(battle.valid);
  const h = battle.fixture;
  h.operators.forEach((o, i) => Object.assign(o, {
    x: 20 + i, y: 20, floor: 0, entered: false, outside: false, status: 'ok', withdrawn: false,
    route: null, routeIdx: 0, busy: null, reloadT: 0, fireCd: 0, stun: 0, suppressed: 0,
    stairT: 0, stairTarget: null, bodyT: 0, advanced: true, jammed: true, acc: 0.9,
    roundsInMag: 50, spareMags: 1, skill: null,
  }));
  h.enemies.forEach(e => Object.assign(e, { status: 'down', hp: 0, route: null }));
  const space = h.space(h.operators[0]);
  space.sight = space.walkable = () => true;
  space.coverAt = () => 0;
  space.findPath = (_x, _y, x, y) => [{ x, y }];
  space.nearestFree = (x, y) => ({ x, y });
  space.coverSpots = () => [];
  space.darkRects = [];
  h.setElapsed(25);
  h.setRng(() => 0.99);
  battle.drain();
  return { battle, h, space };
}

function foeAt(e, x, y) {
  Object.assign(e, { x, y, floor: 0, status: 'active', hp: 200, hpMax: 200, hidden: false,
    stun: 0, suppressed: 0, fireCd: 999, peekOn: false, armorHp: 0 });
}

function depend(mover, cover, foe, reason = 'rescue') {
  Object.assign(mover, { entered: true, x: 20, y: 26, route: [{ x: 24, y: 27 }], routeReason: reason,
    routeSpeed: 8, boundCoverId: cover.id, boundFoeId: foe.id });
}

test('cover fire retains its assigned threat and movement requires a viable handoff', () => {
  const { battle, h } = scene();
  const [cover, mover, replacement, blocker] = h.operators;
  const [threat, distraction] = h.enemies;
  foeAt(threat, 30, 20);
  foeAt(distraction, 20, 17);
  Object.assign(cover, { entered: true, x: 20, y: 20 });
  depend(mover, cover, threat);
  battle.setFocus(distraction.id);
  assert(!h.move(cover, [{ x: 20, y: 23 }]));
  assert(h.shoot(cover, 4));
  assert.equal(battle.drain().find(e => e.kind === 'engage').targetId, threat.id);

  Object.assign(replacement, { entered: true, x: 23, y: 20 });
  Object.assign(blocker, { entered: true, x: 26, y: 20, status: 'downed' });
  assert(!h.move(cover, [{ x: 20, y: 23 }]), 'body blocks the initial firing position');
  replacement.y = 16;
  assert(h.move(cover, [{ x: 20, y: 23 }]));
  assert.equal(mover.boundCoverId, replacement.id);
  assert(battle.drain().some(e => e.kind === 'coverHandoff' && e.fromId === cover.id && e.opId === replacement.id));
  assert(!h.move(replacement, [{ x: 24, y: 17 }]), 'replacement now owns the same obligation');
});

test('feasible aid favors a healthy responder and promptly replaces a failed route without moving sole cover', () => {
  const { battle, h, space } = scene();
  const [cover, patient, healthy, wounded] = h.operators;
  const [foe] = h.enemies;
  foeAt(foe, 36, 20);
  Object.assign(cover, { entered: true, x: 24, y: 20 });
  Object.assign(patient, { entered: true, x: 24, y: 27, status: 'downed', hp: 0, bleedOut: 30 });
  Object.assign(healthy, { entered: true, x: 15, y: 28, hp: healthy.hpMax });
  Object.assign(wounded, { entered: true, x: 18, y: 27, hp: 1 });
  space.sight = (x, y, tx, ty) => y === 20 && ty === 20;
  const mover = { ...patient, id: 'moving-mate', status: 'ok', fireCd: 999, busy: 'contain' };
  h.operators.push(mover);
  depend(mover, cover, foe, 'advance');
  h.decide();
  assert.equal(patient.treatBy, healthy.id);
  assert.equal(healthy.routeReason, 'rescue');
  assert.equal(mover.boundCoverId, cover.id);

  healthy.route = null;
  h.tick(h.rtc.STEP);
  assert.equal(patient.treatBy, wounded.id);
  assert.equal(wounded.routeReason, 'rescue');
  assert.equal(mover.boundCoverId, cover.id);
  assert.equal(cover.route, null);
  const assignments = battle.drain().filter(e => e.kind === 'casualtyAssigned' || e.kind === 'casualtyReassigned');
  assert.deepEqual(Array.from(assignments, e => [e.kind, e.fromId, e.opId, e.victimId, e.mode]), [
    ['casualtyAssigned', undefined, healthy.id, patient.id, 'aid'],
    ['casualtyReassigned', healthy.id, wounded.id, patient.id, 'aid'],
  ]);
});

test('no-fire snapshot reveals a lasting blocked shot and keeps unseen foes and short delays quiet', () => {
  const { battle, h, space } = scene();
  const [shooter, blocker] = h.operators;
  const [foe] = h.enemies;
  const reason = () => battle.snapshot().operators.find(o => o.id === shooter.id).noFireReason;
  foeAt(foe, 32, 20);
  Object.assign(shooter, { entered: true, x: 20, y: 20 });
  Object.assign(blocker, { entered: true, x: 24, y: 20 });
  foe.hidden = true;
  h.shoot(shooter, 4);
  h.setElapsed(27);
  h.shoot(shooter, 4);
  assert.equal(reason(), null);
  foe.hidden = false;
  assert.equal(h.shoot(shooter, 4), false);
  h.setElapsed(28.2);
  assert.equal(reason(), null);
  h.setElapsed(28.5);
  h.shoot(shooter, 4);
  assert.equal(reason(), 'blocked');
  blocker.y = 24;
  assert(h.shoot(shooter, 4));
  assert.equal(reason(), null);
  space.sight = () => false;
  h.shoot(shooter, 4);
  h.setElapsed(30);
  assert.equal(reason(), 'noLineOfSight');
  h.setElapsed(32.2);
  h.shoot(shooter, 4);
  assert.equal(reason(), null);
});

test('frozen round output is byte-identical to the 3.18 engine', () => {
  const old = compileEngine(readEngine('2d13407'));
  const current = compileEngine(source);
  for (const id of ['belfry', 'ward', 'multi-2']) {
    const f = frozenInput(id);
    const run = impl => impl.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster,
      { ...f.opts, realtime: false, hold: false });
    assert.equal(JSON.stringify(run(current)), JSON.stringify(run(old)), id);
  }
});
