/* 角色池、招募、专属技能与成长回归测试 */
'use strict';

global.CQB_DATA = require('../app/src/js/missions.js');
const DATA = global.CQB_DATA;
const CHARS = require('../app/src/js/characters.js');
const RUN = require('../app/src/js/run.js');
const ENGINE = require('../app/src/js/engine.js');

let failures = 0;
function check(cond, msg) {
  if (!cond) {
    failures++;
    console.error('FAIL:', msg);
  }
}

function operative(c, i) {
  return {
    id: c.id, callsign: 'T-' + (i + 1), name: c.name, codename: c.codename,
    role: c.role, cls: c.cls, weapon: c.weapon, acc: c.acc, exposure: c.exposure,
    level: c.level, skill: c.skill
  };
}

// 1. 初始招募：四批、四职业、每批三人
{
  const meta = RUN.defaultMeta();
  RUN.startInitialRecruitment(meta);
  check(meta.recruitOffers.length === 4, 'initial recruitment has 4 batches');
  const classes = meta.recruitOffers.map(b => b.cls).sort().join(',');
  check(classes === 'assaulter,breacher,gunner,scout', 'initial batches cover four classes');
  meta.recruitOffers.forEach(b => {
    check(b.candidates.length === 3, 'batch has 3 candidates');
    b.candidates.forEach(c => {
      check(c.id && c.name && c.codename && c.skill, 'candidate is fully generated');
      check(['common', 'rare', 'containment'].includes(c.skill.quality), 'skill quality valid');
      if (!c.elite) check(c.traits.length === 2, 'ordinary candidate has 2 traits');
      check(c.role === (CHARS.classById(b.cls)).role, 'candidate class matches batch');
    });
  });

  let guard = 0;
  while (RUN.initialRecruitPending(meta) && guard++ < 10) {
    const batch = meta.recruitOffers.find(b => b.tag === 'initial');
    RUN.claimRecruit(meta, batch.id, batch.candidates[0].id);
  }
  check(meta.characters.length === 4, 'four initial characters recruited');
  check(meta.squadIds.length === 4, 'initial characters auto-deployed');
  check(meta.initialRecruitDone === true, 'initial recruitment marked done');
  check(RUN.initialRecruitPending(meta) === 0, 'no initial batches remain');
}

// 2. 等级成长：经验提升等级、属性与技能强度
{
  const meta = RUN.defaultMeta();
  const c = CHARS.generateCharacter(meta, { cls: 'assaulter' });
  const acc0 = c.acc;
  const power0 = c.skill.power;
  const cost0 = c.skill.cost;
  const res = CHARS.grantXp(c, 500);
  check(c.level > 1, 'level increases with xp');
  check(res.levels > 0, 'level-up count reported');
  check(c.acc > acc0, 'accuracy grows with level');
  check(c.skill.power > power0 || c.skill.cost < cost0, 'skill power or charge cost improves with level');
}

// 3. 普通招募批次与应急招募
{
  const meta = RUN.defaultMeta();
  meta.recruitOffers = CHARS.makeRecruitBatches(meta, 2);
  check(meta.recruitOffers.length === 2, 'post-mission grants 2 batches');
  /* 招募批有 40% 概率为狙击批（步骤 4）：编成断言必须用明确常规职业批 */
  const batch = CHARS.makeBatch(meta, 'scout', 'normal');
  meta.recruitOffers.push(batch);
  const picked = RUN.claimRecruit(meta, batch.id, batch.candidates[0].id);
  check(!!picked && meta.characters.length === 1, 'recruit adds character to pool');
  check(meta.squadIds.length === 1, 'recruit auto-fills squad when below 4');

  check(RUN.ensureEmergencyOffer(meta) === null, 'emergency recruit locked before initial recruitment');
  meta.initialRecruitDone = true;
  const em = RUN.ensureEmergencyOffer(meta);
  check(!!em && em.tag === 'emergency', 'emergency batch available when pool < 4');
  check(RUN.ensureEmergencyOffer(meta) === null, 'emergency batch only once per shortage');
}

