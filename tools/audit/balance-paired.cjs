'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { parseArgs } = require('node:util');
const { defaults, usesSniper, balanceSeed, runOne } = require('../balance/balance.js');
const { hash } = require('./combat-diagnostic.cjs');
const { readEngine, compileEngine } = require('./frozen-replay.cjs');

const { values } = parseArgs({ options: {
  n: { type: 'string', default: '30' },
  start: { type: 'string', default: '0' },
  baseline: { type: 'string', default: 'b30707d' },
  posture: { type: 'string', default: defaults.posture },
  diffs: { type: 'string', default: defaults.difficulties },
  sniper: { type: 'string', default: defaults.sniper },
  out: { type: 'string' },
  autonomy: { type: 'boolean', default: false }
} });
const n = Number(values.n);
const start = Number(values.start);
const { posture, sniper } = values;
const difficulties = values.diffs.split(',');
assert(Number.isSafeInteger(n) && n > 0, '--n must be a positive integer');
assert(Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(start + n - 1),
  '--start must be a nonnegative integer and the last index must be a safe integer');
assert(difficulties.every(d => defaults.difficulties.split(',').includes(d)) && new Set(difficulties).size === difficulties.length,
  '--diffs must list unique supported difficulties');
assert(['none', 'always', 'mix40'].includes(sniper), '--sniper must be none, always, or mix40');

const baselineCommit = values.baseline;
const baselineSource = readEngine(baselineCommit);
const currentSource = fs.readFileSync(require.resolve('../../app/src/js/engine'), 'utf8');
const beforeEngine = compileEngine(baselineSource);
const afterEngine = compileEngine(currentSource);
const floorList = units => [...new Set(units.map(unit => unit.floor))].sort((a, b) => a - b);

function outcome(result) {
  const { stats, state, events } = result;
  const active = state.enemies.filter(e => e.status === 'active' && e.hp > 0);
  const standing = state.operators.filter(o => o.status === 'ok' && o.entered && !o.outside);
  return {
    extraction: stats.hostage === 'extracted',
    hostageBroughtOut: events.filter(e => e.kind === 'hostageExtracted').map(({ t, entryId, opId }) => ({ t, entryId, opId })),
    autonomyEvents: Object.fromEntries(['hostageFound', 'hostageEscort', 'hostageEscortLost', 'rescueSearchArea',
      'hostageExitChanged', 'coverAssigned', 'coverHandoff', 'casualtyAssigned', 'casualtyReassigned', 'revive']
      .map(kind => [kind, events.filter(e => e.kind === kind).length])),
    win: stats.success, timeout: /超时/.test(stats.reason), reason: stats.reason, time: stats.time,
    hpLost: stats.hpLost, contained: stats.contained,
    downed: events.filter(e => e.kind === 'downed').length,
    downedAtEnd: stats.downed, kia: stats.kia,
    casualtyLost: events.filter(e => e.kind === 'casualtyLost').length,
    casualtiesEvacuated: new Set(events.filter(e => e.kind === 'casualtyEvacuated').map(e => e.opId)).size,
    casualtyRetreat: events.some(e => e.kind === 'cmd' && e.what === 'autoRetreat' && e.reason === 'casualty'),
    doorwayRecovery: Object.fromEntries(['alternate', 'advance', 'regroup', 'wait'].map(action =>
      [action, events.filter(e => e.kind === 'doorwayRecovery' && e.action === action).length])),
    coveredAdvances: events.filter(e => e.kind === 'coverAssigned' && e.reason === 'advance').length,
    rescueCover: events.filter(e => e.kind === 'coverAssigned' && e.reason === 'rescue').length,
    coverSignals: events.filter(e => e.kind === 'bound' && e.cover.length > 0).length,
    emergencyMoves: events.filter(e => e.kind === 'move' && e.reason === 'takeCover').length,
    enemyFlanks: events.filter(e => e.kind === 'move' && e.side === 'enemy' && /^(flank|pincer)$/.test(e.reason)).length,
    floorsAtEnd: {
      standingOps: floorList(standing), activeEnemies: floorList(active),
      visibleEnemies: floorList(active.filter(e => !e.hidden)),
      operators: state.operators.map(({ id, floor, status, entered, outside, stairTarget, intent }) =>
        ({ id, floor, status, entered, outside, stairTarget, intent: intent?.t ?? null })),
      enemies: active.map(({ id, floor, hidden, moving, stairTarget }) => ({ id, floor, hidden, moving, stairTarget })),
      hostage: state.hostage && { floor: state.hostage.floor, status: state.hostage.status },
      hvt: state.hvt && { floor: state.hvt.floor, status: state.hvt.status }
    },
    floorChanges: {
      op: events.filter(e => e.kind === 'floorChange' && e.side === 'op').length,
      enemy: events.filter(e => e.kind === 'floorChange' && e.side === 'enemy').length
    }
  };
}

