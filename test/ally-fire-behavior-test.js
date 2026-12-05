'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { compileEngine, frozenInput } = require('../tools/audit/frozen-replay.cjs');

const source = fs.readFileSync(require.resolve('../app/src/js/engine'), 'utf8');
const anchor = '    function rtSession() {';
assert.equal(source.split(anchor).length, 2);
const engine = compileEngine(source.replace(anchor, `${anchor}
      return { valid: true, operators: operators, enemies: enemies, events: events,
        spOf: spOf, commands: rtCmd, shoot: opShoot, tick: rtTick,
        aim: function (op) { rtAimTick(op, RTC.AIM_TICK_SEC, true); },
        setElapsed: function (seconds) { rtElapsed = seconds; },
        setRng: function (fn) { rng = fn; } };`));

function scene() {
  const { mission, plan, loadout, seed, roster, opts } = frozenInput('multi-2');
  const sim = engine.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: true, hold: true });
  assert(sim.valid);
  const [op, mate] = sim.operators;
  const [preferred, alternate] = sim.enemies;
  for (const o of sim.operators) Object.assign(o, {
    entered: false, outside: false, status: 'ok', route: null, fireCd: 100, busy: null, floor: 0,
    reloadT: 0, contactId: null, boundRole: null, stairTarget: null,
  });
  Object.assign(op, { entered: true, x: 20, y: 20, jammed: true, advanced: true,
    roundsInMag: op.magSize, spareMags: 1, ammoAcc: 2, acc: 1, faceLockUntil: null });
  for (const e of sim.enemies) Object.assign(e, { status: 'down', hp: 0, route: null });
  function place(e, x, y) {
    Object.assign(e, { status: 'active', x, y, hp: 100, hpMax: 100, floor: 0, hidden: false,
      armorHp: 0, fireCd: 100, stun: 0, suppressed: 0, peekOn: false, sense: null,
      facing: 0, faceShow: 0, faceLockUntil: null });
  }
  place(preferred, 30, 20);
  place(alternate, 20, 28);
  const sp = sim.spOf(op);
  sp.sight = sp.walkable = () => true;
  sp.coverAt = () => 0;
  sp.darkRects = [];
  sim.commands.focusId = preferred.id;
  sim.setElapsed(20);
  sim.setRng(() => 0.99);
  sim.events.length = 0;
  const engagements = () => sim.events.filter(e => e.kind === 'engage' && e.opId === op.id);
  const shoot = () => sim.shoot(op, 5);
  return { sim, op, mate, preferred, alternate, sp, engagements, shoot };
}

test('aim and fire choose a clear alternate over blocked manual focus', () => {
  const { sim, op, mate, preferred, alternate, sp, engagements, shoot } = scene();
  Object.assign(mate, { entered: true, x: 25, y: 20 });
  const allyHp = mate.hp;
  sim.aim(op);
  assert.equal(op.facing, Math.PI / 2);
  assert(shoot());
  assert.equal(engagements()[0].targetId, alternate.id);
  assert.equal(mate.hp, allyHp);
  sp.sight = (_x, _y, tx, ty) => tx !== alternate.x || ty !== alternate.y;
  const rounds = op.roundsInMag;
  const ammoAcc = op.ammoAcc;
  sim.setRng(() => { throw Error('blocked lane rolled RNG'); });
  assert.equal(shoot(), false);
  assert.equal(engagements().length, 1);
  assert.equal(op.roundsInMag, rounds);
  assert.equal(op.ammoAcc, ammoAcc);
  assert.equal(preferred.suppressed, 0);
});

test('same-floor downed teammate blocks, other floors and allies behind do not', () => {
  const { sim, op, mate, preferred, alternate, engagements, shoot } = scene();
  alternate.hidden = true;
  Object.assign(mate, { entered: true, x: 25, y: 20, status: 'downed' });
  assert.equal(shoot(), false);
  mate.floor = op.floor + 1;
  assert(shoot());
  assert.equal(engagements().at(-1).targetId, preferred.id);
  Object.assign(mate, { floor: op.floor, x: 25, y: 20.9, status: 'ok' });
  assert(shoot(), 'body-avoidance margin does not block the firing lane');
  Object.assign(mate, { x: 19, y: 20 });
  assert(shoot());
  assert.equal(engagements().at(-1).targetId, preferred.id);
});