// 4. 动态小队与专属技能自动释放
{
  const meta = RUN.defaultMeta();
  const chars = [
    CHARS.generateCharacter(meta, { cls: 'scout' }),
    CHARS.generateCharacter(meta, { cls: 'breacher' }),
    CHARS.generateCharacter(meta, { cls: 'assaulter' }),
    CHARS.generateCharacter(meta, { cls: 'gunner' })
  ];
  // 保证有一名带破门阶段技能的破门手，便于验证自动释放
  let guard = 0;
  while (chars[1].skill.timing !== 'breach' && guard++ < 40) {
    chars[1] = CHARS.generateCharacter(meta, { cls: 'breacher' });
  }
  const roster = chars.map(operative);
  const run = RUN.createRun(meta, 9, roster);
  const node = run.layers[0][0];
  const m = RUN.missionForNode(run, node);
  const deploy = RUN.deployRoster(roster, run);
  check(deploy.length === 4, 'dynamic roster deploys all four classes');

  const auto = RUN.autoLoadout(m, 'assault', deploy);
  const plan = RUN.autoPlan(m, 'assault', auto.loadout, deploy);
  check(plan.plan.suppression === true, 'gunner automatically enables suppression');

  let casts = 0;
  let chargeEvents = 0;
  for (let i = 0; i < 8; i++) {
    const sim = ENGINE.simulate(m, plan.plan, auto.loadout, 'char-skill-' + i, deploy, {
      specials: RUN.effectsFor(run), squad: run.squad, alert: 0
    });
    check(sim.valid, 'dynamic roster simulation valid');
    if (!sim.valid) continue;
    casts += (sim.stats.skillCasts || []).length;
    chargeEvents += (sim.events || []).filter(e => e.kind === 'charge').length;
    check((sim.stats.operatorStates || []).every(o => !!o.id), 'operator states carry dynamic ids');
  }
  check(casts > 0, 'exclusive skills auto-cast during simulation');
  check(chargeEvents > 0, 'charge events emitted for skill rail');
}

// 5. 永久阵亡、经验结算与战后招募批次
{
  const meta = RUN.defaultMeta();
  const c = CHARS.generateCharacter(meta, { cls: 'scout' });
  meta.characters.push(c);
  meta.squadIds = [c.id];
  const roster = [operative(c, 0)];
  const run = RUN.createRun(meta, 5, roster);
  const node = run.layers[0][0];
  const sim = {
    planSummary: [],
    stats: {
      success: true, grade: 'B', specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      operatorStates: [{ id: c.id, callsign: 'T-1', role: c.role, status: 'kia', shots: 10, hits: 2 }]
    }
  };
  const before = meta.recruitOffers.length;
  RUN.applyMissionResult(run, node, sim, meta);
  check(meta.characters.length === 0, 'kia removed permanently from pool');
  check(meta.squadIds.length === 0, 'kia removed from squad ids');
  check(meta.recruitOffers.length === before + 2, 'mission grants 2 recruitment batches');
  check(run.status === 'lost', 'team wipe marks run lost');

  // 幸存者经验
  const meta2 = RUN.defaultMeta();
  const s = CHARS.generateCharacter(meta2, { cls: 'gunner' });
  meta2.characters.push(s);
  meta2.squadIds = [s.id];
  const run2 = RUN.createRun(meta2, 6, [operative(s, 0)]);
  const sim2 = {
    planSummary: [],
    stats: {
      success: true, grade: 'A', specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      operatorStates: [{ id: s.id, callsign: 'T-1', role: s.role, status: 'ok', shots: 10, hits: 4 }]
    }
  };
  const level0 = s.level;
  RUN.applyMissionResult(run2, run2.layers[0][0], sim2, meta2);
  check(s.missions === 1, 'survivor mission count incremented');
  check(s.xp > 0 || s.level > level0, 'survivor gains xp');
}