function summarize(cases) {
  const pct = count => +(100 * count / cases.length).toFixed(1);
  const side = key => {
    const results = cases.map(row => row[key]);
    const wins = results.filter(result => result.win).length;
    const timeouts = results.filter(result => result.timeout).length;
    const times = results.map(result => result.time).sort((a, b) => a - b);
    const percentile = p => times[Math.floor(p * times.length)];
    return { wins, extractedHostages: results.filter(result => result.extraction).length, winRate: pct(wins), timeouts, timeoutRate: pct(timeouts),
      autonomyEvents: Object.fromEntries(Object.keys(results[0].autonomyEvents).map(kind =>
        [kind, results.reduce((total, result) => total + result.autonomyEvents[kind], 0)])),
      casualtiesEvacuated: results.reduce((n, r) => n + r.casualtiesEvacuated, 0),
      casualtyRetreats: results.filter(r => r.casualtyRetreat).length,
      doorwayRecovery: Object.fromEntries(['alternate', 'advance', 'regroup', 'wait'].map(action =>
        [action, results.reduce((n, r) => n + r.doorwayRecovery[action], 0)])),
      coverSignals: results.reduce((n, r) => n + r.coverSignals, 0),
      coveredAdvances: results.reduce((n, r) => n + r.coveredAdvances, 0),
      rescueCover: results.reduce((n, r) => n + r.rescueCover, 0),
      emergencyMoves: results.reduce((n, r) => n + r.emergencyMoves, 0),
      enemyFlanks: results.reduce((n, r) => n + r.enemyFlanks, 0),
      downed: results.reduce((n, r) => n + r.downed, 0),
      downedAtEnd: results.reduce((n, r) => n + r.downedAtEnd, 0),
      casualtyLost: results.reduce((n, r) => n + r.casualtyLost, 0),
      kia: results.reduce((n, r) => n + (r.kia || 0), 0),
      timeP10: percentile(0.1), timeP50: percentile(0.5), timeP90: percentile(0.9) };
  };
  return {
    n: cases.length, before: side('before'), after: side('after'),
    newTimeouts: cases.filter(row => !row.before.timeout && row.after.timeout).map(row => row.seed),
    resolvedTimeouts: cases.filter(row => row.before.timeout && !row.after.timeout).map(row => row.seed),
    persistentTimeouts: cases.filter(row => row.before.timeout && row.after.timeout).map(row => row.seed)
  };
}

function printSummary(label, { n, before, after, newTimeouts, resolvedTimeouts, persistentTimeouts }) {
  console.log(`${label} (${n} pairs) — wins ${before.wins} → ${after.wins} (${before.winRate}% → ${after.winRate}%), ` +
    `timeouts ${before.timeouts} → ${after.timeouts} (${before.timeoutRate}% → ${after.timeoutRate}%), ` +
    `downs ${before.downed} → ${after.downed}, wounded evac ${before.casualtiesEvacuated} → ${after.casualtiesEvacuated}, ` +
    `KIA ${before.kia} → ${after.kia}, ` +
    `${newTimeouts.length} new, ${resolvedTimeouts.length} resolved, ${persistentTimeouts.length} persistent`);
}

const tiers = difficulties.map(difficulty => {
  const cases = Array.from({ length: n }, (_, offset) => {
    const index = start + offset;
    const withSniper = usesSniper(sniper, index);
    const seed = balanceSeed(difficulty, index, posture, withSniper);
    const before = runOne(beforeEngine, difficulty, index, posture, withSniper);
    const after = runOne(afterEngine, difficulty, index, posture, withSniper, { autonomy: values.autonomy });
    assert(before?.valid && after?.valid, `${seed}: invalid replay`);
    assert.equal(after.mission.id, before.mission.id, `${seed}: mission changed`);
    return { seed, index, withSniper, missionType: before.stats.__type, floorCount: before.mission.floors?.length || 1,
      before: outcome(before), after: outcome(after) };
  });
  const summary = summarize(cases);
  printSummary(difficulty, summary);
  for (const row of cases) {
    if (!row.after.timeout) continue;
    const { standingOps, activeEnemies } = row.after.floorsAtEnd;
    console.log(`  ${row.before.timeout ? 'persistent' : 'new'} ${row.seed} (${row.missionType}) ` +
      `ends at ${row.after.time}s with ops [${standingOps}] and enemies [${activeEnemies}]`);
  }
  return { difficulty, ...summary, cases };
});

const total = summarize(tiers.flatMap(tier => tier.cases));
printSummary('All difficulties', total);
const report = {
  schema: 3, node: process.version, baselineCommit, baselineEngineHash: hash(baselineSource), engineHash: hash(currentSource),
  configuration: { n, start, posture, sniper, difficulties, autonomy: values.autonomy }, tiers, total
};
if (values.out) fs.writeFileSync(values.out, JSON.stringify(report, null, 2) + '\n');