test('covered operator fires from the current position and resumes the same route', () => {
  const { sim, op, preferred, alternate, sp, engagements } = scene();
  alternate.hidden = true;
  const route = [{ x: 20, y: 25 }];
  Object.assign(op, { route, routeIdx: 0, routeSpeed: 15, routeReason: 'advance', fireCd: 0 });
  sp.coverAt = (x, y) => x === 20 && y === 20 ? 0.6 : 0;
  sim.tick(0.02);
  assert.equal(engagements()[0].targetId, preferred.id);
  assert.equal(op.y, 20);
  assert.equal(op.route, route);
  assert.equal(op.moved, false);
  sim.tick(0.02);
  assert.equal(op.y, 20);
  sim.tick(0.20);
  assert(op.y > 20);
  assert.equal(op.route, route);
});

test('route keeps moving when current cover or firing lane is unavailable', () => {
  for (const hasCover of [false, true]) {
    const { sim, op, mate, alternate, sp, engagements } = scene();
    alternate.hidden = true;
    if (hasCover) {
      Object.assign(mate, { x: 25, y: 20, entered: true });
      sp.coverAt = (x, y) => x === 20 && y === 20 ? 0.6 : 0;
    }
    Object.assign(op, { route: [{ x: 20, y: 25 }], routeIdx: 0, routeSpeed: 15,
      routeReason: 'advance', fireCd: 0 });
    sim.tick(0.02);
    assert(op.y > 20);
    assert.equal(op.moved, true);
    assert(!op.firePauseRoute);
    if (!hasCover) assert.equal(engagements().length, 1);
  }
});

test('low-chance covering fire requires moving ally support and preserves reserve', () => {
  const { sim, op, mate, preferred, alternate, engagements, shoot } = scene();
  alternate.hidden = true;
  op.acc = -1;
  assert.equal(shoot(), false);
  Object.assign(mate, { entered: true, x: 21, y: 24, route: [{ x: 25, y: 24 }],
    routeReason: 'advance', boundCoverId: op.id, boundFoeId: preferred.id });
  assert(shoot());
  assert(preferred.suppressed > 0);
  assert.equal(op.roundsInMag, op.magSize - 1);
  assert.equal(shoot(), false, 'cooldown even when the engine tries another shot');
  sim.setElapsed(22);
  preferred.suppressed = 0.65;
  assert.equal(shoot(), false, 'already suppressed target');
  preferred.suppressed = 0;
  op.spareMags = 0;
  assert.equal(shoot(), false, 'preserve the last magazine worth of ammo');
  assert.equal(engagements().length, 1);
});

test('reserve can cover an exposed retreat from cover, with lane and cooldown restrictions', () => {
  const { sim, op, mate, preferred, alternate, sp, engagements, shoot } = scene();
  alternate.hidden = true;
  op.acc = -1;
  op.roundsInMag = 2;
  op.spareMags = 0;
  sim.commands.retreat = true;
  Object.assign(mate, { entered: true, x: 25, y: 20, route: [{ x: 23, y: 24 }], routeReason: 'retreat' });
  sp.coverAt = (x, y) => x === op.x && y === op.y ? 0.6 : 0;
  assert.equal(shoot(), false, 'teammate remains in the lane');
  mate.y = 24;
  assert(shoot());
  assert.equal(op.roundsInMag, 1);
  assert.equal(engagements().length, 1);
  assert.equal(shoot(), false);
  sim.setElapsed(22);
  sp.coverAt = () => 0.6;
  assert.equal(shoot(), false, 'teammate reached cover');
});

test('a hit supplies exact shooter position only when the target can see the shooter', () => {
  for (const visible of [false, true]) {
    const { sim, op, preferred, alternate, engagements, shoot } = scene();
    alternate.hidden = true;
    preferred.facing = preferred.faceShow = visible ? Math.PI : 0;
    sim.setRng(() => 0);
    assert(shoot());
    assert.equal(engagements()[0].result, 'hit');
    if (visible) {
      assert.deepEqual(preferred.sense.known, { x: op.x, y: op.y, floor: op.floor });
      assert.equal(preferred.sense.stair, null);
      assert.equal(preferred.searchUntil, 0);
      assert.equal(preferred.returnToPost, true);
      assert(preferred.faceLockUntil > 20);
    } else {
      assert.equal(preferred.sense.known, null);
      assert.equal(preferred.faceLockUntil, null);
    }
  }
});
