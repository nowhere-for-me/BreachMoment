'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, hash } = require('./combat-diagnostic.cjs');
const { execute, summarize } = require('./combat-baseline.cjs');
const { readEngine, compileEngine, frozenIds, frozenInput, roundResult } = require('./frozen-replay.cjs');

const baselineCommit = 'b30707d';
const baselineSource = readEngine(baselineCommit);
const baselineEngine = compileEngine(baselineSource);
const currentSource = fs.readFileSync(require.resolve('../../app/src/js/engine'), 'utf8');
const engine = compileEngine(currentSource);
const seconds = t => +t.toFixed(2);
const increment = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };

function replay(diag, fixture) {
  const activeWindows = [];
  const disjointWindows = [];
  function extend(windows, start, end) {
    const last = windows.at(-1);
    if (last && last.end === start) last.end = end;
    else windows.push({ start, end });
  }
  let previousTime = 0;
  const run = execute(diag.engine, fixture, diag, (time, snapshot) => {
    const active = snapshot.enemies.filter(e => e.status === 'active' && e.hp > 0 && !e.hidden);
    const present = snapshot.operators.filter(o => o.status === 'ok' && o.entered && !o.outside);
    if (active.length) extend(activeWindows, previousTime, time);
    if (active.length && present.length && !active.some(e => present.some(o => o.floor === e.floor))) {
      extend(disjointWindows, previousTime, time);
    }
    previousTime = time;
  });
  return { run, activeWindows, disjointWindows };
}

function longest(windows) {
  const max = windows.reduce((a, b) => b.end - b.start > a.end - a.start ? b : a, { start: 0, end: 0 });
  return { start: seconds(max.start), end: seconds(max.end), duration: seconds(max.end - max.start) };
}

function metrics({ run, activeWindows, disjointWindows }, diag) {
  const { success, reason, contained, hpLost, downed, kia, tac } = run.result.stats;
  const enemyMoves = {}, routsByEnemy = {};
  const floorChanges = [], shotTimes = [];
  let throws = 0, pins = 0, timedOut = false;
  for (const record of diag.records) {
    if (record.kind === 'enemy-fire') shotTimes.push(record.t);
    if (record.kind !== 'engine-event') continue;
    const { event, data, t } = record;
    if (event === 'move' && data.side === 'enemy') {
      increment(enemyMoves, data.reason);
      if (data.reason === 'rout') increment(routsByEnemy, data.id);
    }
    if (event === 'floorChange' && data.side === 'enemy') {
      floorChanges.push({ id: data.id, time: seconds(t), from: data.fromFloor, to: data.floor });
    }
    if (event === 'enemyThrow') throws++;
    if (event === 'pinned') pins++;
    if (event === 'timeout') timedOut = true;
  }
  const quietWindows = [];
  let nextShot = 0;
  for (const window of activeWindows) {
    let start = window.start;
    while (shotTimes[nextShot] <= start) nextShot++;
    while (shotTimes[nextShot] < window.end) {
      quietWindows.push({ start, end: shotTimes[nextShot] });
      start = shotTimes[nextShot++];
    }
    quietWindows.push({ start, end: window.end });
  }
  return {
    success, reason, completed: run.completed, timedOut, time: seconds(run.elapsed), hpLost, contained, downed, kia,
    enemyMoves, routsByEnemy, enemyFloorChanges: floorChanges, enemyShots: shotTimes.length, enemyThrows: throws, enemyPins: pins,
    longestNoEnemyShot: longest(quietWindows), longestSeparateFloors: longest(disjointWindows),
    overlap: tac.bodyOverlap || 0, armorCooldownErrors: summarize(diag, run).armorUndefinedCooldown,
    digest: run.digest
  };
}

const cases = frozenIds.map(id => {
  const fixture = frozenInput(id);
  const beforeDiag = load({ engineSource: baselineSource });
  const afterDiag = load({ engineSource: currentSource });
  const beforeReplay = replay(beforeDiag, fixture), afterReplay = replay(afterDiag, fixture);
  const beforePlain = execute(baselineEngine, fixture), afterPlain = execute(engine, fixture);
  assert(beforeReplay.run.completed && afterReplay.run.completed && beforePlain.completed && afterPlain.completed, `${id}: replay truncated`);
  assert.equal(beforeDiag.dropped() + afterDiag.dropped(), 0, `${id}: diagnostic records dropped`);
  assert.equal(beforeReplay.run.digest, beforePlain.digest, `${id}: baseline trace changed replay`);
  assert.equal(afterReplay.run.digest, afterPlain.digest, `${id}: current trace changed replay`);
  const before = metrics(beforeReplay, beforeDiag), after = metrics(afterReplay, afterDiag);
  const round = roundResult(baselineEngine, fixture);
  assert.equal(roundResult(engine, fixture), round, `${id}: turn-based result changed`);
  assert.equal(after.enemyFloorChanges.length, 0, `${id}: unexpected enemy floor change`);
  if (fixture.mission.floors?.length > 1 && !before.timedOut) assert(!after.timedOut, `${id}: new multi-floor timeout`);
  assert(Object.values(after.routsByEnemy).every(n => n <= 2), `${id}: more than two routs by one enemy`);
  assert.equal(after.overlap + after.armorCooldownErrors, 0, `${id}: overlap or armor cooldown regression`);
  const outcome = m => m.success ? 'success' : m.timedOut ? 'timeout' : m.reason;
  console.log(`${id}: ${before.time} → ${after.time}s, shots ${before.enemyShots} → ${after.enemyShots}, longest quiet ${before.longestNoEnemyShot.duration} → ${after.longestNoEnemyShot.duration}s, ${outcome(before)} → ${outcome(after)}`);
  return {
    id, inputHash: hash(JSON.stringify(fixture)), before, after,
    realtimeTraceMatches: true, roundUnchanged: true, roundDigest: hash(round)
  };
});

const report = {
  schema: 1, node: process.version, baselineCommit, baselineEngineHash: hash(baselineSource), engineHash: hash(currentSource),
  waitDefinitions: {
    longestNoEnemyShot: 'Longest gap between actual enemy shots (hit or miss), clipped to intervals with at least one active, unhidden enemy. Includes opening and closing silence within those intervals.',
    longestSeparateFloors: 'Longest interval with active, unhidden enemies and entered, standing operators, and no floor shared by either side.',
    sampling: 'Status and floor eligibility are sampled at the end of each frozen replay step and applied to that step interval. Shot times are captured at the actual fire decision.'
  },
  cases
};
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');
console.log('PASS eight frozen realtime comparisons (seven original plus balanced), exact turn-based parity, and no enemy floor changes');
