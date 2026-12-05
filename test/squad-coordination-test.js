'use strict';
const assert = require('node:assert/strict');
const { load } = require('../tools/audit/combat-diagnostic.cjs');
const { input } = require('../tools/audit/combat-baseline.cjs');

function setup(id = 'drydock') {
  const d = load();
  const f = input(id);
  const s = d.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, f.opts);
  assert(s.valid);
  const h = d.fixture();
  const [worker, victim] = h.ops;
  for (const [i, o] of h.ops.entries()) {
    Object.assign(o, { entered: true, outside: false, status: 'ok', entryId: worker.entryId,
      floor: worker.floor, x: 20 + i, y: 20, route: null, routeIdx: 0, busy: null, reloadT: 0,
      bodyT: 0, roundsInMag: 50, advanced: true });
  }
  for (const e of h.enemies) Object.assign(e, { status: 'down', hp: 0 });
  const sp = h.spOf(worker);
  sp.sight = sp.walkable = () => true;
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  sp.coverAt = () => 0;
  sp.coverSpots = () => [];
  sp.nearestFree = (x, y) => ({ x, y });
  return { d, h, worker, victim, sp };
}

{
  const { h, worker, victim } = setup('multi-1');
  Object.assign(victim, { status: 'downed', bleedOut: 30 });
  worker.stairTarget = worker.floor + 1;
  h.ops.slice(2).forEach(o => { o.entered = false; });
  h.decideCasualty();
  assert.equal(worker.stairTarget, null);
  assert.equal(worker.rescueT, 6, '同层无敌时先处理可救伤员');
  h.decideCasualty();
  assert.equal(worker.rescueT, 6, '决策拍不重置包扎');
  h.rescueTick(5.99);
  assert.equal(victim.status, 'downed');
  h.rescueTick(0.02);
  assert.equal(victim.status, 'ok');
  assert.equal(worker.busy, null);
  assert.equal(victim.treatBy, null);
}

{
  const { h, worker, victim } = setup();
  h.ops.slice(2).forEach(o => { o.entered = false; });
  worker.careerEffects = { revive: true };
  Object.assign(victim, { status: 'downed', bleedOut: 5.5 });
  h.decideCasualty();
  assert.equal(worker.rescueT, 5, '战地急救缩短包扎，并利用不足六秒的窗口');
  h.rescueTick(4.99);
  assert.equal(victim.status, 'downed');
  h.rescueTick(0.02);
  assert.equal(victim.status, 'ok');
}

{
  const { h, worker, victim, sp } = setup();
  h.ops.slice(2).forEach(o => { o.entered = false; });
  Object.assign(victim, { status: 'downed', bleedOut: 30, x: 28 });
  sp.findPath = () => [{ x: 20.4, y: 20 }];
  h.decideCasualty();
  assert(!victim.treatBy && !worker.route, '吸附回脚边的路径不得占用伤员');
  sp.findPath = () => null;
  h.decideCasualty();
  assert(!victim.treatBy, '无路时不得占用伤员');
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  victim.bleedOut = 6;
  h.decideCasualty();
  assert(!victim.treatBy, '失血窗口不足时回到普通行动');
  victim.bleedOut = 30;
  h.decideCasualty();
  assert.equal(victim.treatBy, worker.id);
  assert.equal(worker.routeReason, 'rescue');
  worker.route = null;
  h.rescueTick(0.02);
  assert.equal(victim.treatBy, null, '被打断的接近路线释放预约');
}

{
  const { h, worker, victim, sp } = setup();
  const target = h.enemies[0];
  h.ops.slice(2).forEach((o, i) => Object.assign(o, { x: 20 + i, y: 15, busy: i ? 'contain' : null }));
  h.commands.posture = 'balanced';
  Object.assign(victim, { status: 'downed', bleedOut: 30 });
  Object.assign(target, { x: 30, y: 20, status: 'active', hp: 60, hidden: false, stun: 0, suppressed: 0 });
  sp.coverSpots = () => [{ x: 20, y: 24 }];
  sp.coverAt = (_x, y) => y >= 24 ? 0.55 : 0;
  sp.findPath = (_x, _y, x, y) => y === 24 ? [{ x, y }] : null;
  h.decideCasualty();
  assert(!worker.dragging && !victim.treatBy, '伤员无可达路径时不穿墙拖救');
  worker.route = null;
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  h.decideCasualty();
  assert.equal(worker.dragging, victim.id);
  assert.equal(victim.y, 20, '下发拖救时伤员未瞬移');
  assert(h.rescueThreat(h.ops[2], target), '实际拖救触发同层队友掩护');
  h.advanceRoute(worker, 0.3);
  h.rescueTick(0.3);
  assert(victim.y > 20 && victim.y < 24.8, '伤员沿路径连续移动');
  for (let i = 0; i < 200 && worker.dragging; i++) {
    h.advanceRoute(worker, 0.02);
    h.rescueTick(0.02);
  }
  assert.equal(worker.rescueT, 6);
  assert.equal(victim.y, 24.8);
  worker.status = 'downed';
  h.rescueTick(0.02);
  assert.equal(victim.treatBy, null);
  assert.notEqual(victim.treatBy, worker.id);
}

