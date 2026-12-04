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
  check('普通队员基础上限固定 100', base === 100, 'got ' + base);
  check('旧伤 3 点 → 上限 −30', wounded === base - 30, base + ' → ' + wounded);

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
  check('6 点旧伤仍有 60 点起始血（下限保护）', st.hpMax === 60, 'got ' + (st && st.hpMax));
}

console.log('\n== 6. 结算显示实际下局上限，且重新载入后保留 ==');
{
  const saved = new Map();
  global.localStorage = { setItem: (key, value) => saved.set(key, value), getItem: key => saved.get(key) };
  for (const [initial, elite, base, after, reduction] of [[0, false, 100, 2, 20], [6, false, 100, 5, 40], [6, true, 9, 5, 3]]) {
    const meta = makeMeta();
    Object.assign(meta.characters[0], { cls: 'scout', injury: initial, elite, hpMax: base });
    const run = RUN.createRun(meta, 12, [meta.characters[0]], DIFF, { single: true });
    const hpMax = DATA.operatorMaxHp(meta.characters[0], initial);
    const rec = RUN.applyMissionResult(run, run.node, { stats: {
      operatorStates: [{ id: 'A1', callsign: 'BR-04-1', status: 'downed', hp: 0, hpMax, hpLost: hpMax }]
    } }, meta);
    RUN.saveMeta(meta);
    const loaded = RUN.loadMeta();
    const next = RUN.createRun(loaded, 13, [loaded.characters[0]], DIFF, { single: true });
    check('下局载入保留休养后的旧伤 ' + after, next.squad.A1.injury === after);
    check('结算旧伤和扣血与下局一致', rec.notes.some(n => n.includes('旧伤 ' + after + '/6') && n.includes('下局上限扣减 ' + reduction + ' 点')), rec.notes.join(' '));
    check('扣减采用下限保护', DATA.operatorMaxHp(loaded.characters[0], next.squad.A1.injury) === base - reduction);
  }
  delete global.localStorage;
}

console.log('\n== 7. 阵亡优先于装备代价 ==');
{
  const meta = makeMeta();
  meta.characters = meta.characters.slice(0, 1);
  meta.squadIds = ['A1'];
  meta.characters[0].pollution = 85;
  const run = RUN.createRun(meta, 14, meta.characters, DIFF, { single: true });
  const rec = RUN.applyMissionResult(run, run.node, { stats: {
    operatorStates: [{ id: 'A1', status: 'kia', callsign: 'BR-04-1' }],
    specialCosts: { pollution: { A1: 15 }, injury: { A1: 1 } }, reason: '任务时间耗尽'
  } }, meta);
  check('装备代价不会把阵亡改为停职', run.squad.A1.status === 'kia' && meta.characters.length === 0);
  check('全部阵亡仍按全队阵亡结算', run.result.reason === '全队阵亡，收容失败。');
  check('战报不会同时通告阵亡和停职', rec.notes.every(n => !n.includes('暂时失去部署资格')));
}

console.log('\n== 8. 全体出击队员停职时休整，活动存档保持同步 ==');
{
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const source = path.join(__dirname, '../app/src/js/app.js');
  const PREP = require('../app/src/js/preparation.js');
  const CHARS = require('../app/src/js/characters.js');
  const saved = new Map();
  const localStorage = { setItem: (key, value) => saved.set(key, value), getItem: key => saved.get(key) };
  global.localStorage = localStorage;
  const sandbox = { window: { CQB_DATA: DATA, CQBRun: RUN, CQBChars: CHARS }, localStorage };
  const code = fs.readFileSync(source, 'utf8').replace(/  init\(\);\s*\}\)\(\);\s*$/, '  globalThis.app = { state, restIfStuck, syncMetaFromRun, loadRun, prepMemberCard };\n})();');
  vm.runInNewContext(code, sandbox, { filename: source });
  const { state, restIfStuck, syncMetaFromRun, loadRun, prepMemberCard } = sandbox.app;
  const meta = makeMeta();
  const field = Object.assign(meta.characters[0], { cls: 'scout', injury: 4, pollution: 100, status: 'wia' });
  meta.characters = [field, { id: 'sniper', cls: 'sniper', injury: 0, pollution: 0, status: 'ok' }];
  meta.squadIds = [field.id];
  const run = RUN.createRun(meta, 15, [field], DIFF, { single: true });
  run.squad.A1.special = 'quietBell';
  check('场外狙击手不阻止休整', restIfStuck(meta, run));
  check('休整一次按原规则恢复角色', field.status === 'ok' && field.pollution === 80 && field.injury === 3);
  check('已休整的队员可以在当前行动参与整备', PREP.create(meta, run, 'wound-rest').selectedIds.includes(field.id));
  state.meta = RUN.loadMeta();
  state.run = loadRun();
  syncMetaFromRun(state.run);
  const loaded = state.meta.characters.find(c => c.id === field.id);
  check('重新载入行动不撤销休整', loaded && loaded.status === 'ok' && loaded.pollution === 80 && loaded.injury === 3);
  check('同步休整时保留已装配装备', state.run && state.run.squad.A1.special === 'quietBell');
  check('可出击时不会重复休整', !restIfStuck(state.meta, state.run));
  state.prepDraft = PREP.create(state.meta, state.run, 'wound-prep');
  state.run.squad.A1.injury = 4;
  check('整备队卡与引擎采用同一份活动旧伤', prepMemberCard(loaded).includes('生命 60 · 旧伤 4'));
  delete global.localStorage;
}

console.log('\n' + (failures ? 'FAILED: ' + failures : '全部通过'));
process.exit(failures ? 1 : 0);
