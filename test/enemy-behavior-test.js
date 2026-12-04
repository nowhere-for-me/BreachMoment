'use strict';
const assert = require('node:assert/strict');
const { load } = require('../tools/audit/combat-diagnostic.cjs');
const { input } = require('../tools/audit/combat-baseline.cjs');

function scene(id = 'drydock', configure = () => {}) {
  const d = load();
  const f = input(id);
  configure(f);
  Object.assign(f.opts.difficulty, { reinforce: 1, reinforceRound: 5 });
  const sim = d.engine.simulate(f.mission, f.plan, f.loadout, f.seed, f.roster, f.opts);
  assert(sim.valid);
  const h = d.fixture();
  const [en, mate] = h.enemies;
  const [foe, unseen] = h.ops;
  for (const e of h.enemies) {
    Object.assign(e, { status: 'down', hp: 0, hidden: false, behavior: null, ambush: false,
      patrol: null, route: null, stairTarget: null, sense: null, weapon: 'rifle', traits: [], _role: null });
  }
  for (const o of h.ops) Object.assign(o, { status: 'ok', entered: false, outside: false, floor: 0 });
  function place(e, state = {}) {
    Object.assign(e, { status: 'active', hp: 10, hpMax: 10, floor: 0, x: 30, y: 20,
      faceShow: 0, facing: 0, stun: 0, suppressed: 0, hesitated: false }, state);
  }
  place(en);
  Object.assign(foe, { entered: true, x: 43, y: 20 });
  const sp = h.spOf(en);
  sp.sight = sp.walkable = () => true;
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  sp.coverAt = () => 0;
  sp.coverSpots = () => [];
  sp.nearestFree = (x, y) => ({ x, y });
  h.setElapsed(10);
  h.setRng(() => 0);
  function move(e = en, round = 3) {
    d.clear();
    h.enemyStep(e, round);
    return d.records.find(r => r.kind === 'route-accepted' && r.side === 'enemy');
  }
  return { d, h, en, mate, foe, unseen, sp, place, move };
}

function end(move) { return move.path.at(-1); }

{
  const { en, foe, sp, move } = scene();
  const neutral = { x: 29, y: 25 }, better = { x: 34, y: 24 };
  en.suppressed = 0.8;
  foe.x = 49;
  sp.coverSpots = () => [neutral, better];
  sp.coverAt = (x, y) => x === better.x && y === better.y ? 0.3 : 0;
  sp.sight = (x, y) => x !== neutral.x || y !== neutral.y;
  const evasive = move();
  assert.equal(evasive.reason, 'break', '受压且暴露时先脱离压制');
  assert.deepEqual(end(evasive), better);
}

{
  const { en, foe, sp, move } = scene();
  const equalCover = { x: 30, y: 24 };
  sp.coverSpots = () => [equalCover];
  sp.coverAt = () => 0.3;
  foe.x = en.x + 12;
  assert.equal(move(), undefined, '射程合适且掩体相当时留在可交火位置');
}

{
  const { en, foe, unseen, sp, move } = scene();
  foe.x = 49;
  Object.assign(unseen, { entered: true, x: 40, y: 32 });
  sp.sight = (_x, _y, fx, fy) => fx !== unseen.x || fy !== unseen.y;
  const contactSide = { x: 37, y: 22 }, behindWall = { x: 32, y: 29 }, farther = { x: 29, y: 21 };
  sp.coverSpots = () => [farther, behindWall, contactSide];
  sp.coverAt = (x, y) => x === contactSide.x && y === contactSide.y ? 0.3 : 0.6;
  const firstSight = sp.sight;
  sp.sight = (x, y, fx, fy) => firstSight(x, y, fx, fy) && (x !== behindWall.x || y !== behindWall.y);
  const first = move();
  assert.equal(first.reason, 'reinforce');
  assert.deepEqual(end(first), contactSide);
  Object.assign(unseen, { x: 40, y: 35 });
  Object.assign(en, { route: null, reinforced: 0 });
  assert.deepEqual(end(move()), contactSide, '增援落点不受隔墙队员移动影响');
}

{
  const { en, foe, sp, move } = scene();
  const backward = { x: 24, y: 20 }, poor = { x: 24, y: 22 }, sideways = { x: 30, y: 24 };
  en.hp = 3;
  foe.x = 45;
  sp.coverSpots = () => [sideways, poor, backward];
  sp.coverAt = (x, y) => x === poor.x && y === poor.y ? 0 : 0.4;
  sp.sight = (x, y) => x === en.x && y === en.y;
  const first = move(undefined, 7);
  assert.equal(first.reason, 'rout');
  assert.deepEqual(end(first), backward, '溃退有距离收益且保留掩护');
  en.route = null;
  sp.findPath = (_x, _y, _tx, _ty) => [sideways];
  assert.equal(move(undefined, 7)?.reason === 'rout', false, '吸附后的落点无收益时拒绝溃退');
  assert.equal(en.routs, 1, '拒绝的路线不消耗机会');
  en.route = null;
  sp.findPath = (_x, _y, x, y) => [{ x, y }];
  assert.equal(move(undefined, 7).reason, 'rout');
  en.route = null;
  for (let i = 0; i < 10; i++) assert.notEqual(move(undefined, 7)?.reason, 'rout');
  assert.equal(en.routs, 2, '同一敌人溃退次数有上限');
}

