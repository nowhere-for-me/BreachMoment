'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { load, ROOT } = require('../tools/audit/combat-diagnostic.cjs');
const { input } = require('../tools/audit/combat-baseline.cjs');

function setup(id = 'belfry', diag = load()) {
  const f = input(id);
  const s = diag.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, f.opts);
  assert(s.valid);
  const hooks = diag.fixture();
  const [op, ...mates] = hooks.ops;
  const [foe, ...others] = hooks.enemies;
  const space = hooks.spOf(op);
  s.setContain(null);
  for (const e of others) Object.assign(e, { status: 'down', hp: 0 });
  for (const mate of mates) Object.assign(mate, { fireCd: 100, route: null, entered: false });
  Object.assign(op, {
    entered: true, outside: false, status: 'ok', route: null, reloadT: 0,
    roundsInMag: op.magSize, spareMags: 2, fireCd: 0, busy: null, jammed: true,
    ammoAcc: 2, acc: 1
  });
  Object.assign(foe, {
    x: op.x + 8, y: op.y, hp: 100, hpMax: 100, status: 'active', hidden: false,
    floor: op.floor, armorHp: 0, fireCd: 100, route: null, stun: 0
  });
  space.sight = () => true;
  diag.clear();
  const select = pred => diag.records.filter(pred);
  const attempts = () => select(r => r.kind === 'shoot-enter' && r.unit.id === op.id);
  const events = name => select(r => r.kind === 'engine-event' && r.event === name && r.data.opId === op.id);
  const branch = name => select(r => r.kind === 'opShoot-branch' && r.id === op.id && r.reason === name);
  return { s, hooks, op, foe, space, select, attempts, events, branch };
}

const modes = ['empty', 'tactical'];
const timing = [];
if (process.argv.includes('--compare-step2')) {
  const engineSource = execFileSync('git', ['show', '8e2dbeb:app/src/js/engine.js'], { cwd: ROOT, encoding: 'utf8' });
  for (const mode of modes) {
    const t = setup('belfry', load({ engineSource }));
    t.op.roundsInMag = mode === 'empty' ? 0 : 1;
    if (mode === 'tactical') t.foe.x = t.op.x + 18;
    for (let i = 0; i < 80; i++) t.s.step(0.02);
    const [start] = t.events('reload');
    const [finish] = t.select(r => r.kind === 'reload-complete' && r.id === t.op.id);
    const [shot] = t.events('engage');
    const delta = (a, b) => +(a.t - b.t).toFixed(2);
    assert.equal(delta(finish, start), 1.1);
    assert.equal(delta(shot, finish), 0.4);
    console.log(`step 2 ${mode}: reload ${delta(finish, start)}s, extra wait ${delta(shot, finish)}s`);
  }
}
for (const mode of modes) {
  const t = setup();
  const { s, op, foe } = t;
  const rounds = mode === 'empty' ? 0 : 1;
  op.roundsInMag = rounds;
  // A distant threat allows tactical reload. Keep the empty-mag case in contact range
  // of the tactical reload check so it reaches the distinct empty-mag branch.
  if (mode === 'tactical') foe.x = op.x + 18;
  s.step(0.02);
  assert.equal(t.events('reload').length, 1, mode);
  assert.equal(t.branch(mode + '_reload').length, 1, mode);
  assert.equal(op.fireCd, 0);
  assert.equal(op.spareMags, 2);
  const started = t.events('reload')[0].t;
  for (let i = 0; i < 54; i++) s.step(0.02);
  assert(op.reloadT > 0);
  assert.equal(op.roundsInMag, rounds);
  assert.equal(t.attempts().length, 1);
  assert.equal(t.events('engage').length, 0);
  s.step(0.02);
  const [finish] = t.select(r => r.kind === 'reload-complete' && r.id === op.id);
  assert(finish && finish.rounds === op.magSize && finish.spares === 1);
  assert.equal(t.select(r => r.kind === 'reload-complete' && r.id === op.id).length, 1);
  assert.equal(t.attempts().length, 2);
  assert.equal(t.attempts()[1].t, finish.t);
  assert(t.attempts()[1].seq > finish.seq);
  assert.equal(t.attempts()[1].unit.rounds, op.magSize);
  assert.equal(t.events('engage')[0].data.shots, 1);
  assert.equal(op.roundsInMag, op.magSize - 1);
  assert.equal(op.spareMags, 1);
  timing.push({ mode, elapsed: +(finish.t - started).toFixed(2) });
}

