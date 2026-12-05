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
      homeX: 30, homeY: 20, homeFloor: 0, faceShow: 0, facing: 0,
      stun: 0, suppressed: 0, hesitated: false, peekOn: false, feint: false }, state);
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
  place(mate, { x: 39, y: 20 });
  Object.assign(en, { x: 36, y: 23, homeX: 36, homeY: 23 });
  h.setAiCfg({ flankGate: 1 });
  assert.equal(move(undefined, 7), undefined, '仅看得见目标不代表正在掩护');
  h.setRng(() => 0.99);
  h.enemyShoot(mate, 7);
  assert.equal(mate.coverShotId, foe.id, '实际开火即使未命中也能提供压制');
  const originalPath = sp.findPath;
  h.setRng(() => 0);
  sp.findPath = () => null;
  assert.equal(move(undefined, 7), undefined, '没有可达路线不能包抄');
  sp.findPath = (_x, _y, x, y) => [{ x: 39, y: 20 }, { x, y }];
  assert.equal(move(undefined, 7), undefined, '经过掩护者位置的路线不能包抄');
  sp.findPath = originalPath;
  mate.route = [{ x: 38, y: 20 }];
  assert.equal(move(undefined, 7), undefined, '已开始移动的同伴不能继续担任掩护');
  mate.route = null;
  assert.equal(move(undefined, 7)?.reason, 'flank', '有近期火力及独立侧路时允许包抄');
  const other = h.enemies[2];
  place(other, { x: 35, y: 25 });
  assert.notEqual(move(other, 7)?.reason, 'flank', '同层已有包抄者时其他人不同时包抄');
  mate.stun = 1;
  h.enemyCheckFlank(en);
  assert.equal(en.route, null, '掩护中断后停止执行包抄路线');
  mate.stun = 0;
  h.setElapsed(14);
  assert.notEqual(move(undefined, 7)?.reason, 'flank', '过期的开火不能担任掩护');
}

{
  const { h, en, mate, foe, sp, place, move } = scene();
  place(mate, { x: 34, y: 24 });
  sp.sight = (x, y) => x === en.x && y === en.y;
  move();
  h.setElapsed(11);
  h.tickReports();
  assert(mate.sense.suspect > 0, '同伴示警仍提高警觉');
  assert.equal(mate.sense.known, null, '同伴示警不能变成自己的搜索坐标');
  assert.equal(move(mate), undefined);
}

{
  const { h, en, foe, move, sp } = scene();
  foe.entered = false;
  en.routeReason = 'flank';
  en.route = [{ x: 31, y: 20 }];
  en.routeIdx = 0;
  en.routeSpeed = 10;
  h.hearNoise(43, 20, 0, 40, true);
  h.setElapsed(10.2);
  h.tickReports();
  assert.equal(en.sense?.known ?? null, null, '进行中的协同路线避免因噪音改线');
  h.advanceRoute(en, 2);
  assert.equal(en.route, null);
  h.hearNoise(43, 20, 0, 40, true);
  h.tickReports();
  assert.equal(en.sense?.known ?? null, null, '同层枪声保留传播延迟');
  h.setElapsed(10.4);
  h.tickReports();
  const heard = en.sense.known;
  assert.notEqual(Math.hypot(heard.x - 43, heard.y - 20), 0, '听觉只提供粗略位置');
  Object.assign(foe, { entered: true, x: 50 });
  sp.sight = () => false;
  const search = move();
  assert.equal(search.reason, 'alert');
  assert.deepEqual(end(search), { x: heard.x, y: heard.y }, '失去视线后只查已知点');
  Object.assign(en, { x: heard.x, y: heard.y, route: null });
  h.setElapsed(12);
  assert.equal(move(), undefined, '到达后先短暂扫视');
  assert.equal(en.sense.known, null);
  h.setElapsed(15);
  const home = move();
  assert.equal(home.reason, 'returnPost');
  assert.deepEqual(end(home), { x: en.homeX, y: en.homeY });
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
  const { h, en, foe, sp, move } = scene('multi-1');
  const stair = sp.stairs.find(s => s.toFloors.includes(1));
  const sx = stair.x + stair.w / 2, sy = stair.y + stair.h / 2;
  Object.assign(en, { x: sx - 5, y: sy, homeX: sx - 5, homeY: sy });
  Object.assign(foe, { x: sx, y: sy, stairTarget: 1, route: null });
  h.rtTickStairs(foe, 1);
  assert.equal(en.sense?.stair ?? null, null, '登楼意图不构成目击证据');
  sp.sight = () => false;
  h.rtTickStairs(foe, 3);
  assert.equal(foe.floor, 1);
  assert.equal(move(), undefined, '隔墙的楼梯穿越不会泄露楼层');
  Object.assign(foe, { floor: 0, x: sx, y: sy, stairTarget: 1, route: null });
  sp.sight = () => true;
  h.rtTickStairs(foe, 4);
  assert.equal(foe.floor, 1);
  foe.x += 8;
  foe.entered = false;
  const hunt = move();
  assert.equal(hunt.reason, 'stair');
  assert.deepEqual(end(hunt), { x: sx, y: sy }, '目击后只追踪用过的楼梯入口');
  Object.assign(en, { x: sx, y: sy, route: null });
  h.enemyTickStairs(en, 4);
  assert.equal(en.floor, 1);
  assert.equal(en.sense.stair, null);
  assert.equal(en.sense.known, null, '不会继承另一层的目标坐标');
  h.setElapsed(13);
  move();
  assert.equal(en.stairTarget, 0, '搜索结束后沿原路返回布防层');
  h.enemyTickStairs(en, 4);
  assert.equal(en.floor, 0);
  assert.equal(move()?.reason, 'returnPost');
}

{
  const reaction = ['standard', 'high', 'containment'].map(id => {
    const { h, en, move } = scene();
    h.setAiCfg({ flankGate: 1 }, id);
    move();
    return en.sense.react;
  });
  assert(reaction[0] > reaction[1] && reaction[1] > reaction[2] && reaction[2] > 0,
    '较高难度以更短的反应延迟使用同一套感知行为');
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

console.log('PASS enemy cover, bounded retreats, personal search, stair evidence, and coordinated flank');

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
