/* 无头测试：v3.15.0 旧伤 / 污染跨行动链路
   三件事必须成立：
   1. 编成时角色档案里的旧伤/污染/状态能带进 run.squad 与引擎；
   2. 旧伤真的扣起始血量上限，且只扣一次；
   3. 每场行动结束全员休养（旧伤 −1 / 污染 −10），停职者能归队。
   这些是 v3.14.0 之前完全断掉的一条链，任何一环回退都应被这里拦住。 */
'use strict';

global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const ENGINE = require('../app/src/js/engine.js');

const DATA = global.CQB_DATA;
const DIFF = 'standard';

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function makeMeta() {
  const meta = RUN.defaultMeta();
  meta.characters = DATA.SQUAD.map((o, i) => ({
    id: o.id,
    name: o.name,
    codename: o.codename || o.role,
    role: o.role,
    cls: o.cls,
    weapon: o.weapon,
    level: 1,
    hpMax: o.hpMax || 10,
    acc: o.acc || 0.6,
    exposure: o.exposure || 1,
    traits: [],
    skill: o.skill || null,
    injury: 0,
    pollution: 0,
    status: 'ok'
  }));
  meta.squadIds = meta.characters.map(c => c.id);
  return meta;
}

function makeRoster(meta) {
  return meta.characters.map((c, i) => Object.assign({}, c, { callsign: 'BR-04-' + (i + 1) }));
}

console.log('== 1. 编成继承 ==');
{
  const meta = makeMeta();
  meta.characters[0].injury = 3;
  meta.characters[0].pollution = 42;
  meta.characters[1].status = 'wia';
  meta.characters[1].pollution = 100;
  const roster = makeRoster(meta);
  const run = RUN.createRun(meta, 1, roster, DIFF);
  check('旧伤带入 run.squad', run.squad.A1.injury === 3, 'got ' + run.squad.A1.injury);
  check('污染带入 run.squad', run.squad.A1.pollution === 42, 'got ' + run.squad.A1.pollution);
  check('停职状态带入', run.squad.A2.status === 'wia', 'got ' + run.squad.A2.status);
  check('正常角色仍是 ok', run.squad.A3.status === 'ok');
}

console.log('\n== 2. 旧伤扣起始血量（且只扣一次） ==');
{
  const meta = makeMeta();
  const clean = makeRoster(meta);
  const hurtMeta = makeMeta();
  hurtMeta.characters[0].injury = 3;
  const hurt = makeRoster(hurtMeta);

  function startHp(roster, seed) {
    const m = RUN.createRun(RUN.defaultMeta(), seed, roster, DIFF);
    const node = m.layers[0][0];
    const mission = RUN.missionForNode(m, node);
    const deploy = RUN.deployRoster(roster, m);
    const auto = RUN.autoLoadout(mission, 'stealth', deploy);
    const plan = RUN.autoPlan(mission, 'stealth', auto.loadout, deploy);
    const sim = ENGINE.simulate(mission, plan.plan, auto.loadout, seed, deploy, {
      specials: RUN.effectsFor(m), squad: m.squad, alert: 0
    });
    const st = sim.stats.operatorStates.filter(o => o.id === 'A1')[0];
    return st ? st.hpMax : null;
  }

  const base = startHp(clean, 'wound-clean');
  const wounded = startHp(hurt, 'wound-hurt');
  check('满血开局 hpMax 正常', base >= 9 && base <= 11, 'got ' + base);
  check('旧伤 3 点 → 上限 −3', wounded === base - 3, base + ' → ' + wounded);

  const m2 = RUN.createRun(RUN.defaultMeta(), 'wound-cap', clean, DIFF);
  check('run 层也按同口径扣', m2.squad.A1.injury === 0);
}

