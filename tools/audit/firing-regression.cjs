'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { load, ROOT, hash } = require('./combat-diagnostic.cjs');
const { execute, summarize } = require('./combat-baseline.cjs');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const fixedCommit = 'f0b556e';
const fixedSource = execFileSync('git', ['show', `${fixedCommit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });
const engineFile = path.join(ROOT, 'app/src/js/engine.js');
const fixedModule = { exports: {} };
vm.compileFunction(fixedSource, ['require', 'module', 'exports'], { filename: engineFile })(createRequire(engineFile), fixedModule, fixedModule.exports);
const engine = fixedModule.exports;
const movement = require('../../diagnostics/step2/comparison.json');
const baselineCommit = '8e2dbeb';
const engineSource = execFileSync('git', ['show', `${baselineCommit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });

function shotAccounting(diag) {
  const pending = new Map();
  let absorbed = 0;
  let invalidCooldown = 0;
  let missingNotification = 0;
  let reloadStarts = 0;
  for (const row of diag.records) {
    if (row.kind === 'engine-event' && row.event === 'reload') reloadStarts++;
    if (row.kind === 'engine-event' && row.event === 'engage' && row.data.result === 'armor') {
      assert(row.data.shots > 0);
      assert(!pending.has(row.data.opId));
      pending.set(row.data.opId, { time: row.t, target: row.data.targetId, notices: 0 });
    }
    if (row.kind === 'shot-notified') {
      const entry = pending.get(row.op);
      if (entry?.time === row.t && entry.target === row.target && row.crossfire) entry.notices++;
    }
    if (row.kind === 'fire-cooldown' && pending.has(row.id)) {
      const entry = pending.get(row.id);
      assert.equal(row.t, entry.time);
      absorbed++;
      if (row.returned !== 'armor' || row.next <= 0.5) invalidCooldown++;
      if (entry.notices !== 1) missingNotification++;
      pending.delete(row.id);
    }
  }
  assert.equal(pending.size, 0);
  return { absorbed, invalidCooldown, missingNotification, reloadStarts };
}

function outcome(run) {
  const { success, reason, contained, downed, hpLost, roundsFired, tac } = run.result.stats;
  return { time: +run.elapsed.toFixed(2), success, reason, contained, downed, hpLost, roundsFired, overlap: tac.bodyOverlap || 0 };
}

function roundResult(engine, f) {
  const { mission, plan, loadout, seed, roster, opts } = JSON.parse(JSON.stringify(f));
  return JSON.stringify(engine.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: false, hold: false }));
}

const cases = movement.cases.map(({ id, after: checkpoint }) => {
  const fixture = require(path.join(ROOT, 'diagnostics/step1', `${id}.input.json`));
  const original = load({ engineSource });
  const prior = execute(original.engine, fixture, original);
  const diag = load({ engineSource: fixedSource });
  const current = execute(diag.engine, fixture, diag);
  const untraced = execute(engine, fixture);
  assert(prior.completed && current.completed && untraced.completed, `${id}: replay truncated`);
  assert.equal(original.dropped() + diag.dropped(), 0);
  assert.equal(current.digest, untraced.digest, `${id}: instrumentation changed replay`);
  const before = outcome(prior);
  const after = outcome(current);
  for (const key of ['success', 'reason', 'time', 'contained', 'downed', 'hpLost']) assert.equal(before[key], checkpoint[key], `${id}: checkpoint changed (${key})`);
  assert.equal(after.success, before.success, `${id}: mission outcome changed`);
  assert.equal(after.contained, before.contained, `${id}: containment changed`);
  assert.equal(after.overlap, 0, `${id}: new overlap`);
  const beforeFire = shotAccounting(original);
  const afterFire = shotAccounting(diag);
  assert.equal(beforeFire.invalidCooldown, summarize(original, prior).armorUndefinedCooldown);
  assert.equal(afterFire.invalidCooldown + afterFire.missingNotification, 0, `${id}: absorbed shot did not finish normally`);
  assert.equal(roundResult(original.engine, fixture), roundResult(engine, fixture), `${id}: round mode changed`);
  console.log(`${id}: ${before.time} → ${after.time}s, armor cooldown errors ${beforeFire.invalidCooldown} → ${afterFire.invalidCooldown}, ${after.reason}`);
  return { id, inputHash: hash(JSON.stringify(fixture)), before, after, beforeFire, afterFire,
    beforeDigest: prior.digest, afterDigest: current.digest, roundUnchanged: true };
});
assert(cases.some(c => c.beforeFire.invalidCooldown > 0));
assert(cases.some(c => c.afterFire.absorbed > 0));
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ baselineCommit, engineHash: load({ engineSource: fixedSource }).engineHash, cases }, null, 2) + '\n');
console.log('PASS seven fixed realtime replays, round-based parity, and absorbed-shot accounting');
