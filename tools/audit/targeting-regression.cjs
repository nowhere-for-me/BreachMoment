'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { load, ROOT, hash } = require('./combat-diagnostic.cjs');
const { execute, summarize } = require('./combat-baseline.cjs');
const baselineCommit = 'f0b556e', fixedCommit = 'b2d98c3';
function readEngine(commit) {
  return execFileSync('git', ['show', `${commit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });
}
const source = readEngine(baselineCommit), fixedSource = readEngine(fixedCommit);
const engine = load({ engineSource: fixedSource, enabled: false }).engine;
const ids = ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward', 'multi-1', 'multi-2'];
const seconds = t => +t.toFixed(2);

function metrics(run, diag) {
  const { success, reason, contained, hpLost, tac } = run.result.stats;
  const prev = new Map();
  const reversals = [], objectives = [], containOrders = [];
  let switches = 0, aimChecks = 0, ineffectiveAim = 0;
  for (const r of diag.records) {
    if (r.kind === 'target') {
      const [a, b] = prev.get(r.op) || [];
      if (b && r.target !== b.target) {
        switches++;
        if (a?.target === r.target && r.t - a.t <= 3 && r.ordered.includes(b.target) && b.ordered.includes(a.target)) {
          reversals.push({ op: r.op, from: a.target, via: b.target, times: [a, b, r].map(x => seconds(x.t)) });
        }
      }
      prev.set(r.op, [b, r]);
    }
    if (r.kind === 'op-aim') {
      aimChecks++;
      if (r.ineffective) ineffectiveAim++;
    }
    if (r.kind === 'engine-event') {
      if (['guardThreat', 'hostageDown', 'escapeFlee', 'hvtFlee', 'caseSecure', 'capture'].includes(r.event)) {
        objectives.push({ event: r.event, time: seconds(r.t), stage: r.data.stage });
      }
      if (r.event === 'cmd' && r.data.what === 'contain') containOrders.push({ id: r.data.value, time: seconds(r.t) });
    }
  }
  return { success, reason, time: seconds(run.elapsed), contained, hpLost, overlap: tac.bodyOverlap || 0,
    switches, reversals, aimChecks, ineffectiveAim, objectives, containOrders,
    armorCooldownErrors: summarize(diag, run).armorUndefinedCooldown, digest: run.digest };
}

function roundResult(e, f) {
  const { mission, plan, loadout, seed, roster, opts } = structuredClone(f);
  return JSON.stringify(e.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: false, hold: false }));
}

const cases = ids.map(id => {
  const f = require(path.join(ROOT, 'diagnostics/step1', `${id}.input.json`));
  const old = load({ engineSource: source });
  const live = load({ engineSource: fixedSource });
  const a = execute(old.engine, f, old);
  const b = execute(live.engine, f, live);
  const plain = execute(engine, f);
  assert(a.completed && b.completed && plain.completed, `${id}: truncated`);
  assert.equal(live.dropped() + old.dropped(), 0);
  assert.equal(b.digest, plain.digest, `${id}: traced replay diverged`);
  const before = metrics(a, old), after = metrics(b, live);
  assert.equal(after.success, before.success, `${id}: changed mission outcome`);
  assert.equal(after.overlap + after.ineffectiveAim + after.armorCooldownErrors, 0, id);
  assert(after.aimChecks > 0);
  assert.equal(roundResult(old.engine, f), roundResult(engine, f), `${id}: changed round result`);
  console.log(`${id}: switch ${before.switches} → ${after.switches}, ineffective aim ${before.ineffectiveAim} → ${after.ineffectiveAim}, ${before.time} → ${after.time}s`);
  return { id, inputHash: hash(JSON.stringify(f)), before, after, roundUnchanged: true };
});

const [belfry, tinhouse, whitenoise, drydock] = cases;
assert(belfry.before.containOrders.some(o => o.id === 'E1'));
assert(!belfry.after.containOrders.some(o => o.id === 'E1'));
assert(tinhouse.after.objectives.some(o => o.event === 'caseSecure'));
assert(whitenoise.after.objectives.some(o => o.event === 'capture' && o.time < 60));
assert(drydock.before.reversals.some(r => r.op === 'A3' && r.from === 'E4' && r.via === 'E2'));
assert.equal(drydock.after.reversals.length, 0);
if (process.argv[2]) {
  fs.writeFileSync(process.argv[2], JSON.stringify({ baselineCommit, engineHash: load({ engineSource: fixedSource }).engineHash, cases }, null, 2) + '\n');
}
console.log('PASS targeting audit on seven frozen inputs');