// 6. 空编成、双人编成与任务类型判定
{
  const meta = RUN.defaultMeta();
  const emptyRun = RUN.createRun(meta, 1, []);
  check(Object.keys(emptyRun.squad).length === 0, 'explicit empty roster stays empty');
  check(RUN.deployRoster([], emptyRun).length === 0, 'empty roster deploys no one');

  const meta2 = RUN.defaultMeta();
  const scout = CHARS.generateCharacter(meta2, { cls: 'scout' });
  const gunner = CHARS.generateCharacter(meta2, { cls: 'gunner' });
  const two = [operative(scout, 0), operative(gunner, 1)];
  const run2 = RUN.createRun(meta2, 2, two);
  const m2 = RUN.missionForNode(run2, run2.layers[0][0]);
  const deploy2 = RUN.deployRoster(two, run2);
  const auto2 = RUN.autoLoadout(m2, 'assault', deploy2);
  const plan2 = RUN.autoPlan(m2, 'assault', auto2.loadout, deploy2);
  check(plan2.plan.suppression === false, 'two-person squad does not split off suppression gunner');

  const run3 = RUN.createRun(meta2, 3, two);
  run3.squad[scout.id].special = 'quietBell';
  run3.squad[gunner.id].special = 'coldPlate';
  const fx = RUN.effectsFor(run3, [two[0]]);
  check(!!fx.quietStep, 'deployed operator equipment is active');
  check(!fx.metronome, 'benched operator equipment is ignored');

  // 任务类型曾误读 objective.kind，导致 capture/clear/caseSecure 不结算
  const capRoster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
  const capRun = RUN.createRun(RUN.defaultMeta(), 11, capRoster);
  const m3 = RUN.missionForNode(capRun, capRun.layers[5][0]);
  m3.enemies = [{
    id: 'E1', label: '核心护卫', short: '核心护卫', depth: 'near',
    x: 40, y: 40, cover: 0.05, weapon: 'pistol', alert: 1,
    behavior: 'standard', exposed: false, traits: []
  }];
  m3.intel.armedMin = 1;
  m3.intel.armedMax = 1;
  const loadout = {
    breachTool: 'ram', gear: { nvg: true, suppressor: true },
    throwables: { flash: 0, smoke: 0, frag: 0 }
  };
  const plan = {
    primaryEntry: 'side', secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait',
    throwable: null
  };
  const sim = ENGINE.simulate(m3, plan, loadout, 'capture-kind-check', capRoster);
  check(sim.valid, 'capture mission simulation valid');
  check(sim.stats.success, 'capture mission succeeds with reference plan');
  check(sim.stats.hvt === 'captured', 'capture mission marks hvt captured');
  check(sim.events.some(e => e.kind === 'capture'), 'capture event emitted');
}

// 7. 共享军械库：拾取入库、阵亡遗失
{
  const meta = RUN.defaultMeta();
  check(meta.armory.includes('quietBell'), 'default armory seeded');
  const c = CHARS.generateCharacter(meta, { cls: 'scout' });
  meta.characters.push(c);
  meta.squadIds = [c.id];
  const run = RUN.createRun(meta, 7, [operative(c, 0)]);
  check(run.inventory.includes('quietBell'), 'run starts from persistent armory');

  run.pendingLoot = { choices: ['echoChamber'] };
  RUN.pickLoot(run, meta, 'echoChamber');
  check(meta.armory.includes('echoChamber'), 'loot enters persistent armory');
  check(run.inventory.includes('echoChamber'), 'loot enters run inventory');

  run.squad[c.id].special = 'quietBell';
  const oldRandom = Math.random;
  Math.random = () => 0.99;
  const sim = {
    planSummary: [],
    stats: {
      success: false, grade: 'F', specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      operatorStates: [{ id: c.id, callsign: 'T-1', role: c.role, status: 'kia', shots: 0, hits: 0 }]
    }
  };
  RUN.applyMissionResult(run, run.layers[0][0], sim, meta);
  Math.random = oldRandom;
  check(!meta.armory.includes('quietBell'), 'kia can permanently lose an armory item');
  check(meta.armory.includes('echoChamber'), 'other armory items are preserved');
}

