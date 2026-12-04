'use strict';

const assert = require('node:assert/strict');
global.CQB_DATA = require('../app/src/js/missions.js');
const CHARS = require('../app/src/js/characters.js');
const RUN = require('../app/src/js/run.js');
const ENGINE = require('../app/src/js/engine.js');

function character(meta, cls, effect, power) {
  const c = CHARS.generateCharacter(meta, { cls });
  c.traits = [];
  Object.keys(c.stats).forEach(key => { c.stats[key] = 50; });
  c.skill = {
    name: '成长测试', quality: 'common', effect, power, cost: 6, duration: 2,
    timing: effect === 'breachStun' ? 'breach' : 'combat'
  };
  CHARS.derive(c);
  return c;
}

for (const [cls, effect, power, trained] of [
  ['scout', 'teamAcc', 0.05, ['aim', 'mobility']],
  ['breacher', 'breachStun', 1, ['tech', 'endurance']],
  ['assaulter', 'woundSave', 1, ['aim', 'mobility']],
  ['gunner', 'suppression', 0.06, ['endurance', 'will']]
]) {
  const c = character(RUN.defaultMeta(), cls, effect, power);
  const baseline = structuredClone(c);
  assert.deepEqual(CHARS.grantXp(c, 330), { gained: 330, levels: 5, level: 6 });
  assert.equal(c.xp, 0);
  assert.equal(CHARS.xpToNext(c.level), 120);
  assert.equal(c.hpMax, baseline.hpMax);
  for (const key of Object.keys(c.stats)) assert.equal(c.stats[key], trained.includes(key) ? 55 : 50, `${cls}.${key}`);
  if (!trained.includes('aim')) assert.equal(c.acc, baseline.acc);
  if (!trained.includes('mobility')) assert.equal(c.exposure, baseline.exposure);
  assert.equal(c.skill.cost, effect === 'breachStun' ? 6 : 4);
  if (effect === 'breachStun') assert.equal(c.skill.power, 2);
  else if (effect === 'woundSave') assert.equal(c.skill.power, power);
  else assert(c.skill.power > power * 1.3, cls);
  const skillAtSix = structuredClone(c.skill);
  assert.equal(CHARS.grantXp(c, 119).gained, 119);
  assert.equal(c.level, 6);
  assert.deepEqual(CHARS.grantXp(c, 2), { gained: 2, levels: 1, level: 7 });
  assert.equal(c.xp, 1);
  assert.equal(CHARS.xpToNext(c.level), 138);
  assert.deepEqual(c.skill, skillAtSix);
  for (const key of trained) assert.equal(c.stats[key], 56);
}

// Import saves from before Step 9, preserving learned stats, charge and passive bonuses.
for (const inheritedLevel of [4, 6, 12]) {
  const meta = RUN.defaultMeta();
  const c = character(meta, 'gunner', 'suppression', 0.12);
  const oldAcc = c.acc;
  const oldExposure = c.exposure;
  delete c.legacyLevel;
  c.level = inheritedLevel;
  c.xp = 8;
  c.stats.endurance = 70;
  meta.characters.push(c);
  const initial = RUN.normalizeMeta(JSON.parse(JSON.stringify(meta))).characters[0];
  assert.equal(initial.level, inheritedLevel);
  assert.equal(initial.legacyLevel, inheritedLevel);
  assert.equal(initial.acc, Math.round((oldAcc + (inheritedLevel - 1) * 0.004) * 1000) / 1000);
  assert.equal(initial.exposure, Math.round((oldExposure - (inheritedLevel - 1) * 0.002) * 1000) / 1000);
  assert.deepEqual(initial.stats, c.stats);
  assert.deepEqual(initial.skill, c.skill);
  assert.equal(initial.xp, 8);
  const saved = structuredClone(initial);
  assert.deepEqual(CHARS.grantXp(initial, CHARS.xpToNext(inheritedLevel)),
    { gained: CHARS.xpToNext(inheritedLevel), levels: 1, level: inheritedLevel + 1 });
  assert.equal(initial.xp, 8);
  assert.equal(initial.legacyLevel, inheritedLevel);
  assert.equal(initial.acc, saved.acc);
  assert.equal(initial.exposure, saved.exposure);
  if (inheritedLevel >= 6) assert.deepEqual(initial.skill, saved.skill);
  meta.characters[0] = initial;
  const loaded = RUN.normalizeMeta(JSON.parse(JSON.stringify(meta))).characters[0];
  assert.equal(loaded.legacyLevel, inheritedLevel);
  assert.equal(loaded.acc, saved.acc);
  assert.equal(loaded.level, inheritedLevel + 1);
  assert.equal(loaded.xp, 8);
}

// Large grants and single-level grants produce the same advancement and leftover XP.
{
  const c = character(RUN.defaultMeta(), 'scout', 'teamAcc', 0.05);
  const reference = structuredClone(c);
  const targetLevel = 10001;
  let spent = 0;
  for (let level = 1; level < targetLevel; level++) spent += CHARS.xpToNext(level);
  assert.deepEqual(CHARS.grantXp(c, spent + 5), { gained: spent + 5, levels: 10000, level: targetLevel });
  assert.equal(c.xp, 5);
  assert.equal(c.stats.aim, 99);
  assert.equal(c.stats.mobility, 99);
  for (let level = 1; level < targetLevel; level++) CHARS.grantXp(reference, CHARS.xpToNext(level));
  CHARS.grantXp(reference, 5);
  assert.deepEqual(c, reference);
  assert.equal(CHARS.grantXp(c, Infinity).gained, 0);
  assert.equal(CHARS.grantXp(c, NaN).gained, 0);
  assert.deepEqual(c, reference);
}

