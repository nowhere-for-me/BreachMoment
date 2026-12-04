'use strict';

const assert = require('node:assert/strict');
global.CQB_DATA = require('../../app/src/js/missions.js');
const CHARS = require('../../app/src/js/characters.js');
const RUN = require('../../app/src/js/run.js');
const ENGINE = require('../../app/src/js/engine.js');
const { frozenInput } = require('./frozen-replay.cjs');

const roles = [
  ['scout', 'foldStep'], ['breacher', 'ghostLock'],
  ['assaulter', 'surge'], ['gunner', 'crossFire']
];
const meta = RUN.defaultMeta();
const recruits = roles.map(([cls, skillId]) => {
  const c = CHARS.generateCharacter(meta, { cls });
  const def = CHARS.classById(cls);
  c.traits = [];
  for (const [stat, [min, max]] of Object.entries(def.stats)) c.stats[stat] = (min + max) / 2;
  c.skill = { ...CHARS.SKILL_POOL[cls].find(s => s.id === skillId), cost: 6, quality: 'common' };
  CHARS.derive(c);
  return c;
});
const veterans = structuredClone(recruits);
for (const c of veterans) CHARS.grantXp(c, 330);

function rosterFor(template, characters) {
  return template.map((op, i) => {
    const c = characters[i];
    return { ...op, cls: c.cls, role: c.role, weapon: c.weapon, acc: c.acc,
      exposure: c.exposure, hpMax: c.hpMax, level: c.level, skill: c.skill };
  });
}

const cases = [['belfry', 'rescue'], ['tinhouse', 'assault'], ['whitenoise', 'stealth']];
const wins = [];
for (const [id, posture] of cases) {
  const fixture = frozenInput(id);
  const { mission, opts } = fixture;
  const groups = [recruits, veterans].map(list => rosterFor(fixture.roster, list));
  const { loadout } = RUN.autoLoadout(mission, posture, groups[0]);
  const { plan } = RUN.autoPlan(mission, posture, loadout, groups[0]);
  assert(ENGINE.validatePlan(mission, plan, loadout).ok);
  const results = groups.map(roster => {
    let wins = 0, totalHp = 0;
    for (let n = 0; n < 12; n++) {
      const sim = ENGINE.simulate(structuredClone(mission), structuredClone(plan), structuredClone(loadout),
        `growth-${id}-${n}`, structuredClone(roster), { ...structuredClone(opts), hold: true, realtime: true });
      assert(sim.valid);
      for (let step = 0; step < 2000 && !sim.done(); step++) sim.step(0.5);
      assert(sim.done());
      const { stats } = sim.result();
      if (stats.success) wins++;
      totalHp += stats.hpLost;
    }
    return { wins, hpLostMean: +(totalHp / 12).toFixed(1) };
  });
  wins.push(results[0].wins);
  console.log(JSON.stringify({ id, posture, seeds: 12, recruit: results[0], veteran: results[1] }));
}
assert(wins.every(w => w > 0), 'Every scenario must remain winnable by the recruit team');

const fixture = frozenInput('tinhouse');
const { mission, opts } = fixture;
const [lv1, lv6] = [recruits, veterans].map(list => rosterFor(fixture.roster, list));
const { loadout } = RUN.autoLoadout(mission, 'assault', lv1);
const { plan } = RUN.autoPlan(mission, 'assault', loadout, lv1);
const opening = [lv1, lv6].map(roster => {
  const sim = ENGINE.simulate(structuredClone(mission), structuredClone(plan), structuredClone(loadout),
    'growth-opening', structuredClone(roster), { ...structuredClone(opts), hold: true, realtime: true });
  assert(sim.valid);
  const events = sim.drain();
  const breachSkill = events.find(e => e.kind === 'skill' && e.effect === 'entrySurprise');
  assert(breachSkill);
  return { breachSkill: breachSkill.text, charge: sim.snapshot().operators.map(op => op.chargeMax) };
});
assert.match(opening[0].breachSkill, /\+2\.5/);
assert.match(opening[1].breachSkill, /\+3\.3/);
assert.equal(opening[0].charge[0], 6);
assert.equal(opening[1].charge[0], 4);
console.log(JSON.stringify({ opening }));