// 8. Boss 胜利后仍可领取战利品
{
  const meta = RUN.defaultMeta();
  const c = CHARS.generateCharacter(meta, { cls: 'assaulter' });
  meta.characters.push(c);
  meta.squadIds = [c.id];
  const run = RUN.createRun(meta, 8, [operative(c, 0)]);
  const boss = run.layers[5][0];
  const sim = {
    planSummary: [],
    stats: {
      success: true, grade: 'S', specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      operatorStates: [{ id: c.id, callsign: 'T-1', role: c.role, status: 'ok', shots: 20, hits: 8 }]
    }
  };
  RUN.applyMissionResult(run, boss, sim, meta);
  check(run.status === 'won', 'boss success wins the run');
  check(!!run.pendingLoot, 'boss loot survives run completion');
}

// 9. 精英角色池：10% 批次判定、固定设计、唯一性
{
  const elite = {
    id: 'test_elite',
    name: '测试精英',
    codename: '金冠',
    cls: 'gunner',
    portrait: 2,
    hue: 48,
    stats: { aim: 70, mobility: 45, endurance: 70, tech: 30, will: 60 },
    traits: ['steadyHand', 'nightEye'],
    skill: {
      id: 'crossFire', name: '精英交叉压制', short: '测试精英技能',
      effect: 'suppression', timing: 'combat', power: 0.12, duration: 3,
      quality: 'containment'
    }
  };
  const originalPool = CHARS.ELITE_POOL.splice(0, CHARS.ELITE_POOL.length, elite);
  const oldRandom = Math.random;
  Math.random = () => 0;
  try {
    const meta = RUN.defaultMeta();
    meta.initialRecruitDone = true;
    Math.random = () => 0.10;
    check(!CHARS.makeBatch(meta, 'scout', 'normal').elite, 'Roll at 10% misses');
    Math.random = () => 0.0999;
    const batch = CHARS.makeBatch(meta, 'scout', 'normal');
    check(batch.elite === true, 'Roll just below 10% produces an elite batch');
    Math.random = () => 0;
    check(batch.cls === 'gunner', 'elite class becomes the batch class');
    const ec = batch.candidates[0];
    check(ec.elite === true && ec.eliteId === 'test_elite', 'elite candidate keeps fixed identity');
    check(ec.name === '测试精英' && ec.codename === '金冠', 'elite name is fixed');
    check(ec.portrait === 2 && ec.hue === 48, 'elite portrait and hue are fixed');
    check(ec.stats.aim === 74, 'fixed stats plus fixed trait modifiers');
    check(ec.skill.name === '精英交叉压制' && ec.skill.quality === 'containment', 'elite skill is fixed');
    check(ec.skill.power === 0.12 && ec.skill.cost === 7, 'elite skill overrides power and uses containment cost');

    meta.recruitOffers.push(batch);
    const pendingBatch = CHARS.makeBatch(meta, 'scout', 'normal');
    check(pendingBatch.elite === false, 'pending elite is not offered twice');

    const claimed = RUN.claimRecruit(meta, batch.id, ec.id);
    check(!!claimed && meta.recruitedElites.includes('test_elite'), 'claiming records elite uniqueness');
    const afterBatch = CHARS.makeBatch(meta, 'scout', 'normal');
    check(afterBatch.elite === false, 'recruited elite never appears again');

    const meta2 = RUN.defaultMeta();
    meta2.initialRecruitDone = true;
    const initialBatch = CHARS.makeBatch(meta2, 'scout', 'initial');
    check(initialBatch.elite === false, 'initial batches keep their required class');

    const elite2 = Object.assign({}, elite, { id: 'test_elite_2', codename: '银冠' });
    CHARS.ELITE_POOL.push(elite2);
    /* 同一刷新 = 共享 reserved 的两批常规招募（狙击批不参与精英判定，步骤 4） */
    const meta3 = RUN.defaultMeta();
    const reserved = {};
    const b1 = CHARS.makeBatch(meta3, 'scout', 'normal', reserved);
    if (b1.eliteId) reserved[b1.eliteId] = true;
    const b2 = CHARS.makeBatch(meta3, 'gunner', 'normal', reserved);
    if (b2.eliteId) reserved[b2.eliteId] = true;
    const pair = [b1, b2];
    check(pair.filter(b => b.elite).length === 2, 'two elites can appear in one refresh');
    check(pair[0].eliteId !== pair[1].eliteId, 'same refresh never duplicates an elite');
  } finally {
    Math.random = oldRandom;
    CHARS.ELITE_POOL.splice(0, CHARS.ELITE_POOL.length, ...originalPool);
  }
}

