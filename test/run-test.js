/* 肉鸽行动层回归测试：路线、自动方案与异常装备代价 */
'use strict';

global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const ENGINE = require('../app/src/js/engine.js');

const DATA = global.CQB_DATA;
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

let failures = 0;
function check(cond, msg) {
  if (!cond) {
    failures++;
    console.error('FAIL:', msg);
  }
}

// 1. 路线结构：6 层，4 场战斗 + 2 次整备，终点为核心收容
for (let n = 0; n < 20; n++) {
  const run = RUN.createRun(RUN.defaultMeta(), n, roster);
  check(run.layers.length === 6, 'route has 6 layers');
  const kinds = run.layers.map(layer => layer.map(node => node.kind));
  check(kinds[0].length === 1 && kinds[5].length === 1, 'start and boss are single nodes');
  check(kinds[5][0] === 'boss', 'last node is boss');
  check(kinds[2].includes('supply') && kinds[2].includes('event'), 'layer 3 has supply and event');
  check(kinds[4].includes('supply') && kinds[4].includes('event'), 'layer 5 has supply and event');
  check(kinds[1].every(k => k === 'battle'), 'layer 2 battles');
  check(kinds[3].includes('elite'), 'layer 4 has elite');
}

// 2. 三档方针都能生成可执行方案
for (const posture of ['stealth', 'assault', 'rescue']) {
  const run = RUN.createRun(RUN.defaultMeta(), 1, roster);
  for (const node of run.layers[0]) {
    const m = RUN.missionForNode(run, node);
    const deploy = RUN.deployRoster(roster, run);
    const auto = RUN.autoLoadout(m, posture, deploy);
    const plan = RUN.autoPlan(m, posture, auto.loadout, deploy);
    const v = ENGINE.validatePlan(m, plan.plan, auto.loadout);
    check(v.ok, posture + ' auto plan valid on ' + node.id + (v.errors.length ? ': ' + v.errors.join('; ') : ''));
  }
}

// 3. 异常装备代价：污染、反噬与伤势
{
  const run = RUN.createRun(RUN.defaultMeta(), 2, roster);
  run.squad.A1.special = 'twinMirror';
  run.squad.A2.special = 'lagSand';
  run.squad.A3.special = 'namelessMouth';
  run.squad.A4.special = 'foldPage';
  const node = run.layers[0][0];
  const m = RUN.missionForNode(run, node);
  const deploy = RUN.deployRoster(roster, run);
  const auto = RUN.autoLoadout(m, 'stealth', deploy);
  const plan = RUN.autoPlan(m, 'stealth', auto.loadout, deploy);
  const sim = ENGINE.simulate(m, plan.plan, auto.loadout, 'special-cost', deploy, {
    specials: RUN.effectsFor(run), squad: run.squad, alert: 0
  });
  check(sim.valid, 'special-cost simulation valid');
  const costs = sim.stats.specialCosts;
  check(costs.pollution.A1 === 15, 'twin mirror pollution 15');
  check(costs.pollution.A2 === 10, 'lag sand pollution 10');
  check(costs.pollution.A3 === 20, 'nameless mouth pollution 20');
  check(costs.backlash === 1, 'fold page backlash 1');
}

// 4. 结算推进与战利品
{
  const run = RUN.createRun(RUN.defaultMeta(), 3, roster);
  const node = run.layers[0][0];
  const m = RUN.missionForNode(run, node);
  const deploy = RUN.deployRoster(roster, run);
  const auto = RUN.autoLoadout(m, 'rescue', deploy);
  const plan = RUN.autoPlan(m, 'rescue', auto.loadout, deploy);
  const sim = ENGINE.simulate(m, plan.plan, auto.loadout, 'settle', deploy, {
    specials: RUN.effectsFor(run), squad: run.squad, alert: 0
  });
  const rec = RUN.applyMissionResult(run, node, sim, RUN.defaultMeta());
  check(!!rec, 'mission result recorded');
  check(run.layer === 1, 'layer advances after mission');
  if (sim.stats.success) {
    check(!!run.pendingLoot && run.pendingLoot.choices.length === 3, 'success gives 3 loot choices');
  } else {
    check(!run.pendingLoot, 'failure gives no loot');
  }
}

// 5. 阶段五：新任务、新装备与特性敌人
{
  const fs = require('fs');
  const path = require('path');
  const ids = DATA.MISSIONS.map(m => m.id);
  check(ids.includes('drydock') && ids.includes('ward'), 'new missions exist');
  for (const id of ['drydock', 'ward']) {
    const m = DATA.MISSIONS.find(x => x.id === id);
    check(fs.existsSync(path.join(__dirname, '..', 'app/src/main/assets', m.scene)), id + ' scene art exists');
    for (const posture of ['stealth', 'assault', 'rescue']) {
      const run = RUN.createRun(RUN.defaultMeta(), 10, roster);
      const mn = RUN.missionForNode(run, Object.assign({}, run.layers[0][0], { missionId: id }));
      const deploy = RUN.deployRoster(roster, run);
      const auto = RUN.autoLoadout(mn, posture, deploy);
      const plan = RUN.autoPlan(mn, posture, auto.loadout, deploy);
      const v = ENGINE.validatePlan(mn, plan.plan, auto.loadout);
      check(v.ok, id + ' ' + posture + ' plan valid' + (v.errors.length ? ': ' + v.errors.join('; ') : ''));
    }
  }
  check(DATA.ARSENAL.gear.some(g => g.id === 'thermal'), 'thermal gear exists');
  check(DATA.ARSENAL.gear.some(g => g.id === 'breachShield'), 'breach shield exists');
  check(DATA.ARSENAL.throwables.some(t => t.id === 'emp'), 'emp throwable exists');
}

