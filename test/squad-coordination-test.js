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
  h.move(worker);
  assert.equal(worker.stairTarget, null);
  assert.equal(worker.rescueT, 6, '同层无敌时先处理可救伤员');
  h.move(worker);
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
  worker.careerEffects = { revive: true };
  Object.assign(victim, { status: 'downed', bleedOut: 5.5 });
  h.move(worker);
  assert.equal(worker.rescueT, 5, '战地急救缩短包扎，并利用不足六秒的窗口');
  h.rescueTick(4.99);
  assert.equal(victim.status, 'downed');
  h.rescueTick(0.02);
  assert.equal(victim.status, 'ok');
}

{
  const { h, worker, victim, sp } = setup();
  Object.assign(victim, { status: 'downed', bleedOut: 30, x: 28 });
  sp.findPath = () => [{ x: 20.4, y: 20 }];
  h.move(worker);
  assert(!victim.treatBy && !worker.route, '吸附回脚边的路径不得占用伤员');
  sp.findPath = () => null;
  h.move(worker);
  assert(!victim.treatBy, '无路时不得占用伤员');
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  victim.bleedOut = 6;
  h.move(worker);
  assert(!victim.treatBy, '失血窗口不足时回到普通行动');
  victim.bleedOut = 30;
  h.move(worker);
  assert.equal(victim.treatBy, worker.id);
  assert.equal(worker.routeReason, 'rescue');
  worker.route = null;
  h.rescueTick(0.02);
  assert.equal(victim.treatBy, null, '被打断的接近路线释放预约');
}

{
  const { h, worker, victim, sp } = setup();
  const target = h.enemies[0];
  Object.assign(victim, { status: 'downed', bleedOut: 30 });
  Object.assign(target, { x: 30, y: 20, status: 'active', hp: 60, hidden: false, stun: 0, suppressed: 0 });
  sp.coverSpots = () => [{ x: 20, y: 24 }];
  sp.coverAt = (_x, y) => y >= 24 ? 0.55 : 0;
  sp.findPath = (_x, _y, x, y) => y > 24 ? null : [{ x, y }];
  h.move(worker);
  assert(!worker.dragging && !victim.treatBy, '伤员无可达路径时不穿墙拖救');
  worker.route = null;
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  h.move(worker);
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
  assert(!h.rescueThreat(h.ops[2], target));
}

{
  const { d, h, worker, victim: mover } = setup();
  const [target, ...others] = h.enemies;
  for (const [i,e] of h.enemies.entries()) {
    Object.assign(e, { x: 31 + i * 2, y: 20, status: 'active', hp: 60, hidden: false, stun: 0 });
  }
  assert(others.length >= 3);
  h.commands.posture = 'balanced';
  h.commands.focusId = target.id;
  h.beat(1);
  mover.route = [{ x: 25, y: 20 }];
  mover.routeReason = 'advance';
  h.move(worker);
  assert.equal(worker.boundRole, 'cover', '推进组已有路线时留一名队员掩护');
  for (let i = 0; i < 12 && !(target.suppressed > 0); i++) h.shoot(worker);
  assert(target.suppressed > 0, '掩护组开火实际增加压制');
  d.clear();
  mover.reloadT = 1;
  worker.boundRole = null;
  h.move(worker);
  assert(!d.records.some(r => r.reason === 'bounding_cover'), '推进组换弹且无人推进时不空等');
}
console.log('PASS rescue reachability, bleed budget, continuous drag, interruption, and bounding suppression');