// 白骑士：待招与已招存档、专属血量、被动技能，以及解雇后的唯一性
{
  const oldRandom = Math.random;
  Math.random = () => 0;
  try {
    const meta = RUN.defaultMeta();
    RUN.startInitialRecruitment(meta);
    const batch = meta.recruitOffers.find(b => b.eliteId === 'whiteKnight');
    check(!!batch && batch.cls === 'breacher', 'White Knight only replaces the initial breacher batch');
    if (batch) {
      const saved = RUN.normalizeMeta(JSON.parse(JSON.stringify(meta)));
      const candidate = saved.recruitOffers.find(b => b.id === batch.id).candidates[0];
      check(CHARS.portraitOf(candidate) === 'img/portrait_white_knight_px.png', 'old saves resolve White Knight portrait by elite ID');
      check(CHARS.portraitOf({ cls: 'breacher' }) !== CHARS.portraitOf(candidate), 'ordinary breachers keep their class portrait');
      check(candidate.name === 'White Knight' && candidate.codename === '白骑士', 'White Knight has fixed bilingual identity');
      check(CHARS.makeBatch(saved, 'breacher', 'normal').eliteId !== 'whiteKnight', 'pending White Knight cannot appear again');
      const knight = RUN.claimRecruit(saved, batch.id, candidate.id);
      check(knight === candidate && saved.squadIds.includes(knight.id), 'White Knight recruits into the regular deployed squad');
      check(saved.recruitedElites.includes('whiteKnight'), 'White Knight recruitment is recorded');
      check(knight.hpMax === 200 && DATA.operatorMaxHp(knight, 0) === 200 && DATA.operatorMaxHp(knight, 6) === 194,
        'White Knight has 200 healthy HP and loses 1 HP per old injury');
      const initialSkill = JSON.stringify(knight.skill);
      CHARS.grantXp(knight, 500);
      check(knight.hpMax === 200 && JSON.stringify(knight.skill) === initialSkill, 'leveling keeps fixed base HP and passive skill');
      knight.injury = 3;
      const reopened = RUN.normalizeMeta(JSON.parse(JSON.stringify(saved)));
      const persisted = CHARS.findCharacter(reopened, knight.id);
      check(persisted.eliteId === 'whiteKnight' && DATA.operatorMaxHp(persisted, persisted.injury) === 197,
        'roster save preserves elite identity and injury-adjusted HP');
      const passive = persisted.skill;
      check(passive.id === 'whiteKnightSacrifice' && passive.name === '舍己' && passive.timing === 'passive' &&
        passive.duration === 0 && passive.cost === 0 && CHARS.skillDurationText(passive) === '',
        'save keeps Sacrifice passive without charge or fixed duration');
      RUN.dismissCharacter(reopened, knight.id);
      check(CHARS.makeBatch(reopened, 'breacher', 'normal').eliteId !== 'whiteKnight', 'dismissed White Knight stays recruited');
    }
  } finally {
    Math.random = oldRandom;
  }
}