// 6. 特性敌人与电磁脉冲事件
{
  const genRun = RUN.createRun(RUN.defaultMeta(), 30, roster);
  function genMission(id, kind) {
    const node = {
      id: 'T-' + id, layer: 3, index: 0, kind: kind || 'battle', tier: 3,
      missionId: id, status: 'active', completed: false,
      mods: { enemyBonus: 0, alertBonus: 0, label: '测试', desc: '' }
    };
    return RUN.missionForNode(genRun, node);
  }
  const drydock = genMission('drydock');
  const deploy = roster.map(o => ({ id: o.id, callsign: o.callsign, role: o.role, weapon: o.weapon, acc: o.acc, exposure: o.exposure, cls: 'scout' }));
  const loadout = {
    breachTool: 'explosive', gear: { thermal: true, breachShield: true },
    throwables: { flash: 0, smoke: 0, frag: 0, emp: 1 }
  };
  const plan = {
    primaryEntry: 'main', secondaryEntry: null, formation: 'file',
    sniper: true, suppression: false, timing: 'wait',
    throwable: { type: 'emp', count: 1, depth: 'mid', timing: 'pre' }
  };
  let sawArmor = false, sawLurker = false, sawVolatile = false, sawEmp = false;
  for (let i = 0; i < 12; i++) {
    const sim = ENGINE.simulate(drydock, plan, loadout, 'trait-' + i, deploy);
    if (!sim.valid) continue;
    for (const e of sim.events) {
      if (e.kind === 'armorBreak') sawArmor = true;
      if (e.kind === 'lurkerReveal') sawLurker = true;
      if (e.kind === 'volatile') sawVolatile = true;
      if (e.kind === 'throwable' && e.type === 'emp' && e.delayed === false) sawEmp = true;
    }
  }
  check(sawArmor, 'armor break occurs');
  check(sawLurker, 'lurker reveal occurs');
  check(sawVolatile, 'volatile detonation occurs');
  check(sawEmp, 'emp reports no escape delay outside escape missions');

  const whitenoise = genMission('whitenoise', 'boss');
  const wPlan = {
    primaryEntry: 'side', secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait',
    throwable: { type: 'emp', count: 1, depth: 'far', timing: 'pre' }
  };
  const wSim = ENGINE.simulate(whitenoise, wPlan, Object.assign({}, loadout, { breachTool: 'pick' }), 'emp-escape', deploy);
  check(wSim.valid, 'whitenoise emp plan valid');
  check(wSim.events.some(e => e.kind === 'throwable' && e.type === 'emp' && e.delayed === true), 'emp delays escape timer when escape exists');
}

// 7. 随机事件库
{
  check(RUN.EVENT_LIBRARY.length >= 6, 'event library has at least 6 events');
  const seen = new Set(RUN.EVENT_LIBRARY.map(e => e.id));
  check(seen.size === RUN.EVENT_LIBRARY.length, 'event ids unique');
  for (const ev of RUN.EVENT_LIBRARY) {
    for (const option of ev.options) {
      const run = RUN.createRun(RUN.defaultMeta(), 20, roster);
      const meta = RUN.defaultMeta();
      meta.intel = 0;
      const node = { id: 'EVT', layer: 2, kind: 'event', eventId: ev.id, completed: false };
      const before = meta.intel;
      const text = RUN.resolveSupport(run, node, option.id, meta);
      check(typeof text === 'string' && text.length > 0, ev.id + '/' + option.id + ' resolves');
      check(node.completed === true, ev.id + '/' + option.id + ' completes node');
      check(meta.intel >= before, ev.id + '/' + option.id + ' never loses intel');
    }
  }
  const run = RUN.createRun(RUN.defaultMeta(), 21, roster);
  const eventNodes = [];
  run.layers.forEach(layer => layer.forEach(n => { if (n.kind === 'event') eventNodes.push(n); }));
  check(eventNodes.length === 2, 'two event nodes per run');
  check(eventNodes.every(n => !!n.eventId), 'event nodes carry event ids');
  check(eventNodes[0].eventId !== eventNodes[1].eventId, 'two event nodes use different events');
  const battleIds = [];
  run.layers.forEach(layer => layer.forEach(n => {
    if (n.kind === 'battle' || n.kind === 'elite') battleIds.push(n.missionId);
  }));
  check(battleIds.indexOf('whitenoise') < 0, 'boss mission does not appear as a normal battle');
  check(battleIds.indexOf('ward') >= 0 && battleIds.indexOf('drydock') >= 0, 'new missions appear in battle layers');
}