{
  const { h, worker: mover, victim: cover, sp } = setup();
  const foe = h.enemies[0];
  Object.assign(foe, { x: 31, y: 20, status: 'active', hp: 60, hidden: false, stun: 0 });
  h.ops.slice(2).forEach(o => { o.entered = false; });
  Object.assign(cover, { x: 20, y: 16 });
  mover.acc = -1; // Make this a positioning opportunity rather than a high-chance shot.
  sp.coverSpots = () => [{ x: 24, y: 23 }];
  sp.coverAt = (x, y) => x >= 24 && y >= 23 ? 0.55 : 0;
  h.commands.posture = 'balanced';
  h.move(mover);
  assert.equal(mover.routeReason, 'advance');
  assert.equal(mover.boundCoverId, cover.id);
  assert.equal(cover.boundRole, 'cover');
  h.move(cover);
  assert(!cover.route, '掩护手保持有射界的位置');
  for (let i = 0; i < 12 && !(foe.suppressed > 0); i++) h.shoot(cover);
  assert(foe.suppressed > 0, '掩护火力实际压住威胁');
}

{
  const { h, worker, victim, sp } = setup();
  const foe = h.enemies[0];
  Object.assign(foe, { x: 31, y: 20, status: 'active', hp: 60, hidden: false, stun: 0 });
  h.ops.slice(2).forEach(o => { o.entered = false; });
  Object.assign(victim, { x: 23, y: 20 });
  h.commands.posture = 'cautious';
  h.move(worker);
  assert.equal(worker.routeReason, 'los', '门口射界被队友堵住时主动短横移');
  assert.notEqual(worker.route.at(-1).y, 20);

  worker.route = [{ x: 27, y: 20 }];
  worker.routeReason = 'push';
  worker.suppressed = 0.8;
  sp.coverSpots = () => [{ x: 19, y: 24 }];
  sp.coverAt = (_x, y) => y >= 24 ? 0.55 : 0;
  h.commands.retreat = true;
  h.move(worker);
  assert.equal(worker.routeReason, 'takeCover', '强压制下允许暂缓指令先躲进近处掩体');
  const route = worker.route;
  h.move(worker);
  assert.equal(worker.route, route, '撤离指令不取消自保的短路线');
  h.advanceRoute(worker, 1);
  worker.suppressed = 0;
  h.move(worker);
  assert.equal(worker.routeReason, 'retreat', '进掩体后接回撤离指令');
}

{
  const { h, worker, victim } = setup();
  const foe = h.enemies[0];
  const cover = h.ops[2];
  h.ops.slice(3).forEach(o => { o.entered = false; });
  Object.assign(foe, { x: 30, y: 20, status: 'active', hp: 60, hidden: false, stun: 0 });
  Object.assign(victim, { x: 26, y: 20, status: 'downed', bleedOut: 30 });
  Object.assign(cover, { x: 26, y: 17, hp: 1, fireCd: 0 });
  const space = h.spOf(worker);
  space.coverSpots = () => [{ x: 26, y: 24 }];
  space.coverAt = (_x, y) => y >= 24 ? 0.55 : 0;
  space.findPath = (_x, _y, x, y) => (x === victim.x && y === victim.y || y === 24 || y === 24.8) ? [{ x, y }] : null;
  for (const posture of ['cautious', 'assault']) {
    h.commands.posture = posture;
    h.decideCasualty();
    assert(!victim.treatBy, '潜行和强攻暂不接近仍暴露的伤员');
    worker.route = null;
  }
  h.commands.posture = 'balanced';
  h.decideCasualty();
  assert.equal(worker.routeReason, 'rescue');
  assert.equal(worker.boundCoverId, cover.id);
  assert(h.rescueThreat(cover, foe), '救援方针在接近期间即组织掩护');
}
console.log('PASS covered advance, blocked doorway, emergency cover and rescue postures');
