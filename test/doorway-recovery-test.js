'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { compileEngine, frozenInput } = require('../tools/audit/frozen-replay.cjs');

const source = fs.readFileSync(require.resolve('../app/src/js/engine'), 'utf8');
const anchor = '    function rtSession() {';
assert.equal(source.split(anchor).length, 2);
const engine = compileEngine(source.replace(anchor, `${anchor}
      return { actors: operators, foes: enemies, events: events, spOf: spOf, commands: rtCmd,
        move: function (op) { return opMove(op, round); }, shoot: opShoot,
        walk: function (op, dt) { return rtAdvanceRoute(op, dt, []); },
        time: function (t) { rtElapsed = t; } };`));

function scene({ alternate = false, nextCover = true, room = false, stockMap = false } = {}) {
  const f = frozenInput('belfry');
  // Use the production walls, cover, collision and A* implementation on a minimal map.
  if (!stockMap) f.mission.layout = { room: { x: 8, y: 8, w: 84, h: 46 }, walls: room ? [] : [
    { x: 43, y: 8, w: 2, h: 12, kind: 'partition' },
    { x: 43, y: 26, w: 2, h: alternate ? 2 : 28, kind: 'partition' },
    ...(alternate ? [{ x: 43, y: 35, w: 2, h: 19, kind: 'partition' },
      { x: 45, y: 26, w: 19, h: 1, kind: 'partition' }] : [])
  ], covers: nextCover ? [{ x: 51, y: 23, w: 3, h: 2, kind: 'crate' }] : [] };
  const h = engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, { ...f.opts, realtime: true, hold: true });
  const [op, mate] = h.actors;
  const [foe] = h.foes;
  for (const e of h.foes) Object.assign(e, { status: 'down', hp: 0 });
  Object.assign(foe, { status: 'active', hidden: false, x: 59, y: 23, floor: 0, hp: 100,
    armorHp: 0, stunned: false, stun: 0, suppressed: 0, facing: Math.PI });
  for (const o of h.actors) Object.assign(o, { entered: false, outside: false, status: 'ok', route: null,
    busy: null, floor: 0, fireCd: 0, reloadT: 0, bodyT: 0, contactId: null, boundRole: null,
    suppressed: 0, advanced: true, roundsInMag: o.magSize, spareMags: 2, jammed: true });
  Object.assign(op, { entered: true, x: 40, y: 23, acc: -1 });
  Object.assign(mate, { entered: true, x: 38, y: 21.5, acc: 1 });
  if (stockMap) {
    Object.assign(foe, { x: 55, y: 29 });
    Object.assign(op, { x: 40, y: 29 });
    Object.assign(mate, { x: 38, y: 27 });
  }
  const sp = h.spOf(op);
  h.commands.posture = 'balanced';
  h.events.length = 0;
  const decide = t => { h.time(t); h.move(op); };
  const actions = () => h.events.filter(e => e.kind === 'doorwayRecovery').map(e => e.action);
  const finish = () => {
    for (let i = 0; op.route && i < 120; i++) h.walk(op, 0.02);
    assert.equal(op.route, null);
  };
  return { h, op, mate, foe, sp, decide, actions, finish };
}

test('single guarded path advances to reachable cover with a teammate staying on the firing lane', () => {
  const { h, op, mate, foe, sp, decide, actions } = scene();
  assert(sp.sight(op.x, op.y, foe.x, foe.y));
  assert(sp.sight(mate.x, mate.y, foe.x, foe.y));
  decide(20);
  assert.equal(op.route, null);
  assert.equal(h.shoot(op, 5), false);
  decide(23);
  assert.deepEqual(actions(), ['advance']);
  assert.equal(op.routeReason, 'advance');
  assert.equal(op.boundCoverId, mate.id);
  assert.equal(mate.boundRole, 'cover');
  const end = op.route.at(-1);
  assert(end.x > 45);
  assert(!sp.sight(foe.x, foe.y, end.x, end.y) || sp.coverAt(end.x, end.y, foe.x, foe.y) >= 0.35);
  h.move(mate);
  assert.equal(mate.route, null);
  assert(h.shoot(mate, 5));
});

test('unsafe single path regroups to wall cover and retries when support becomes available', () => {
  const { op, mate, foe, sp, decide, actions, finish } = scene();
  mate.reloadT = 10;
  decide(20);
  decide(23);
  assert.deepEqual(actions(), ['regroup']);
  assert.equal(op.routeReason, 'regroup');
  finish();
  assert(!sp.sight(foe.x, foe.y, op.x, op.y));
  decide(26);
  assert.deepEqual(actions(), ['regroup', 'wait']);
  assert.equal(op.route, null);
  mate.reloadT = 0;
  decide(29);
  assert.deepEqual(actions(), ['regroup', 'wait', 'advance']);
  assert.equal(op.boundCoverId, mate.id);
});

test('no reachable next cover never sends the mover into the open by the guarded doorway', () => {
  const { op, decide, actions, finish } = scene({ nextCover: false });
  decide(20);
  decide(23);
  assert.deepEqual(actions(), ['regroup']);
  finish();
  decide(26);
  assert.deepEqual(actions(), ['regroup', 'wait']);
  assert.equal(op.route, null);
});

test('a second opening takes priority over moving through the guarded opening', () => {
  const { op, mate, decide, actions } = scene({ alternate: true });
  decide(20);
  decide(23);
  assert.deepEqual(actions(), ['alternate']);
  assert.equal(op.routeReason, 'safeRoute');
  assert.equal(op.boundCoverId, mate.id);
  assert(op.route.some(p => p.y >= 28 && p.y <= 34));
});

test('a high probability shot holds position even with a teammate ready to cover', () => {
  const { h, op, foe, decide, actions } = scene({ room: true });
  op.acc = 1;
  decide(20);
  assert.equal(op.route, null);
  assert.deepEqual(actions(), []);
  assert(h.shoot(op, 5));
  assert.equal(h.events.find(e => e.kind === 'engage').targetId, foe.id);
});


test('a poor shot repositions when a teammate and reachable better cover are available', () => {
  const { op, mate, decide } = scene({ room: true });
  decide(20);
  assert.equal(op.routeReason, 'advance');
  assert.equal(op.boundCoverId, mate.id);
});

test('the frozen Belfry layout detects its existing partition opening', () => {
  const { h, op, foe, sp, decide, actions } = scene({ stockMap: true });
  assert(sp.sight(op.x, op.y, foe.x, foe.y));
  decide(20);
  assert.equal(op.route, null);
  assert.equal(h.shoot(op, 5), false);
  decide(21.8);
  assert.deepEqual(actions(), []);
  decide(23);
  assert.equal(actions().length, 1);
});

test('recent damage clears the stall interval while ineffective fire does not', () => {
  const { op, foe, decide, actions } = scene();
  op.acc = 1;
  decide(20);
  foe.hp -= 1;
  decide(22);
  decide(23);
  assert.deepEqual(actions(), []);
  decide(25);
  assert.deepEqual(actions(), ['advance']);
});