{
  const { en, foe, sp, move } = scene();
  foe.x = 35.5;
  sp.coverAt = () => 0.3;
  assert.equal(move(undefined, 7).reason, 'reposition', '远程敌人被贴近时拉开距离');
  en.route = null;
  assert.equal(move(undefined, 7).reason, 'reposition');
  en.route = null;
  assert.equal(move(undefined, 7), undefined, '远程敌人用完后撤机会后继续接敌');
  foe.x = 34;
  Object.assign(en, { traits: ['armor'], _role: null, hp: 3, backsteps: 0 });
  assert.equal(move(undefined, 7), undefined, '甲壳受伤时依然守住近距离');
  foe.x = 45;
  Object.assign(en, { traits: ['volatile'], _role: null });
  sp.coverSpots = () => [{ x: 24, y: 20 }];
  assert.equal(move(undefined, 7).reason, 'advance', '濒死自爆异常仍接近');
}

{
  const { h, en, mate, foe, place, sp, move } = scene();
  place(mate, { x: 38, y: 24, faceShow: Math.PI });
  h.setAiCfg({ flankGate: 1 });
  sp.nearestFree = (x, y) => ({ x, y });
  assert.notEqual(move(undefined, 7)?.reason, 'flank', '只有邻近但看不见目标的队友时不发起协同');
  en.route = null;
  mate.faceShow = Math.atan2(foe.y - mate.y, foe.x - mate.x);
  assert.equal(move(undefined, 7)?.reason, 'flank', '队友可见同一目标时发起协同');
}

{
  const { h, en, mate, foe, place, move } = scene();
  const flanker = h.enemies[2];
  assert(flanker);
  place(mate, { x: 39, y: 20 });
  place(flanker, { x: 43, y: 30, flankAt: 9, flankTarget: 'other-contact', faceShow: -Math.PI / 2 });
  h.setAiCfg({ flankGate: 1, pincer: true });
  assert.equal(move(undefined, 7).reason, 'flank', '别处的历史包抄不能当成本目标的夹击');
  en.route = null;
  flanker.flankTarget = foe.id;
  assert.equal(move(undefined, 7).reason, 'pincer', '同一接触点的近期侧翼可以配对');
}

for (const reason of ['flank', 'pincer']) {
  const { h, en, foe, move, sp } = scene();
  foe.entered = false;
  en.routeReason = reason;
  en.route = [{ x: 31, y: 20 }];
  en.routeIdx = 0;
  en.routeSpeed = 10;
  h.hearNoise(43, 20, 0, 40, true);
  h.setElapsed(10.2);
  h.tickReports();
  assert.equal(en.sense?.known ?? null, null, '进行中的协同路线避免因通报改线');
  h.advanceRoute(en, 2);
  assert.equal(en.route, null);
  h.hearNoise(43, 20, 0, 40, true);
  h.tickReports();
  assert.equal(en.sense?.known ?? null, null, '同层枪声保留传播延迟');
  h.setElapsed(10.4);
  h.tickReports();
  assert.notEqual(Math.hypot(en.sense.known.x - 43, en.sense.known.y - 20), 0, '通报只能提供带偏差的位置');
  const reported = en.sense.known;
  Object.assign(foe, { entered: true, x: 50 });
  sp.sight = () => false;
  const search = move();
  assert.equal(search.reason, 'alert');
  assert.deepEqual(end(search), { x: reported.x, y: reported.y }, '失去视线后只查已知点');
  en.route = null;
  h.setElapsed(17);
  assert.equal(move(), undefined, '过期的二手情报不再触发搜索');
}

{
  const { h, en, foe, sp, move } = scene();
  h.hearNoise(28, 26, 0, 40, false);
  h.setElapsed(10.1);
  move();
  assert.equal(en.sense.known.x, foe.x);
  assert.equal(en.sense.known.y, foe.y);
  h.setElapsed(10.14);
  h.tickReports();
  assert.equal(en.sense.known.x, foe.x, '延迟通报不能覆盖更新的目视坐标');
  assert.equal(en.sense.fromReport, false);
  en.route = null;
  sp.sight = () => false;
  h.setElapsed(17);
  assert.deepEqual(end(move()), { x: foe.x, y: foe.y }, '直接目视保留自己的时效');
}

