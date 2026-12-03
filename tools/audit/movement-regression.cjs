'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { load, ROOT, hash } = require('./combat-diagnostic.cjs');
const { execute } = require('./combat-baseline.cjs');
const baselineCommit = '71ab055';
// This compares the two movement checkpoints. Later firing changes can alter whole-run traces.
const movementCommit = '8e2dbeb';
const movementSource = execFileSync('git', ['show', `${movementCommit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });
const baselineDir = path.join(ROOT, 'diagnostics/step1');
const ids = ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward', 'multi-1', 'multi-2'];
const baselineSource = execFileSync('git', ['show', `${baselineCommit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });
const engineFile = path.join(ROOT, 'app/src/js/engine.js');
function sourceModule(source) {
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', source)(createRequire(engineFile), mod, mod.exports);
  return mod.exports;
}
const oldEngine = sourceModule(baselineSource);
const engine = sourceModule(movementSource);

const close = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 1.2;
const rounded = n => +n.toFixed(2);

// Count consecutive ordinary advances with reversed endpoints on the same floor
// against the same foe. This measures issued routes, irrespective of later contact.
function returns(records) {
  const latest = new Map();
  let context = null;
  const reversals = [];
  for (const row of records) {
    if (row.kind === 'move-enter') context = { unit: row.unit, foe: null };
    if (row.kind === 'move-target' && context?.unit.id === row.op) context.foe = row.target;
    if (row.kind === 'move-exit') context = null;
    if (row.kind !== 'route-accepted' || row.side !== 'op') continue;
    const prev = latest.get(row.id);
    latest.delete(row.id);
    if (row.reason !== 'advance' || !context?.foe || context.unit.id !== row.id) continue;
    const leg = { t: rounded(row.t), seq: row.seq, op: row.id, floor: context.unit.floor,
      foe: context.foe, from: { x: context.unit.x, y: context.unit.y }, to: row.path.at(-1) };
    if (prev && leg.floor === prev.floor && leg.foe === prev.foe &&
        close(leg.from, prev.to) && close(leg.to, prev.from) && !close(leg.from, leg.to)) {
      reversals.push(leg);
    }
    latest.set(row.id, leg);
  }
  return reversals;
}

function outcome(run) {
  const s = run.result.stats;
  return { time: rounded(run.elapsed), success: s.success, reason: s.reason, grade: s.grade,
    contained: s.contained, downed: s.downed, hpLost: s.hpLost,
    bodyOverlap: s.tac.bodyOverlap || 0, bodyMin: s.tac.bodyMin, bodyDetour: s.tac.bodyDetour || 0 };
}

const cases = ids.map(id => {
  const fixture = require(path.join(baselineDir, `${id}.input.json`));
  const baseline = require(path.join(baselineDir, `${id}.summary.json`));
  assert.equal(hash(baselineSource), baseline.engineHash);
  assert.equal(hash(JSON.stringify(fixture)), baseline.inputHash);
  const oldTrace = fs.readFileSync(path.join(baselineDir, `${id}.trace.jsonl`), 'utf8').trimEnd().split('\n').map(JSON.parse);
  const prevSamples = new Map();
  let oldContactWindows = 0;
  for (const sample of require(path.join(baselineDir, `${id}.samples.json`))) {
    const prev = prevSamples.get(sample.id);
    if (prev?.floor === sample.floor && sample.status === 'ok' && sample.route?.length &&
        sample.contact && Math.hypot(sample.x - prev.x, sample.y - prev.y) < 0.15) oldContactWindows++;
    prevSamples.set(sample.id, sample);
  }
  const diag = load({ engineSource: movementSource });
  const oldRun = execute(oldEngine, fixture);
  const newRun = execute(engine, fixture);
  const traced = execute(diag.engine, fixture, diag);
  assert(oldRun.completed && newRun.completed && traced.completed, `${id}: truncated replay`);
  assert.equal(oldRun.digest, baseline.snapshotEventResultHash, `${id}: original input baseline changed`);
  assert.equal(traced.digest, newRun.digest, `${id}: diagnostic altered gameplay`);
  assert.equal(diag.dropped(), 0);
  const checks = diag.records.filter(r => r.kind === 'cover-return-check');
  const oldEnds = returns(oldTrace);
  const newEnds = returns(diag.records);
  const before = outcome(oldRun);
  const after = outcome(newRun);
  assert.equal(after.success, before.success, `${id}: mission outcome changed`);
  assert.equal(after.bodyOverlap, 0, `${id}: new enemy/operator overlap`);
  assert.equal(after.contained, before.contained, `${id}: containment count changed`);
  const nonContactWindows = traced.windows.filter(w => !w.contact);
  assert(nonContactWindows.length <= baseline.stationaryRouteSamples - oldContactWindows,
    `${id}: new low-motion samples without contact on an active route`);
  if (id === 'drydock' || id === 'multi-2') {
    const op = id === 'drydock' ? 'A3' : 'A1';
    const nBefore = oldEnds.filter(r => r.op === op).length;
    const nAfter = newEnds.filter(r => r.op === op).length;
    assert(nBefore >= 2 && nAfter < nBefore, `${id}: repeated routes persisted`);
    assert(checks.some(r => r.op === op && r.blocked), `${id}: guard was never exercised`);
    if (id === 'drydock') assert(checks.some(r => r.op === op && !r.blocked), 'meaningful return was suppressed');
  }
  if (!checks.some(r => r.blocked)) assert.equal(newRun.digest, oldRun.digest, `${id}: changed without a veto`);
  const roundFixture = { ...fixture, opts: { ...fixture.opts, realtime: false, hold: false } };
  assert.equal(JSON.stringify(engine.simulate(roundFixture.mission, roundFixture.plan, roundFixture.loadout,
    roundFixture.seed, roundFixture.roster, roundFixture.opts)), JSON.stringify(oldEngine.simulate(
    roundFixture.mission, roundFixture.plan, roundFixture.loadout, roundFixture.seed, roundFixture.roster,
    roundFixture.opts)), `${id}: round-based result changed`);
  console.log(`${id}: reversed routes ${oldEnds.length} -> ${newEnds.length}, time ${before.time}s -> ${after.time}s, ${after.reason}`);
  return { id, before, after, oldReversals: oldEnds, newReversals: newEnds, checks,
    identicalTrace: newRun.digest === oldRun.digest,
    stationaryRouteSamples: [baseline.stationaryRouteSamples, traced.windows.length],
    stationaryContactSamples: [oldContactWindows, traced.windows.length - nonContactWindows.length] };
});

if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ baselineCommit, cases }, null, 2) + '\n');
console.log('PASS seven saved realtime inputs, original trace hashes, and seven round-based comparisons');