// 8. 固定中庭与程序化布防
{
  const area = DATA.AREA;
  check(!!area, 'shared area exists');
  for (const m of DATA.MISSIONS) {
    check(m.scene === area.scene, m.id + ' uses shared scene');
    check(m.location === area.location, m.id + ' uses shared location');
    check(!m.layout && !m.entries && !m.enemies, m.id + ' ships without fixed layout');
  }

  const run = RUN.createRun(RUN.defaultMeta(), 40, roster);
  const node = run.layers[0][0];
  const a = RUN.missionForNode(run, node);
  const b = RUN.missionForNode(run, node);
  check(JSON.stringify(a.layout) === JSON.stringify(b.layout), 'layout is deterministic per node');
  check(JSON.stringify(a.enemies) === JSON.stringify(b.enemies), 'enemies are deterministic per node');
  check(JSON.stringify(a.entries) === JSON.stringify(area.entries), 'entries are fixed');

  const room = area.room;
  const covers = a.layout.covers;
  check(covers.length >= 4, 'generates at least 4 covers');
  for (const c of covers) {
    check(c.x >= room.x && c.y >= room.y && c.x + c.w <= room.x + room.w && c.y + c.h <= room.y + room.h,
      'cover inside room');
    for (const e of a.entries) {
      check(RUN.pointRectDist(e.x, e.y, c) >= 3.5, 'cover clear of entry ' + e.id);
    }
    for (const w of area.walls) {
      check(!RUN.rectOverlap(c, w, 0.5), 'cover clear of wall');
    }
  }
  for (let i = 0; i < covers.length; i++) {
    for (let j = i + 1; j < covers.length; j++) {
      check(!RUN.rectOverlap(covers[i], covers[j], 0.5), 'covers do not overlap');
    }
  }

  const objective = a.hostage || a.hvt || a.case || null;
  if (objective) {
    check(RUN.pointRectDist(objective.x, objective.y, covers[0]) >= 3.4, 'objective clear of covers');
  }
  check(a.enemies.length === a.intel.armedMin && a.enemies.length === a.intel.armedMax,
    'intel count matches generated enemies');
  check(a.enemies.length >= 3 && a.enemies.length <= 7, 'enemy count bounded');
  for (const e of a.enemies) {
    check(e.x >= room.x && e.y >= room.y && e.x <= room.x + room.w && e.y <= room.y + room.h,
      'enemy inside room');
    for (const w of area.walls) {
      check(RUN.pointRectDist(e.x, e.y, w) > 2, 'enemy clear of wall');
    }
    for (const c of covers) {
      check(RUN.pointRectDist(e.x, e.y, c) > 1.2, 'enemy not inside cover');
    }
  }

  const rescue = RUN.missionForNode(run, { id: 'R', layer: 1, index: 0, kind: 'battle', tier: 1,
    missionId: 'belfry', mods: { enemyBonus: 0, alertBonus: 0, label: 'T', desc: 'T' } });
  check(!!rescue.hostage && rescue.enemies.some(e => e.behavior === 'guard'), 'rescue has hostage and guard');

  const clear = RUN.missionForNode(run, { id: 'C', layer: 1, index: 0, kind: 'battle', tier: 1,
    missionId: 'tinhouse', mods: { enemyBonus: 0, alertBonus: 0, label: 'T', desc: 'T' } });
  check(!!clear.case, 'clear mission has sample case');
  check(clear.escape && clear.enemies.some(e => e.id === clear.escape.carrier && e.behavior === 'escape'),
    'clear mission has escape carrier');

  const capture = RUN.missionForNode(run, { id: 'P', layer: 3, index: 0, kind: 'battle', tier: 2,
    missionId: 'whitenoise', mods: { enemyBonus: 0, alertBonus: 0, label: 'T', desc: 'T' } });
  check(!!capture.hvt, 'capture mission has hvt');

  const purge = RUN.missionForNode(run, { id: 'G', layer: 3, index: 0, kind: 'battle', tier: 2,
    missionId: 'drydock', mods: { enemyBonus: 0, alertBonus: 0, label: 'T', desc: 'T' } });
  check(!purge.hostage && !purge.hvt && !purge.case, 'purge mission has no objective actor');

  const otherRun = RUN.createRun(RUN.defaultMeta(), 41, roster);
  const otherNode = otherRun.layers[1][0];
  const c = RUN.missionForNode(otherRun, otherNode);
  check(JSON.stringify(a.layout.covers) !== JSON.stringify(c.layout.covers), 'different nodes roll different cover layouts');
}

if (failures) {
  console.error('\n' + failures + ' failure(s)');
  process.exit(1);
}
console.log('run-test: all checks passed');