console.log('\n== 3. 战后休养 ==');
{
  const meta = makeMeta();
  meta.characters[0].injury = 3;
  meta.characters[0].pollution = 50;
  meta.characters[1].injury = 2;
  meta.characters[1].pollution = 100;
  meta.characters[1].status = 'wia';
  meta.characters.push({
    id: 'C5', name: '备用', codename: '替补', role: '尖兵', cls: 'scout',
    weapon: '步枪', level: 1, hpMax: 10, acc: 0.6, exposure: 1,
    traits: [], skill: null, injury: 2, pollution: 90, status: 'ok'
  });
  meta.squadIds = ['A1', 'A2', 'A3', 'A4'];
  const roster = makeRoster(meta).filter(o => meta.squadIds.indexOf(o.id) >= 0);
  const run = RUN.createRun(meta, 5, roster, DIFF);
  const node = run.layers[0][0];
  const m = RUN.missionForNode(run, node);
  const deploy = RUN.deployRoster(roster, run);
  const auto = RUN.autoLoadout(m, 'stealth', deploy);
  const plan = RUN.autoPlan(m, 'stealth', auto.loadout, deploy);
  const sim = ENGINE.simulate(m, plan.plan, auto.loadout, 'rest-seed', deploy, {
    specials: RUN.effectsFor(run), squad: run.squad, alert: 0
  });
  check('休养用推演有效', !!sim.valid);

  /* 让所有人满血收场：本局不额外加旧伤，只看休养那一档 */
  const states = sim.stats.operatorStates.map(o => Object.assign({}, o, {
    status: 'ok', hp: o.hpMax, hpLost: 0
  }));
  sim.stats = Object.assign({}, sim.stats, {
    success: true,
    operatorStates: states,
    specialCosts: { pollution: {}, injury: {}, backlash: 0 },
    containedKinds: []
  });

  RUN.applyMissionResult(run, node, sim, meta);

  check('出击者旧伤 3 → 2', meta.characters[0].injury === 2, 'got ' + meta.characters[0].injury);
  check('出击者污染 50 → 40', meta.characters[0].pollution === 40, 'got ' + meta.characters[0].pollution);
  check('run.squad 同步旧伤', run.squad.A1.injury === 2, 'got ' + run.squad.A1.injury);
  check('停职者污染 100 → 90', meta.characters[1].pollution === 90, 'got ' + meta.characters[1].pollution);
  check('停职者归队', meta.characters[1].status === 'ok', 'got ' + meta.characters[1].status);
  check('未出击者同样休养', meta.characters[4].injury === 1 && meta.characters[4].pollution === 80,
    meta.characters[4] ? (meta.characters[4].injury + '/' + meta.characters[4].pollution) : 'missing');
  check('downed 不残留到档案', meta.characters.every(c => c.status !== 'downed'));
}

console.log('\n== 4. 重伤仍然留下代价 ==');
{
  const meta = makeMeta();
  meta.characters[0].injury = 0;
  const roster = makeRoster(meta);
  const run = RUN.createRun(meta, 9, roster, DIFF);
  const node = run.layers[0][0];
  const sim = {
    stats: {
      success: true,
      operatorStates: [{
        id: 'A1', callsign: 'BR-04-1', status: 'downed',
        hp: 0, hpMax: 10, hpLost: 10
      }],
      specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      containedKinds: []
    }
  };
  RUN.applyMissionResult(run, node, sim, meta);
  check('倒地 → 旧伤 +3 再 −1 = 2', meta.characters[0].injury === 2, 'got ' + meta.characters[0].injury);
  check('倒地结算后状态归位', meta.characters[0].status === 'ok', 'got ' + meta.characters[0].status);
}

console.log('\n== 5. 旧伤上限 ==');
{
  const meta = makeMeta();
  meta.characters[0].injury = 6;
  const roster = makeRoster(meta);
  const run = RUN.createRun(meta, 11, roster, DIFF);
  check('旧伤不超过 6', run.squad.A1.injury === 6);
  const m = RUN.missionForNode(run, run.layers[0][0]);
  const deploy = RUN.deployRoster(roster, run);
  const auto = RUN.autoLoadout(m, 'stealth', deploy);
  const plan = RUN.autoPlan(m, 'stealth', auto.loadout, deploy);
  const sim = ENGINE.simulate(m, plan.plan, auto.loadout, 'wound-max', deploy, {
    specials: RUN.effectsFor(run), squad: run.squad, alert: 0
  });
  const st = sim.stats.operatorStates.filter(o => o.id === 'A1')[0];
  check('6 点旧伤仍有 6 点起始血（下限保护）', st.hpMax === 6, 'got ' + (st && st.hpMax));
}

console.log('\n' + (failures ? 'FAILED: ' + failures : '全部通过'));
process.exit(failures ? 1 : 0);
