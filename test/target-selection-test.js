'use strict';
const assert = require('node:assert/strict');
const { load } = require('../tools/audit/combat-diagnostic.cjs');
const { input } = require('../tools/audit/combat-baseline.cjs');

function fixture(id, priority = 'threat') {
  const d = load();
  const f = input(id);
  f.plan.priority = priority;
  const s = d.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, f.opts);
  assert(s.valid);
  const h = d.fixture();
  const [o] = h.ops;
  const [task, normal, ...others] = h.enemies;
  Object.assign(o, { x: 20, y: 30, entered: true, outside: false, status: 'ok', route: null,
    reloadT: 0, busy: null, advanced: true, faceLockUntil: null, roundsInMag: o.magSize });
  for (const e of others) Object.assign(e, { status: 'down', hp: 0 });
  for (const [e, x] of [[task, 29], [normal, 24]]) {
    Object.assign(e, { x, y: 30, floor: o.floor, status: 'active', hidden: false,
      homeX: x, homeY: 30, hp: 30, hpMax: 30, stun: 0 });
  }
  const space = h.spOf(o);
  space.sight = () => true;
  function choice(action, kind) {
    d.clear();
    action(o);
    return d.records.find(r => r.kind === kind)?.target;
  }
  return { s, h, o, task, normal, space, shoot: () => choice(h.shoot, 'target'), aim: () => choice(h.aim, 'op-aim') };
}

{
  const t = fixture('belfry', 'task');
  assert.equal(t.task.behavior, 'guard');
  t.o.advanced = false;
  t.space.zoneOf = x => x === t.task.x ? 'outside-entry-zone' : 'near';
  t.o.contactId = t.normal.id;
  t.normal.x = 22;
  assert.equal(t.shoot(), t.task.id, 'visible plan target overrides contact and entry zone');
  assert.equal(t.aim(), t.task.id);
  t.h.commands.focusId = t.normal.id;
  assert.equal(t.shoot(), t.normal.id, 'manual focus overrides task plan');
  t.h.commands.focusId = t.task.id;
  t.space.sight = (_ax, _ay, bx) => bx !== t.task.x;
  assert.equal(t.shoot(), t.normal.id, 'manual focus cannot override wall');
  assert.equal(t.aim(), t.normal.id);
  t.space.sight = () => true;
  t.h.commands.containId = t.task.id;
  assert.equal(t.shoot(), t.normal.id, 'reservation overrides manual focus');
  assert.equal(t.aim(), t.normal.id);
  t.h.commands.containId = null;
  t.task.x = 999;
  t.space.sight = (_ax, _ay, bx) => bx === t.normal.x;
  assert.equal(t.aim(), t.normal.id);
  t.normal.status = 'down';
  assert.equal(t.aim(), null);
  assert.equal(t.h.search(t.o).x, t.task.homeX, 'search uses briefing anchor');
  t.task.x = 777;
  assert.equal(t.h.search(t.o).x, t.task.homeX, 'unseen enemy movement does not move the search anchor');
}

{
  const t = fixture('belfry');
  t.h.setTimers(15, null);
  t.normal.x = 22;
  t.o.contactId = t.normal.id;
  assert.equal(t.shoot(), t.task.id, 'armed hostage deadline outranks contact');
  t.task.hp = 2;
  t.h.autoContain();
  assert.equal(t.h.commands.containId, null, 'automatic containment cannot reserve live guard on low HP alone');
  t.task.stun = 1;
  t.h.autoContain();
  assert.equal(t.h.commands.containId, t.task.id, 'a stunned guard can be reserved');
  t.task.stun = 0;
  t.h.autoContain();
  assert.equal(t.h.commands.containId, null, 'pending automatic reservation releases an awakened guard');
  assert(t.s.setContain(t.task.id));
  t.h.autoContain();
  assert.equal(t.h.commands.containId, t.task.id, 'manual reservation remains explicit');
}

{
  const t = fixture('multi-2');
  t.task.floor = t.o.floor + 1;
  t.h.commands.focusId = t.task.id;
  assert.equal(t.shoot(), t.normal.id, 'cross-floor focus rejected');
  assert.equal(t.aim(), t.normal.id);
  t.task.floor = t.o.floor;
  t.task.x = t.o.x + 23;
  assert.equal(t.shoot(), t.normal.id, 'multi-floor range remains a hard limit');
  assert.equal(t.aim(), t.normal.id);
}
console.log('PASS visible task/manual priority, blocked targets, search anchor, guard reservation and cross-floor rejection');