{
  const { h, d, en, foe, sp, move } = scene();
  en.faceShow = Math.PI;
  en.sense = { known: null, at: -99, suspect: 10, seenId: null, react: 0 };
  d.clear();
  h.enemyShoot(en, 3);
  en.throwCd = 0;
  h.rtEnemyThrows(0.02);
  assert(!d.records.some(r => r.kind === 'enemy-fire' || r.event === 'enemyThrow'), '警觉状态不能射击或投掷视锥外目标');
  assert.equal(move(), undefined, '转移也不能使用视锥外目标');
  en.faceShow = 0;
  sp.sight = () => false;
  d.clear();
  en.throwCd = 0;
  h.enemyShoot(en, 3);
  h.rtEnemyThrows(0.02);
  assert(!d.records.some(r => r.kind === 'enemy-fire' || r.event === 'enemyThrow'), '隔墙目标不能射击或投掷');
  sp.sight = () => true;
  d.clear();
  en.throwCd = 0;
  h.enemyShoot(en, 3);
  h.rtEnemyThrows(0.02);
  assert(d.records.some(r => r.kind === 'enemy-fire' && r.target === foe.id));
  assert(d.records.some(r => r.event === 'enemyThrow'));
}

{
  const { h, en, foe, sp, move } = scene('multi-1');
  const stair = sp.stairs.find(s => s.toFloors.includes(1));
  assert(stair, '测试楼层存在相邻楼梯');
  Object.assign(en, { x: stair.x + stair.w / 2, y: stair.y + stair.h / 2 });
  Object.assign(foe, { floor: 1, x: en.x, y: en.y });
  h.setElapsed(300);
  h.hearNoise(foe.x, foe.y, foe.floor, 40, true);
  h.setElapsed(301);
  h.tickReports();
  assert.equal(move(undefined, 15), undefined, '残局在楼梯上也不读取另一层的队员位置');
  h.rtTickStairs(en, 5);
  assert.equal(en.stairTarget, null);
  assert.equal(en.floor, 0);
  assert.equal(en.sense.known, null, '另一层枪声不提供坐标');
  en.patrol = [{ x: en.x + 4, y: en.y }, { x: en.x, y: en.y }];
  assert.equal(move(undefined, 15).reason, 'patrol', '无本层敌情时继续原有巡逻');
  en.route = null;
  en.ambush = true;
  assert.equal(move(undefined, 15), undefined, '伏击单位维持静默');
  Object.assign(en, { ambush: false, hidden: true });
  assert.equal(move(undefined, 15), undefined, '未揭示的潜伏异常不巡逻');
}

{
  const { h, en, foe, sp } = scene('multi-2', f => {
    assert(f.mission.hvt);
    f.mission.hvt.floor = 0;
  });
  en.floor = 1;
  const stair = sp.stairs.find(s => s.toFloors.includes(1));
  assert(stair);
  Object.assign(foe, { x: stair.x + stair.w / 2, y: stair.y + stair.h / 2, route: null, busy: null, reloadT: 0 });
  sp.stairs.unshift({ ...stair, toFloors: [2] });
  h.planFloorCheck();
  h.move(foe);
  assert.equal(foe.stairTarget, 1, '清完任务层后小队继续原有逐层清剿');
  h.rtTickStairs(foe, 5);
  assert.equal(foe.floor, 1, '重叠楼梯须使用通往下一层的入口');
  h.commands.retreat = true;
  h.move(foe);
  assert.equal(foe.stairTarget, 0, '没有出口的上层通过楼梯回到首层撤离');
  h.rtTickStairs(foe, 5);
  assert.equal(foe.floor, 0);
}

{
  const { h, en, mate, foe, sp, place } = scene('multi-1');
  Object.assign(foe, { x: 40, y: 20 });
  Object.assign(en, { homeX: 43, homeY: 20, x: 75 });
  place(mate, { homeX: 58, homeY: 20, x: 64 });
  sp.sight = () => false;
  assert.equal(h.search(foe).id, mate.id, '到过的布防点让位给下一个搜索点');
  assert.equal(h.search(foe).x, mate.homeX, '轮查继续使用布防坐标');
  foe.x = 58;
  en.patrol = [{ x: 52, y: 26 }];
  assert.equal(h.search(foe).x, 52, '轮查布防点后搜索关卡预设巡逻点');
  foe.x = 48;
  h.setElapsed(30);
  assert.equal(h.search(foe).id, en.id, '复查窗口到期后重新使用近点');
}

{
  const { en, foe, mate, place, move } = scene();
  place(mate);
  en.behavior = 'guard';
  assert.equal(move(), undefined, '仍有同伴时看护守在任务点');
  mate.status = 'down';
  foe.x += 3;
  assert(move(undefined, 7), '独自存活的看护可以迎敌');
}

console.log('PASS enemy survival, role differences, bounded retreats, reports, and same-floor perception');

{
  function chance(affected) {
    const { d, h, en, foe } = scene('drydock', f => {
      f.roster[0].careerEffects = { downed: affected };
    });
    d.clear();
    h.enemyShoot(en, 3, false);
    const shot = d.records.find(r => r.kind === 'enemy-fire');
    assert.equal(shot?.target, foe.id);
    return shot.hitChance;
  }
  assert(Math.abs(chance(true) - chance(false) - 0.03) < 1e-9, '受创迟疑的敌方命中影响为 3 个百分点');
}