function setup(difficulty) {
  const meta = RUN.defaultMeta();
  const survivors = ['scout', 'breacher', 'gunner'].map(cls => character(meta, cls, 'teamAcc', 0.05));
  const reserve = character(meta, 'assaulter', 'selfAcc', 0.1);
  const sniper = character(meta, 'sniper', 'sniperCharge', 4);
  meta.characters = survivors.concat(reserve, sniper);
  meta.squadIds = survivors.map(c => c.id);
  meta.sniperId = sniper.id;
  const roster = survivors.map((c, i) => ({ ...c, callsign: 'BR-' + (i + 1) }));
  const run = RUN.createRun(meta, 9, roster, difficulty);
  const node = run.layers[0][0];
  node.tier = 2;
  return { meta, survivors, reserve, sniper, run, node, roster };
}

function settle({ difficulty = 'standard', expected, stats = {}, events = [], state = {}, note }) {
  const { meta, survivors: [healthy, downed, kia], reserve, sniper, run, node } = setup(difficulty);
  const sim = {
    stats: {
      success: false, ...stats,
      operatorStates: [
        { id: healthy.id, status: 'ok' }, { id: downed.id, status: 'downed' },
        { id: kia.id, status: 'kia', callsign: 'BR-3' }, { id: healthy.id, status: 'ok' }
      ]
    },
    events, state
  };
  const result = RUN.applyMissionResult(run, node, sim, meta);
  assert.equal(RUN.applyMissionResult(run, node, sim, meta), result);
  for (const c of [healthy, downed]) {
    assert.equal(c.missions, 1);
    assert.equal(c.xp + (c.level === 2 ? 30 : 0), expected);
  }
  for (const c of [kia, reserve, sniper]) assert.equal(c.xp, 0);
  assert(!meta.characters.includes(kia));
  if (note) assert.match(result.notes.join('\n'), note);
}

settle({ expected: 32, stats: { success: true, enemiesDown: 0 }, note: /\+32 XP.*升至 Lv\.2/ });
settle({ expected: 45, difficulty: 'high', stats: { success: true }, note: /\+45 XP/ });
settle({ expected: 0, stats: { enemiesDown: 8, shots: 100, hostage: 'safe' }, note: /本局无经验/ });
settle({ expected: 8, stats: { contained: 2, samples: 4 }, note: /完成封存.*\+8 XP/ });
settle({ expected: 15, difficulty: 'containment', stats: { hvt: 'captured' }, note: /已抓捕目标.*\+15 XP/ });
settle({ expected: 0, stats: { contained: 1 }, events: [{ kind: 'retreatDone' }] });
settle({ expected: 0, stats: { contained: 1 }, events: [{ kind: 'cmd', what: 'retreat', value: true }] });
settle({ expected: 8, stats: { contained: 1 }, events: [
  { kind: 'cmd', what: 'retreat', value: true }, { kind: 'cmd', what: 'retreat', value: false }
] });

const hostage = { x: 30, y: 30, floor: 1, status: 'safe' };
const nearby = { x: 31, y: 32, floor: 1, status: 'ok' };
settle({ expected: 8, state: { hostage, operators: [nearby], enemies: [] }, note: /控制人质区域/ });
settle({ expected: 0, state: { hostage, operators: [{ ...nearby, floor: 0 }], enemies: [] } });
settle({ expected: 0, state: { hostage, operators: [nearby], enemies: [{ ...nearby, status: 'active' }] } });
settle({ expected: 0, state: { hostage, operators: [nearby], enemies: [{ behavior: 'guard', status: 'active' }] } });

// Normal victory settlement resumes training for a Step 9 save at Lv.6.
{
  const { meta, survivors: [c], run, node } = setup('standard');
  CHARS.grantXp(c, 330);
  const result = { stats: { success: true, operatorStates: [{ id: c.id, status: 'ok' }] } };
  for (let i = 0; i < 4; i++) {
    const next = { ...node, id: 'career-' + i };
    const record = RUN.applyMissionResult(run, next, result, meta);
    if (i === 3) assert.match(record.notes.join('\n'), /\+32 XP.*升至 Lv\.7/);
  }
  const loaded = RUN.normalizeMeta(JSON.parse(JSON.stringify(meta))).characters.find(o => o.id === c.id);
  assert.equal(loaded.level, 7);
  assert.equal(loaded.xp, 8);
}

// An actual real-time result exercises the same save and settlement entry point.
{
  const { meta, run, node, roster } = setup('standard');
  const m = RUN.missionForNode(run, node);
  const loadout = RUN.autoLoadout(m, 'stealth', roster).loadout;
  const plan = RUN.autoPlan(m, 'stealth', loadout, roster).plan;
  const session = ENGINE.simulate(m, plan, loadout, 'growth-retreat', roster, { realtime: true, hold: true });
  assert(session.valid);
  session.setRetreat(true);
  for (let i = 0; i < 900 && !session.done(); i++) session.step(0.1);
  assert(session.done());
  const result = session.result();
  assert(result.events.some(e => e.kind === 'retreatDone'));
  assert(!result.stats.success);
  RUN.applyMissionResult(run, node, result, meta);
  assert(meta.characters.every(c => c.xp === 0 && c.level === 1));
}

console.log('growth-test: uncapped XP, legacy saves, class growth, mission credit, idempotence and realtime retreat passed');
