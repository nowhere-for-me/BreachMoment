'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
global.CQB_DATA = require('../../app/src/js/missions.js');
const RUN = require('../../app/src/js/run.js');
const ENGINE = require('../../app/src/js/engine.js');
const { frozenInput } = require('./frozen-replay.cjs');

const ids = ['belfry', 'tinhouse', 'whitenoise', 'multi-2'];
const postures = ['stealth', 'assault', 'rescue'];
const samples = 12;
const results = [];
const mean = rows => +(rows.reduce((a, b) => a + b, 0) / rows.length).toFixed(1);
const median = rows => mean(rows.slice().sort((a, b) => a - b).slice(Math.floor((rows.length - 1) / 2), Math.floor(rows.length / 2) + 1));

const nonviable = [];
for (const id of ids) {
  const group = [];
  for (const posture of postures) {
    const { mission, roster, opts } = frozenInput(id);
    const { loadout } = RUN.autoLoadout(mission, posture, roster);
    const { plan } = RUN.autoPlan(mission, posture, loadout, roster);
    const validation = ENGINE.validatePlan(mission, plan, loadout);
    assert(validation.ok, `${id}/${posture}: ${validation.errors.join(', ')}`);
    const trials = [];
    for (let i = 0; i < samples; i++) {
      const sim = ENGINE.simulate(structuredClone(mission), structuredClone(plan), structuredClone(loadout),
        `equipment-${id}-${i}`, structuredClone(roster), { ...structuredClone(opts), hold: true, realtime: true });
      assert(sim.valid, `${id}/${posture}/${i}: invalid session`);
      const breach = sim.drain().find(e => e.kind === 'breach');
      for (let step = 0; step < 2000 && !sim.done(); step++) sim.step(0.5);
      assert(sim.done(), `${id}/${posture}/${i}: session did not finish`);
      const { success, reason, time, hpLost, downed, kia, contained } = sim.result().stats;
      trials.push({ success, reason, time, hpLost, downed, kia, contained, noise: breach.noise, method: breach.method });
    }
    const row = { id, posture, loadout, cost: RUN.costOf(loadout), budget: mission.budget, entry: plan.primaryEntry,
      win: trials.filter(t => t.success).length, timeP50: median(trials.map(t => t.time)),
      hpLostMean: mean(trials.map(t => t.hpLost)), downedMean: mean(trials.map(t => t.downed)),
      kiaMean: mean(trials.map(t => t.kia)), containedMean: mean(trials.map(t => t.contained)),
      noise: trials[0].noise, method: trials[0].method, trials };
    group.push(row);
    console.log(`${id}/${posture} ${row.win}/${samples} wins | ${row.timeP50}s P50 | ${row.hpLostMean} HP lost | ${row.containedMean} containment | ${row.cost}/${row.budget} pts | ${row.method}, noise ${row.noise} | ${Object.keys(loadout.gear).join(',')}`);
  }
  if (group.filter(r => r.win >= 3).length < 2) nonviable.push(id);
  assert(new Set(group.map(r => JSON.stringify(r.loadout))).size === group.length, `${id}: identical loadouts`);
  results.push(...group);
}
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ samples, results }, null, 2) + '\n');
assert.equal(nonviable.length, 0, `Fewer than two plans reaching 3/${samples} wins: ${nonviable.join(', ')}`);
