'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { load, ROOT, hash } = require('./combat-diagnostic.cjs');
const { execute, summarize } = require('./combat-baseline.cjs');
const engine = require('../../app/src/js/engine');

const baselineCommit = 'b2d98c3';
const source = execFileSync('git', ['show', `${baselineCommit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });
const ids = ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward', 'multi-1', 'multi-2', 'multi-1-balanced'];
const seconds = t => +t.toFixed(2);

function metrics(run, diag) {
  const { success, reason, contained, hpLost, tac } = run.result.stats;
  const events = name => diag.records.filter(r => r.kind === 'engine-event' && r.event === name);
  const decisions = new Set(diag.records.filter(r => r.kind === 'opMove-branch' && r.reason === 'bounding_cover').map(r => `${r.t}|${r.id}`));
  const cover = events('bound').filter(r => r.data.cover.length).map(r => ({
    time: seconds(r.t), by: r.data.cover, stale: r.data.cover.filter(id => !decisions.has(`${r.t}|${id}`))
  }));
  return {
    success, reason, contained, hpLost, time: seconds(run.elapsed), overlap: tac.bodyOverlap || 0,
    armorCooldownErrors: summarize(diag, run).armorUndefinedCooldown,
    rescueRoutes: diag.records.filter(r => r.kind === 'route-accepted' && r.reason === 'rescue').map(r => ({ time: seconds(r.t), by: r.id })),
    drags: events('drag').map(r => ({ time: seconds(r.t), by: r.data.id, victim: r.data.victimId, hasPath: !!r.data.victimPath?.length })),
    revivals: events('revive').map(r => ({ time: seconds(r.t), by: r.data.opId, victim: r.data.victimId })),
    cover, rescueCover: tac.rescueCover, digest: run.digest
  };
}

function roundResult(e, f) {
  const { mission, plan, loadout, seed, roster, opts } = structuredClone(f);
  return JSON.stringify(e.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: false, hold: false }));
}

const cases = ids.map(id => {
  const balanced = id === 'multi-1-balanced';
  const f = structuredClone(require(path.join(ROOT, 'diagnostics/step1', `${balanced ? 'multi-1' : id}.input.json`)));
  if (balanced) f.plan.posture = 'balanced';
  const before = load({ engineSource: source });
  const after = load();
  const a = execute(before.engine, f, before);
  const b = execute(after.engine, f, after);
  const plain = execute(engine, f);
  assert(a.completed && b.completed && plain.completed, `${id}: replay truncated`);
  const old = metrics(a, before), current = metrics(b, after);
  assert.equal(before.dropped() + after.dropped(), 0, `${id}: diagnostic records dropped`);
  assert.equal(b.digest, plain.digest, `${id}: traced replay diverged`);
  assert.equal(roundResult(before.engine, f), roundResult(engine, f), `${id}: round result diverged`);
  assert.equal(current.overlap + current.armorCooldownErrors, 0, id);
  if (!balanced) assert.equal(current.success, old.success, `${id}: mission outcome changed`);
  assert(current.cover.every(r => r.stale.length === 0), `${id}: stale cover decisions`);
  if (balanced) assert(current.cover.length > 0 && current.success, `${id}: no effective bounding sequence`);
  console.log(`${id}: ${old.time} → ${current.time}s, cover beats ${old.cover.length} → ${current.cover.length}, revive ${old.revivals.length} → ${current.revivals.length}, ${current.reason}`);
  return { id, inputHash: hash(JSON.stringify(f)), before: old, after: current, roundUnchanged: true };
});

if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ baselineCommit, engineHash: load().engineHash, cases }, null, 2) + '\n');
console.log('PASS frozen squad coordination replays');
