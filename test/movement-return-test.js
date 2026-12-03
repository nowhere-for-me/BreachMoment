'use strict';
const assert = require('node:assert/strict');
const { load } = require('../tools/audit/combat-diagnostic.cjs');
const { input } = require('../tools/audit/combat-baseline.cjs');

function setup() {
  const d = load();
  const f = input('belfry');
  const session = d.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, f.opts);
  assert(session.valid);
  const hooks = d.fixture();
  const [op, ...mates] = hooks.ops;
  const [foe, ...others] = hooks.enemies;
  for (const m of mates) m.status = 'downed';
  for (const e of others) e.status = 'down';
  const start = { x: 10, y: 10 }, end = { x: 14, y: 10 };
  Object.assign(op, start, { entered: true, outside: false, route: null, roundsInMag: 4 });
  Object.assign(foe, { x: 12, y: 21, facing: -Math.PI / 2, hidden: false, status: 'active' });
  const space = hooks.spOf(op);
  // Isolate the route handoff and scoring with equal-cover endpoints.
  space.coverAt = () => 0.6;
  space.sight = () => true;
  assert(hooks.emitCover(op, foe, [end]));
  return { d, session, hooks, op, foe, start, end, space };
}

function arrive(f) {
  for (let i = 0; i < 100 && f.op.route; i++) f.hooks.advanceRoute(f.op, 0.02);
  assert.equal(f.op.route, null);
  assert.deepEqual({ x: f.op.x, y: f.op.y }, f.end);
  assert(f.op.coverAdvance.arrived);
  f.d.clear();
}

{
  const f = setup();
  arrive(f);
  const rng = f.d.rng();
  assert.equal(f.hooks.emitCover(f.op, f.foe, [f.start]), false);
  assert.equal(f.op.route, null);
  assert.equal(f.op.moved, false);
  assert.equal(f.op.coverAdvance.arrived, true);
  assert.deepEqual(f.d.rng(), rng);
  assert(!f.d.records.some(r => r.kind === 'engine-event' && r.event === 'move'));
  assert(f.d.records.some(r => r.kind === 'route-reject' && r.reason === 'cover_return_held'));
  // The same destination becomes valuable after the cover situation changes.
  f.space.coverAt = x => x === f.start.x ? 1 : 0;
  assert(f.hooks.emitCover(f.op, f.foe, [f.start]));
}
{
  const f = setup();
  // Cancellation near the endpoint must not be treated as completed movement.
  Object.assign(f.op, f.end, { route: null });
  assert(f.hooks.emitCover(f.op, f.foe, [f.start]));
}
{
  const f = setup();
  arrive(f);
  const foe = { ...f.foe, id: 'other-foe' };
  assert(f.hooks.emitCover(f.op, foe, [f.start]));
}
{
  const f = setup();
  arrive(f);
  assert(f.hooks.emitCover(f.op, f.foe, [{ x: 18, y: 10 }]));
}
{
  const f = setup();
  arrive(f);
  f.op.roundsInMag = f.op.spareMags = 0;
  assert(f.hooks.emitCover(f.op, f.foe, [f.start]));
}
{
  const f = setup();
  arrive(f);
  f.hooks.commands.containId = f.foe.id;
  assert(f.hooks.emitCover(f.op, f.foe, [f.start]));
}
{
  const f = setup();
  arrive(f);
  f.space.coverAt = x => x === f.start.x ? 1 : 0;
  f.space.sight = x => x !== f.start.x;
  assert.equal(f.hooks.emitCover(f.op, f.foe, [f.start]), false);
  assert(f.d.records.some(r => r.reason === 'return_loses_sight_or_range'));
}
console.log('PASS movement return: veto without RNG or move event, meaningful gain, cancellation, target change, forward route and blocked sight');