{
  const t = setup();
  t.op.roundsInMag = 0;
  t.s.step(0.02);
  t.space.sight = (x, y) => x !== t.op.x || y !== t.op.y;
  for (let i = 0; i < 55; i++) t.s.step(0.02);
  assert.equal(t.attempts().length, 2);
  assert.equal(t.branch('no_visible_pool').length, 1);
  assert.equal(t.events('engage').length, 0);
  assert.equal(t.op.roundsInMag, t.op.magSize);
}

for (const [label, configure, reason, expectedResult] of [
  ['wall', t => { t.space.sight = () => false; }, 'no_visible_pool'],
  ['other floor', t => { t.foe.floor = t.op.floor + 1; }, 'other_floor_excluded'],
  ['out of range', t => { t.foe.x = t.op.x + 23; }, 'no_visible_pool'],
  ['concealed target', t => { t.foe.hidden = true; }, 'no_targetable'],
  ['downed', t => { t.op.status = 'downed'; }, 'inactive'],
  ['rescue', t => { t.op.busy = 'rescue'; }, 'busy_rescue_or_contain'],
  ['contain', t => { t.op.busy = 'contain'; }, 'busy_rescue_or_contain'],
  ['contain target', t => { t.hooks.commands.containId = t.foe.id; }, 'contain_target_excluded'],
  ['retreat', t => { t.hooks.commands.retreat = true; }, 'retreat'],
  ['unentered', t => { t.op.entered = false; }, 'not_entered'],
  ['dry', t => { t.op.roundsInMag = t.op.spareMags = 0; }, 'dry', 'dry']
]) {
  const t = setup(label === 'other floor' || label === 'out of range' ? 'multi-2' : 'belfry');
  configure(t);
  const rounds = t.op.roundsInMag;
  t.hooks.shoot(t.op);
  assert(t.branch(reason).length, label);
  assert.equal(t.events('engage').length, expectedResult ? 1 : 0, label);
  if (expectedResult) {
    assert.equal(t.events('engage')[0].data.result, expectedResult);
    assert.equal(t.events('engage')[0].data.shots, 0);
  }
  assert.equal(t.op.roundsInMag, rounds, label);
  assert.equal(t.foe.hp, 100, label);
  assert.equal(t.select(r => r.kind === 'shot-notified').length, 0, label);
}

{
  const t = setup();
  t.foe.armorHp = 100;
  for (let frame = 0; frame < 30 && !t.branch('armor_absorbed').length; frame++) {
    t.op.fireCd = 0;
    t.s.step(0.02);
  }
  const [hit] = t.branch('armor_absorbed');
  assert(hit);
  const atHit = t.select(r => r.t === hit.t);
  const engage = atHit.find(r => r.kind === 'engine-event' && r.event === 'engage' && r.data.result === 'armor');
  const cue = atHit.find(r => r.kind === 'shot-notified' && r.op === t.op.id);
  const cooldown = atHit.find(r => r.kind === 'fire-cooldown' && r.id === t.op.id);
  assert(engage && engage.data.shots === 1 && engage.data.targetHp === 100);
  assert(cue && cue.reports === 1 && cue.crossfire);
  assert(cooldown && cooldown.returned === 'armor' && cooldown.next > 0.5);
  assert.equal(t.foe.hp, 100);
  assert(t.foe.armorHp < 100);
}
console.log(`PASS firing timing (${timing.map(x => `${x.mode} ${x.elapsed}s`).join(', ')}), armor and firing restrictions`);