// 10. 三档难度：敌人强化、经验、补给与回收
{
  check(RUN.DIFFICULTIES.length === 3, 'three difficulties are defined');
  check(RUN.difficultyById('unknown').id === 'standard', 'unknown difficulty falls back to standard');

  const meta = RUN.defaultMeta();
  const c = CHARS.generateCharacter(meta, { cls: 'scout' });
  meta.characters.push(c);
  meta.squadIds = [c.id];
  const roster = [operative(c, 0)];
  const run = RUN.createRun(meta, 11, roster, 'standard');
  check(run.difficulty === 'standard', 'run records difficulty');
  const node = run.layers[0][0];

  const mStd = RUN.missionForNode(run, node);
  run.difficulty = 'high';
  const mHigh = RUN.missionForNode(run, node);
  run.difficulty = 'containment';
  const mCont = RUN.missionForNode(run, node);
  // 难度加成必须真实叠加到人数上：精英与最终节点此前被 min 截断，
  // 三档难度在战场上完全同质。
  check(mHigh.enemies.length > mStd.enemies.length, 'high adds enemies');
  check(mCont.enemies.length > mHigh.enemies.length, 'containment adds more enemies');
  check(mCont.enemies.length <= 8, 'enemy count respects room capacity cap');
  const alertStd = mStd.enemies.reduce((s, e) => s + e.alert, 0);
  const alertHigh = mHigh.enemies.reduce((s, e) => s + e.alert, 0);
  const alertCont = mCont.enemies.reduce((s, e) => s + e.alert, 0);
  check(alertHigh > alertStd && alertCont > alertHigh, 'difficulty raises enemy alert');
  check(mCont.intel.notes[0].indexOf('收容失效') >= 0, 'briefing notes difficulty');
  run.difficulty = 'standard';

  check(RUN.difficultyById('standard').recovery > RUN.difficultyById('containment').recovery, 'higher difficulty lowers gear recovery');
  check(RUN.difficultyById('containment').xp > RUN.difficultyById('standard').xp, 'higher difficulty grants more xp');

  // 经验倍率：同一战斗、同一档位节点
  function xpAfter(diffId) {
    const m = RUN.defaultMeta();
    const ch = CHARS.generateCharacter(m, { cls: 'scout' });
    m.characters.push(ch);
    m.squadIds = [ch.id];
    const r = RUN.createRun(m, 12, [operative(ch, 0)], diffId);
    const sim = {
      planSummary: [],
      stats: {
        success: true, grade: 'B', specialCosts: { pollution: {}, injury: {}, backlash: 0 },
        operatorStates: [{ id: ch.id, callsign: 'T-1', role: ch.role, status: 'ok', shots: 4, hits: 2 }]
      }
    };
    RUN.applyMissionResult(r, r.layers[0][0], sim, m);
    return ch.level * 100 + ch.xp;
  }
  check(xpAfter('containment') > xpAfter('standard'), 'containment grants more xp than standard');

  // 补给效率随难度下降
  function purifyLeft(diffId) {
    const m = RUN.defaultMeta();
    const ch = CHARS.generateCharacter(m, { cls: 'scout' });
    m.characters.push(ch);
    m.squadIds = [ch.id];
    const r = RUN.createRun(m, 13, [operative(ch, 0)], diffId);
    const supply = r.layers[2].find(n => n.kind === 'supply');
    r.squad[ch.id].pollution = 60;
    RUN.resolveSupport(r, supply, 'purify', m);
    return r.squad[ch.id].pollution;
  }
  const leftStd = purifyLeft('standard');
  const leftHigh = purifyLeft('high');
  const leftCont = purifyLeft('containment');
  check(leftHigh > leftStd && leftCont > leftHigh, 'supply purifies less on higher difficulty');
}

if (failures) {
  console.error('\n' + failures + ' failure(s)');
  process.exit(1);
}
console.log('char-test: all checks passed');
