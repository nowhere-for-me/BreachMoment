/* 破门时刻 · v3.0 场景生成器
 * seed 驱动的随机行动生成：楼层 2~4、7 主题池、1.5× 骨架模板（旧 5 任务场景入库）、
 * 障碍四维度（密度 / 大小 / 类型 / 布局）、入口与楼梯井、暗区、布防四型、
 * 目标池、统一撤离、30% BOSS、连通校验（flood-fill）+ 失败重掷 ≤5 次。
 *
 * 输出的 mission 直接供 engine.simulate 消费：
 *  - floors[]：每层 layout/entries(仅首层)/stairs/darkZones
 *  - stairs：相邻层共享同一竖井坐标（同 x/y/w/h），带 toFloors
 *  - enemies[]：带 floor 与布防数据（patrol / ambush / lurker）
 *  - hostage/hvt/case：带 floor
 *  - layout/entries 为首层别名，兼容旧渲染与旧结算路径
 */
(function (root) {
  'use strict';

  /* ---------- 确定性 RNG（与 engine 同源算法，独立实例） ---------- */

  function hashString(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randInt(rng, min, max) { return min + Math.floor(rng() * (max - min + 1)); }
  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
  function chance(rng, p) { return rng() < p; }

  function pickWeighted(rng, pool) {
    var total = 0;
    pool.forEach(function (p) { total += p.weight || 1; });
    var r = rng() * total;
    for (var i = 0; i < pool.length; i++) {
      r -= pool[i].weight || 1;
      if (r <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function rectOverlap(a, b, pad) {
    pad = pad || 0;
    return a.x - pad < b.x + b.w && a.x + a.w + pad > b.x &&
      a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;
  }

  function pointRectDist(px, py, r) {
    var dx = Math.max(r.x - px, 0, px - (r.x + r.w));
    var dy = Math.max(r.y - py, 0, py - (r.y + r.h));
    return Math.sqrt(dx * dx + dy * dy);
  }

  function dist(ax, ay, bx, by) {
    var dx = ax - bx, dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /* ---------- 常量 ---------- */

  /* 每层 1.5×：旧中庭 84×46 → 126×69 世界单位 */
  var ROOM = { x: 8, y: 8, w: 126, h: 69 };
  var WALL_T = 3;          /* 隔断厚度 */
  var STAIR_SIZE = 6;      /* 楼梯井边长 */
  var MIN_COVERS = 6;      /* 掩体数量下限（AI 掩体评估的可用底盘） */
  var MAX_REGEN = 8;       /* 单层校验失败重掷上限（高难度增兵后空间更挤） */

  /* 掩体尺寸表：kind → [wMin, wMax, hMin, hMax] */
  var COVER_SIZE = {
    container: [9, 14, 4, 6],
    crate: [4, 7, 3, 5],
    console: [5, 8, 2, 3],
    barrier: [7, 11, 2, 3],
    tank: [3, 5, 3, 5],
    gurney: [5, 7, 2, 3],
    shelf: [8, 12, 2, 4],
    machine: [5, 8, 3, 5]
  };

  /* ---------- 7 主题池 ---------- */

  var THEMES = [
    {
      id: 'atrium', name: '收容中庭', suffix: '07 号收容中庭',
      coverKinds: ['container', 'crate', 'console', 'barrier', 'tank', 'gurney'],
      night: 0.5, skeleton: ['atrium-15x', 'ring-hall', 'cross-hall']
    },
    {
      id: 'lab', name: '实验翼廊', suffix: '12 号实验翼廊',
      coverKinds: ['console', 'machine', 'shelf', 'crate', 'barrier'],
      night: 0.35, skeleton: ['twin-wing', 'cross-hall', 'deep-split']
    },
    {
      id: 'ward', name: '隔离病区', suffix: '04 号隔离病区',
      coverKinds: ['gurney', 'barrier', 'console', 'crate'],
      night: 0.55, skeleton: ['barracks-row', 'twin-wing', 'deep-split']
    },
    {
      id: 'depot', name: '仓储货区', suffix: '21 号仓储货区',
      coverKinds: ['shelf', 'container', 'crate', 'barrier'],
      night: 0.4, skeleton: ['barracks-row', 'deep-split', 'twin-wing']
    },
    {
      id: 'power', name: '动力泵房', suffix: '33 号动力泵房',
      coverKinds: ['tank', 'machine', 'barrier', 'container'],
      night: 0.6, skeleton: ['cross-hall', 'atrium-15x', 'deep-split']
    },
    {
      id: 'archive', name: '档案办公区', suffix: '08 号档案办公区',
      coverKinds: ['console', 'shelf', 'crate', 'barrier'],
      night: 0.45, skeleton: ['twin-wing', 'barracks-row', 'cross-hall']
    },
    {
      id: 'transit', name: '转运通道', suffix: '16 号转运通道',
      coverKinds: ['crate', 'container', 'barrier', 'machine'],
      night: 0.5, skeleton: ['deep-split', 'twin-wing', 'ring-hall']
    }
  ];

  /* ---------- 敌人类型池（收容体宇宙，权重与武器沿用旧任务口径） ----------
     注意：这里产出的敌人只会被用于装配期的占位（敌位、连通校验），
     真正的出场阵容由 run.js 的 generateEnemies 按 mission.pool 重排后覆盖，
     所以「加一个新兵种」要改 missions.js 的任务池，改这里不生效。 */

  var ENEMY_POOL = [
    { label: '游荡空壳', short: '空壳', weapon: 'smg', weight: 3, hp: 2, traits: [] },
    { label: '步枪空壳', short: '空壳', weapon: 'rifle', weight: 2, hp: 2, traits: [] },
    { label: '甲壳护卫', short: '甲壳', weapon: 'rifle', weight: 1.2, hp: 3, traits: ['armor'] },
    { label: '潜伏空壳', short: '潜伏', weapon: 'smg', weight: 1.2, hp: 2, traits: ['lurker'] },
    { label: '自爆空壳', short: '自爆', weapon: 'pistol', weight: 1, hp: 2, traits: ['volatile'] },
    { label: '突进体', short: '突进', weapon: 'shotgun', weight: 0.8, hp: 3, traits: [] }
  ];

  var BOSS_NAMES = ['裂隙主宰', '收容体 · 巨壳', '渗漏聚合体', '深潜宿主', '暴走核心'];

  /* ---------- 目标池（决策 #12 五类） ---------- */

  var OBJECTIVE_POOL = ['rescue', 'capture', 'clear', 'recover', 'sabotage'];

  var HOSTAGE_NAMES = ['技师 · 安娜·维尔德', '值班护士 · 林晓', '研究员 · 陈默', '工程师生还者 · 老周', '档案员 · 苏芮'];
  var HVT_NAMES = ['裂隙核心载体', '异常研究员 · 韦恩', '携异体 · 「零号」', '感染管理员 · 高格'];

  var OP_WORDS = ['静默', '铁幕', '深渊', '棱镜', '蜂巢', '黑潮', '寒霜', '断线', '灰域', '回声', '荆棘', '星火'];
  var OP_NOUNS = ['回收', '净化', '突入', '封锁', '猎杀', '拆解', '守望', '清算'];
  var CODE_WORDS = ['SILENT', 'IRON', 'ABYSS', 'PRISM', 'HIVE', 'BLACKTIDE', 'FROST', 'OFFLINE', 'GREY', 'ECHO', 'THORN', 'EMBER'];
  var CODE_NOUNS = ['RECOVERY', 'PURGE', 'BREACH', 'LOCKDOWN', 'HUNT', 'DISMANTLE', 'WARDEN', 'RECKONING'];

  /* ---------- 1.5× 骨架模板 ----------
     旧 5 任务共用同一中庭场景（84×46），v3.0 按 1.5× 入库为骨架池。
     骨架只定义承重隔断（partition）与门洞，掩体/入口/楼梯/暗区在骨架上随机。 */

  /* 水平墙（沿 x）：gaps 为 [开口偏移, 开口宽] 数组，支持多开口 */
  function wallHM(x, y, len, gaps) {
    var segs = [];
    var gs = gaps.slice().sort(function (a, b) { return a[0] - b[0]; });
    var cur = 0;
    gs.forEach(function (g) {
      if (g[0] > cur + 0.5) segs.push({ x: x + cur, y: y, w: g[0] - cur, h: WALL_T, kind: 'partition' });
      cur = Math.max(cur, g[0] + g[1]);
    });
    if (len > cur + 0.5) segs.push({ x: x + cur, y: y, w: len - cur, h: WALL_T, kind: 'partition' });
    return segs;
  }

  /* 纵向墙（沿 y） */
  function wallVM(x, y, len, gaps) {
    var segs = [];
    var gs = gaps.slice().sort(function (a, b) { return a[0] - b[0]; });
    var cur = 0;
    gs.forEach(function (g) {
      if (g[0] > cur + 0.5) segs.push({ x: x, y: y + cur, w: WALL_T, h: g[0] - cur, kind: 'partition' });
      cur = Math.max(cur, g[0] + g[1]);
    });
    if (len > cur + 0.5) segs.push({ x: x, y: y + cur, w: WALL_T, h: len - cur, kind: 'partition' });
    return segs;
  }

  /* 单开口便捷版 */
  function wallH(x, y, len, gapAt, gapW) { return wallHM(x, y, len, [[gapAt, gapW]]); }
  function wallV(x, y, len, gapAt, gapW) { return wallVM(x, y, len, [[gapAt, gapW]]); }

  var SKELETONS = {
    /* 旧 07 号收容中庭 1.5× 直译入库 */
    'atrium-15x': function () {
      return [
        { x: 62, y: 8, w: WALL_T, h: 19, kind: 'partition' },
        { x: 62, y: 42, w: WALL_T, h: 25, kind: 'partition' },
        { x: 86, y: 35, w: 21, h: WALL_T, kind: 'partition' }
      ];
    },
    /* 中央纵走廊 + 左右两翼隔间（每道长墙双开口，避免翼段封闭） */
    'twin-wing': function (rng) {
      var walls = [];
      walls = walls.concat(wallVM(65, 8, 69, [[randInt(rng, 2, 22), 10], [randInt(rng, 34, 56), 10]]));
      walls = walls.concat(wallVM(79, 8, 69, [[randInt(rng, 2, 22), 10], [randInt(rng, 34, 56), 10]]));
      walls = walls.concat(wallHM(8, 38, 57, [[randInt(rng, 2, 16), 12], [randInt(rng, 28, 43), 12]]));
      walls = walls.concat(wallHM(82, 38, 52, [[randInt(rng, 2, 14), 12], [randInt(rng, 26, 38), 12]]));
      return walls;
    },
    /* 回字中央厅 */
    'ring-hall': function (rng) {
      var walls = [];
      walls = walls.concat(wallH(44, 28, 52, randInt(rng, 4, 30), 14));
      walls = walls.concat(wallH(44, 51, 52, randInt(rng, 4, 30), 14));
      walls = walls.concat(wallV(44, 31, 20, randInt(rng, 2, 8), 10));
      walls = walls.concat(wallV(93, 31, 20, randInt(rng, 2, 8), 10));
      return walls;
    },
    /* 十字隔断：四象限（纵横墙各双开口，保证每个象限有出口） */
    'cross-hall': function (rng) {
      var walls = [];
      walls = walls.concat(wallVM(66, 8, 69, [[randInt(rng, 2, 18), 12], [randInt(rng, 32, 52), 12]]));
      walls = walls.concat(wallHM(8, 38, 126, [[randInt(rng, 4, 28), 14], [randInt(rng, 56, 100), 14]]));
      return walls;
    },
    /* 北侧一排小房间 + 南侧开阔带 */
    'barracks-row': function (rng) {
      var walls = [];
      walls = walls.concat(wallH(8, 34, 126, randInt(rng, 8, 100), 13));
      walls = walls.concat(wallV(50, 8, 26, randInt(rng, 0, 10), 9));
      walls = walls.concat(wallV(92, 8, 26, randInt(rng, 0, 10), 9));
      return walls;
    },
    /* 两条横隔断切三段，逐段深入 */
    'deep-split': function (rng) {
      var walls = [];
      walls = walls.concat(wallH(8, 30, 126, randInt(rng, 10, 96), 13));
      walls = walls.concat(wallH(8, 55, 126, randInt(rng, 10, 96), 13));
      return walls;
    }
  };

  /* ---------- 入口 ---------- */

  function inwardOf(entry) {
    if (entry.arrow === 'up') return { x: 0, y: -1 };
    if (entry.arrow === 'down') return { x: 0, y: 1 };
    if (entry.arrow === 'right') return { x: 1, y: 0 };
    return { x: -1, y: 0 };
  }

  /* 首层入口：至少一个木门（保证撞门锤/开锁器可用），共 2~4 个 */
  function makeEntry(rng, edge, usedIds) {
    var room = ROOM;
    var types = ['door', 'door', 'window', 'wall'];
    var t = types[randInt(rng, 0, types.length - 1)];
    var doors = ['wood', 'wood', 'steel'];
    var door = t === 'door' ? doors[randInt(rng, 0, doors.length - 1)] : (t === 'wall' ? 'drywall' : null);
    var type = t === 'wall' ? 'wall' : t;
    if (type === 'window') door = null;
    var x, y, arrow;
    if (edge === 'S' || edge === 'N') {
      x = randInt(rng, room.x + 12, room.x + room.w - 12);
      y = edge === 'S' ? room.y + room.h : room.y;
      arrow = edge === 'S' ? 'up' : 'down';
    } else {
      x = edge === 'W' ? room.x : room.x + room.w;
      y = randInt(rng, room.y + 10, room.y + room.h - 10);
      arrow = edge === 'W' ? 'right' : 'left';
    }
    var edgeName = edge === 'S' ? '南侧' : edge === 'N' ? '北侧' : edge === 'W' ? '西侧' : '东侧';
    var kindName = type === 'door' ? (door === 'wood' ? '木制通道门' : '钢制气闸') :
      type === 'window' ? '观察窗' : '轻质隔墙';
    return {
      id: 'e' + usedIds,
      code: String.fromCharCode(65 + usedIds),
      label: edgeName + kindName,
      type: type, door: door,
      x: x, y: y, arrow: arrow,
      zones: ['near', 'mid'],
      exposed: type === 'window',
      tags: [type === 'door' ? (door === 'wood' ? '木门' : '钢制') : (type === 'window' ? '攀爬 · 暴露' : '仅爆破')]
    };
  }

  function entryClearOf(entries, x, y, min) {
    for (var i = 0; i < entries.length; i++) {
      if (dist(entries[i].x, entries[i].y, x, y) < min) return false;
    }
    return true;
  }

  /* ---------- 楼梯井：相邻层共享同一竖井坐标 ---------- */

  /* 在 A、B 两层的墙/入口约束下找共同合法位置 */
  function placeStairShaft(rng, ctxA, ctxB) {
    var pair = [ctxA];
    if (ctxB) pair.push(ctxB);
    for (var attempt = 0; attempt < 80; attempt++) {
      var x = randInt(rng, ROOM.x + 10, ROOM.x + ROOM.w - STAIR_SIZE - 10);
      var y = randInt(rng, ROOM.y + 12, ROOM.y + ROOM.h - STAIR_SIZE - 12);
      var r = { x: x, y: y, w: STAIR_SIZE, h: STAIR_SIZE };
      var bad = false;
      for (var p = 0; p < pair.length && !bad; p++) {
        var ctx = pair[p];
        for (var i = 0; i < ctx.walls.length; i++) {
          if (rectOverlap(r, ctx.walls[i], 2.5)) { bad = true; break; }
        }
        if (!bad) bad = !entryClearOf(ctx.entries, x + 3, y + 3, 9);
      }
      if (!bad) return { x: x, y: y, w: STAIR_SIZE, h: STAIR_SIZE };
    }
    return { x: ROOM.x + ROOM.w / 2 - 3, y: ROOM.y + ROOM.h / 2 - 3, w: STAIR_SIZE, h: STAIR_SIZE };
  }

  /* ---------- 暗区 ---------- */

  function placeDarkZone(rng, walls, entries, darkChance) {
    if (!chance(rng, darkChance == null ? 0.35 : darkChance)) return null;
    for (var attempt = 0; attempt < 40; attempt++) {
      var w = randInt(rng, 16, 28);
      var h = randInt(rng, 12, 20);
      var x = randInt(rng, ROOM.x + 6, ROOM.x + ROOM.w - w - 6);
      var y = randInt(rng, ROOM.y + 6, ROOM.y + ROOM.h - h - 6);
      var bad = !entryClearOf(entries, x + w / 2, y + h / 2, 10);
      /* 暗区不能被隔断横穿，否则与可达区隔离后重掷掩体也无济于事 */
      if (!bad) {
        for (var i = 0; i < walls.length; i++) {
          if (rectOverlap({ x: x + 2, y: y + 2, w: w - 4, h: h - 4 }, walls[i], 3)) { bad = true; break; }
        }
      }
      if (!bad) return { x: x, y: y, w: w, h: h };
    }
    return null;
  }

  /* ---------- 障碍四维度：密度 / 大小 / 类型 / 布局 ---------- */

  function placeCovers(rng, theme, walls, entries, darkZone, anchors, densityBias, stairs) {
    var room = ROOM;
    var area = room.w * room.h;
    var density = clamp(0.07 + rng() * 0.06 + (densityBias || 0), 0.05, 0.13);  /* 维度一：密度 */
    var avgArea = 40;
    var target = clamp(Math.round(area * density / avgArea), MIN_COVERS, 26);
    var covers = [];
    var avoid = [];
    walls.forEach(function (w) { avoid.push(w); });
    entries.forEach(function (e) {
      avoid.push({ x: e.x - 6, y: e.y - 6, w: 12, h: 12 });
    });
    if (darkZone) {
      avoid.push({
        x: darkZone.x + darkZone.w * 0.3, y: darkZone.y + darkZone.h * 0.3,
        w: darkZone.w * 0.4, h: darkZone.h * 0.4
      });
    }
    anchors.forEach(function (a) { avoid.push({ x: a.x - 5, y: a.y - 5, w: 10, h: 10 }); });
    /* 楼梯格不能压掩体：楼梯中心是连通校验的种子点，一旦被压住，flood 只能把
       种子推到别处（可能落到另一个连通区），于是「同一张图两套连通结论」
       ——生成期说通、校验说死、引擎里整队卡在楼下。 */
    (stairs || []).forEach(function (s) { avoid.push({ x: s.x - 4, y: s.y - 4, w: s.w + 8, h: s.h + 8 }); });

    function valid(r, relaxed) {
      if (r.x < room.x + 2 || r.y < room.y + 2 ||
          r.x + r.w > room.x + room.w - 2 || r.y + r.h > room.y + room.h - 2) return false;
      for (var i = 0; i < avoid.length; i++) {
        if (rectOverlap(r, avoid[i], relaxed ? 1.4 : 2.5)) return false;
      }
      /* 掩体之间净距 ≥ 5：寻径网格对障碍做 1.9 单位保守膨胀（pad 1.9×2=3.8），
         净距低于 3.8 的通道 A* 与单位都无法穿越，必然围出死区 */
      for (var j = 0; j < covers.length; j++) {
        if (rectOverlap(r, covers[j], 5)) return false;
      }
      return true;
    }

    var relaxed = false;
    var spins = 0;
    while (covers.length < target && spins++ < 400) {
      if (!relaxed && spins > 220) relaxed = true;
      var kind = pick(rng, theme.coverKinds);              /* 维度三：类型 */
      var size = COVER_SIZE[kind] || COVER_SIZE.crate;
      var w = size[0] + rng() * (size[1] - size[0]);       /* 维度二：大小 */
      var h = size[2] + rng() * (size[3] - size[2]);
      var r = {
        x: room.x + 2 + rng() * (room.w - w - 4),          /* 维度四：布局 */
        y: room.y + 2 + rng() * (room.h - h - 4),
        w: Math.round(w), h: Math.round(h),
        kind: kind
      };
      if (!valid(r, relaxed)) continue;
      covers.push(r);
    }
    return covers;
  }

  /* 旧版「掩体净距抽样」闸门已在 v3.5.1 移除：它从未被调用，
     实际守卫换成了下面的 flood-fill 连通校验（更准，直接判可达性）。 */

  /* ---------- 连通校验：flood-fill（步长 = tactics 网格步长） ---------- */

  function getTAC() {
    return root.CQBTactics || (typeof module === 'object' && module.exports ? require('./tactics.js') : null);
  }

  /* 从种子点出发可达的全部网格。直接复用 tactics 的可达集：同一张网格、
     同一套膨胀与禁穿角规则，生成期与引擎不会再出现两套连通结论。
     返回 reach(x, y) 判定函数。 */
  function floodReach(space, seeds) {
    if (space && space.reachSet) return space.reachSet(seeds);
    return function () { return true; };
  }

  /* 层内连通：入口内侧（或楼梯中心）出发，所有关键点可达 */
  function floorConnected(fdef) {
    var TAC = getTAC();
    if (!TAC) return false;
    var space = TAC.createSpace({ room: ROOM, walls: fdef.walls, covers: fdef.covers });
    var seeds = [];
    fdef.entries.forEach(function (e) {
      var v = inwardOf(e);
      seeds.push({ x: e.x + v.x * 3, y: e.y + v.y * 3 });
    });
    fdef.stairs.forEach(function (s) {
      seeds.push({ x: s.x + s.w / 2, y: s.y + s.h / 2 });
    });
    if (!seeds.length) return false;
    var reach = floodReach(space, seeds);

    /* 关键点可达性必须用「A* 实测」而不是 flood-fill：
       flood 走的是精确几何网格，A* 走的是保守膨胀网格。掩体恰好卡在门洞
       中间时会出现「flood 说通、A* 说断」，引擎里全队永远上不了楼
       （实测 20% 局因此超时）。生成期与运行期用同一口径才不会再分叉。 */
    function astarReach(x, y, minSeedDist) {
      var best = null, bd = 1e18;
      var minD = minSeedDist == null ? 0.6 : minSeedDist;
      for (var si = 0; si < seeds.length; si++) {
        var d = Math.sqrt((seeds[si].x - x) * (seeds[si].x - x) + (seeds[si].y - y) * (seeds[si].y - y));
        /* 种子与目标重合时不能自证（楼梯既是种子又是校验点） */
        if (d < minD) continue;
        if (d < bd) { bd = d; best = seeds[si]; }
      }
      /* 没有其他参照点（单楼梯且无入口的深层）：无从校验，交由
         楼梯链与入口校验保证；否则会把合法布局全部判死。 */
      if (!best) return true;
      return !!space.findPath(best.x, best.y, x, y);
    }

    function checkPoint(x, y, what, strict) {
      /* 实体落点（锚点/敌位）不允许嵌在掩体或墙里：4 单位容差会把它当成
         「贴掩体布防」放行，实际引擎里该点永远被挡，残敌打不到也走不出来
         （实测约 3% BOSS 局因此超时）。楼梯格不适用——楼梯中心常被掩体压住，
         但整格仍可站立与穿越。 */
      if (strict && space.blocked && space.blocked(x, y)) { fdef.connErr = what + ':blocked'; return false; }
      if (astarReach(x, y)) return true;
      fdef.connErr = what;
      return false;
    }

    /* 楼梯之间必须互通：深层有两个竖井（下一层 / 上一层），小队从一侧
       上来要去另一侧，走不通就整队卡死。checkPoint 会自动跳过自身种子，
       用最近的另一个种子做 A*（首层即入口）。 */
    for (var sti = 0; sti < fdef.stairs.length; sti++) {
      var stc = fdef.stairs[sti];
      if (!checkPoint(stc.x + stc.w / 2, stc.y + stc.h / 2, 'stair')) return false;
    }
    /* 每个入口都必须能走到楼梯：只要求「某一个入口可达」不够——plan 可能
       选另一个入口，小队进去后被隔断区困住，永远上不了楼。 */
    if (fdef.entries && fdef.entries.length && fdef.stairs.length) {
      for (var ei = 0; ei < fdef.entries.length; ei++) {
        var ev = inwardOf(fdef.entries[ei]);
        var fromX = fdef.entries[ei].x + ev.x * 3, fromY = fdef.entries[ei].y + ev.y * 3;
        var okStair = false;
        for (var si2 = 0; si2 < fdef.stairs.length && !okStair; si2++) {
          var s2 = fdef.stairs[si2];
          if (space.findPath(fromX, fromY, s2.x + s2.w / 2, s2.y + s2.h / 2)) okStair = true;
        }
        if (!okStair) { fdef.connErr = 'stair:entry' + ei; return false; }
      }
    }
    if (fdef.darkZone) {
      /* 暗区边缘多点采样，任一未挡且可达即可（暗区是区域，中心可能有掩体） */
      var dz = fdef.darkZone;
      var anyOk = false;
      for (var px = dz.x + 2; px <= dz.x + dz.w - 2 && !anyOk; px += 4) {
        for (var py = dz.y + 2; py <= dz.y + dz.h - 2 && !anyOk; py += 4) {
          var isEdge = px <= dz.x + 6 || px >= dz.x + dz.w - 6 ||
            py <= dz.y + 6 || py >= dz.y + dz.h - 6;
          if (!isEdge) continue;
          if (reach(px, py)) { anyOk = true; break; }
        }
      }
      if (!anyOk) { fdef.connErr = 'dark'; return false; }
    }
    if (fdef.anchor && !checkPoint(fdef.anchor.x, fdef.anchor.y, 'anchor', true)) return false;
    if (fdef.enemySpots) {
      for (var e = 0; e < fdef.enemySpots.length; e++) {
        if (!checkPoint(fdef.enemySpots[e].x, fdef.enemySpots[e].y, 'enemy', true)) return false;
      }
    }
    /* 掩体可探位：四边中点任一可达（AI 掩体评估的可用性底盘） */
    for (var c = 0; c < fdef.covers.length; c++) {
      var cov = fdef.covers[c];
      var sides = [
        { x: cov.x + cov.w / 2, y: cov.y - 2 },
        { x: cov.x + cov.w / 2, y: cov.y + cov.h + 2 },
        { x: cov.x - 2, y: cov.y + cov.h / 2 },
        { x: cov.x + cov.w + 2, y: cov.y + cov.h / 2 }
      ];
      var sideOk = false;
      for (var sv = 0; sv < sides.length; sv++) {
        var pt = sides[sv];
        if (pt.x < ROOM.x + 2 || pt.y < ROOM.y + 2 ||
            pt.x > ROOM.x + ROOM.w - 2 || pt.y > ROOM.y + ROOM.h - 2) continue;
        if (reach(pt.x, pt.y) || checkPoint(pt.x, pt.y, 'cover')) { sideOk = true; break; }
      }
      if (!sideOk) { fdef.connErr = 'cover'; return false; }
    }
    return true;
  }

  /* ---------- 敌人放置 ---------- */

  function placeEnemySpots(rng, fdef, covers, anchor, need) {
    var room = ROOM;
    var spots = [];
    for (var sx = room.x + 5; sx <= room.x + room.w - 5; sx += 4) {
      for (var sy = room.y + 5; sy <= room.y + room.h - 5; sy += 4) {
        spots.push({ x: sx, y: sy });
      }
    }
    for (var i = spots.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = spots[i]; spots[i] = spots[j]; spots[j] = tmp;
    }
    var used = [];
    var solids = fdef.walls.concat(covers);

    function ok(p, strict) {
      if (p.x < room.x + 4 || p.y < room.y + 4 ||
          p.x > room.x + room.w - 4 || p.y > room.y + room.h - 4) return false;
      for (var a = 0; a < solids.length; a++) {
        if (pointRectDist(p.x, p.y, solids[a]) < (strict ? 2.2 : 1.8)) return false;
      }
      if (!entryClearOf(fdef.entries, p.x, p.y, 6)) return false;
      for (var c = 0; c < fdef.stairs.length; c++) {
        if (dist(fdef.stairs[c].x + 3, fdef.stairs[c].y + 3, p.x, p.y) < 4) return false;
      }
      for (var d = 0; d < used.length; d++) {
        if (dist(used[d].x, used[d].y, p.x, p.y) < 4.4) return false;
      }
      if (anchor && dist(anchor.x, anchor.y, p.x, p.y) < 3.4) return false;
      return true;
    }

    var out = [];
    for (var s = 0; s < spots.length && out.length < need; s++) {
      if (ok(spots[s], true) || ok(spots[s], false)) {
        used.push(spots[s]);
        out.push({ x: spots[s].x, y: spots[s].y });
      }
    }
    while (out.length < need) {
      out.push({ x: room.x + room.w / 2 + out.length * 3, y: room.y + room.h / 2 });
    }
    return out;
  }

  function depthOfY(y) {
    var ty = (y - ROOM.y) / ROOM.h;
    if (ty <= 0.35) return 'far';
    if (ty >= 0.61) return 'near';
    return 'mid';
  }

  /* ---------- 目标锚点 ---------- */

  function placeAnchor(rng, covers, walls, entries, stairs, preferFar) {
    var room = ROOM;
    var solids = walls.concat(covers);
    for (var attempt = 0; attempt < 120; attempt++) {
      var x = room.x + 8 + rng() * (room.w - 16);
      var y = preferFar
        ? room.y + 6 + rng() * (room.h * 0.42)
        : room.y + 6 + rng() * (room.h - 12);
      var bad = false;
      for (var i = 0; i < solids.length; i++) {
        if (pointRectDist(x, y, solids[i]) < 2.4) { bad = true; break; }
      }
      if (!bad) bad = !entryClearOf(entries, x, y, 9);
      if (!bad) {
        for (var k = 0; k < stairs.length; k++) {
          if (dist(stairs[k].x + 3, stairs[k].y + 3, x, y) < 5) { bad = true; break; }
        }
      }
      if (!bad) return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    }
    return { x: room.x + room.w / 2, y: room.y + room.h / 3 };
  }

  /* ---------- 单层完整生成（含重掷） ---------- */

  function generateFloorShell(rng, floorIdx, theme) {
    /* 壳：骨架墙 + 入口（楼梯/掩体/敌位由主流程与相邻层协调） */
    var walls = SKELETONS[pick(rng, theme.skeleton)](rng);
    var entries = [];
    if (floorIdx === 0) {
      var count = randInt(rng, 2, 4);
      var wood = makeEntry(rng, pick(rng, ['S', 'N', 'W', 'E']), 0);
      wood.type = 'door'; wood.door = 'wood';
      wood.label = wood.label.replace(/(钢制气闸|观察窗|轻质隔墙)/, '木制通道门');
      wood.tags = ['木门'];
      entries.push(wood);
      var edges = ['S', 'N', 'W', 'E'];
      for (var i = 1; i < count; i++) {
        entries.push(makeEntry(rng, pick(rng, edges), i));
      }
    }
    return { index: floorIdx, theme: theme, walls: walls, entries: entries };
  }

  /* ---------- 主入口：generate(seed, opts) ---------- */

  function pickObjective(rng, weights) {
    if (!weights || !OBJECTIVE_POOL.every(function (kind) {
      var weight = weights[kind];
      return typeof weight === 'number' && Math.floor(weight) === weight && weight >= 1 && weight <= 20;
    })) return pick(rng, OBJECTIVE_POOL);
    var total = 0;
    OBJECTIVE_POOL.forEach(function (kind) { total += weights[kind]; });
    var draw = rng() * total;
    for (var idx = 0; idx < OBJECTIVE_POOL.length; idx++) {
      draw -= weights[OBJECTIVE_POOL[idx]];
      if (draw < 0) return OBJECTIVE_POOL[idx];
    }
    return OBJECTIVE_POOL[OBJECTIVE_POOL.length - 1];
  }

  function generate(seed, opts) {
    opts = opts || {};
    var rng = mulberry32(hashString('gen|' + String(seed)));
    var forceFloors = opts.floors || null;
    var forceObjective = opts.objective || null;
    /* 难度旋钮（步骤 6）：每层增兵 / 掩体密度 / 暗区概率 / 初始警觉。
       标准档全为 0，生成结果与步骤 1~5 完全一致。 */
    var tune = opts.tune || {};
    var enemyAdd = clamp(Math.round(tune.enemyPerLayer || 0), 0, 5);
    var coverBias = tune.coverBias || 0;
    var darkChance = tune.darkChance == null ? 0.35 : tune.darkChance;
    var alertAdd = clamp(Math.round(tune.alertBonus || 0), 0, 2);

    /* BOSS 局偏深（决策 #14：BOSS 局楼层更深） */
    var isBoss = chance(rng, 0.30);
    var floorCount = forceFloors || (isBoss
      ? (chance(rng, 0.65) ? randInt(rng, 3, 4) : randInt(rng, 2, 3))
      : randInt(rng, 2, 4));

    /* 主题：每层独立抽取（可重复） */
    var themes = [];
    for (var fi = 0; fi < floorCount; fi++) {
      themes.push(pick(rng, THEMES));
    }

    /* 目标 */
    var objKind = forceObjective || pickObjective(rng, opts.objectiveWeights);
    var objective = buildObjective(rng, objKind, floorCount);

    /* 1) 每层生成壳（墙 + 入口） */
    var shells = [];
    for (var i = 0; i < floorCount; i++) {
      shells.push(generateFloorShell(rng, i, themes[i]));
    }

    /* 2) 楼梯竖井：相邻层共享坐标 */
    var shafts = [];   /* { x,y,w,h, floors:[a,b] } */
    for (var s = 0; s < floorCount - 1; s++) {
      var rect = placeStairShaft(rng, shells[s], shells[s + 1]);
      shafts.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, floors: [s, s + 1] });
    }
    for (var sh = 0; sh < floorCount; sh++) {
      shells[sh].stairs = [];
      shafts.forEach(function (shaft, si) {
        if (shaft.floors.indexOf(sh) >= 0) {
          var others = shaft.floors.filter(function (f) { return f !== sh; });
          shells[sh].stairs.push({
            id: 'ST' + si + 'F' + sh,
            linkId: 'shaft' + si,
            x: shaft.x, y: shaft.y, w: shaft.w, h: shaft.h,
            toFloors: others,
            label: '楼梯井 ' + (si + 1)
          });
        }
      });
    }

    /* 3) 暗区（每层独立掷） */
    shells.forEach(function (shell) {
      shell.darkZone = placeDarkZone(rng, shell.walls, shell.entries, darkChance);
    });

    /* 4) 每层完整装配（锚点 → 掩体 → 敌位 → 连通校验，失败重掷 ≤MAX_REGEN） */
    var floorDefs = [];
    /* 增兵按「从最深层往前逐层 +1」分配：深层压力更大，也避免首层挤爆 */
    var addByFloor = [];
    for (var af = 0; af < floorCount; af++) addByFloor.push(0);
    var addLeft = enemyAdd, afi = floorCount - 1;
    while (addLeft > 0) {
      addByFloor[afi] += 1;
      addLeft--;
      afi = afi > 0 ? afi - 1 : floorCount - 1;
    }
    for (var f = 0; f < floorCount; f++) {
      /* 实时制校准口径：每层 1~2 + 最深层 +1，BOSS 层 +1 护卫。
         总量 ~6，与单层基准（3.4 敌 / 47% 胜率）同压力量级。
         （决策 #11 的「每层 2~5」为回合制口径，实时降档在步骤 6 精校准。） */
      var perLayer = randInt(rng, 1, 2) + (f === floorCount - 1 ? 1 : 0) + addByFloor[f];
      if (isBoss && f === floorCount - 1) perLayer += 1;      /* BOSS 层护卫 */
      perLayer = clamp(perLayer, 1, 5);                        /* 单层上限 5：再多会互相堵死 */
      var shell = shells[f];
      var needAnchor = f === 0 || f === objective.targetFloor;
      floorDefs.push(assembleFloor(rng, shell, perLayer, needAnchor, f === objective.targetFloor, coverBias));
    }

    /* 5) 敌人落位（布防四型） */
    var enemies = [];
    var eid = 0;
    for (var fl = 0; fl < floorCount; fl++) {
      var fd = floorDefs[fl];
      var spots = fd.enemySpots || [];
      for (var sp = 0; sp < spots.length; sp++) {
        eid++;
        var variant = pickWeighted(rng, ENEMY_POOL);
        var traits = variant.traits.slice();
        var role = 'stationary';
        var patrol = null;
        var ambush = false;
        if (traits.indexOf('lurker') >= 0) {
          role = 'lurker';
        } else {
          var roll = rng();
          if (roll < 0.30) {
            role = 'patrol';
            patrol = makePatrol(rng, fd, spots[sp]);
          } else if (roll < 0.50 && fd.darkZone && inRect(spots[sp], fd.darkZone)) {
            role = 'ambush'; ambush = true;
          }
        }
        if (isBoss && fl === floorCount - 1) traits.push('fanatic');
        enemies.push({
          id: 'E' + eid,
          label: variant.label,
          short: variant.short,
          floor: fl,
          depth: depthOfY(spots[sp].y),
          x: spots[sp].x,
          y: spots[sp].y,
          cover: coverValueAt(spots[sp], fd.covers),
          weapon: variant.weapon,
          hp: variant.hp,
          alert: (isBoss && fl === floorCount - 1 ? 2 : 1) + (ambush ? 1 : 0) + alertAdd,
          behavior: 'standard',
          patrol: patrol,
          ambush: ambush,
          role: role,
          traits: traits,
          exposed: false
        });
      }
    }

    /* 6) BOSS（30% 局最后一层） */
    var boss = null;
    if (isBoss) {
      var lastFloor = floorCount - 1;
      var lastDef = floorDefs[lastFloor];
      /* 落位优先级：已校验的锚点 → 最深的敌位（BOSS 坐镇深处）→ 房间中心。
         旧兜底写死「房间中心偏上」，该点可能正好压在掩体上，BOSS 嵌进箱子
         里既打不到也不出来（约 3% 局超时）。 */
      var bpos = lastDef.anchor;
      if (!bpos && lastDef.enemySpots && lastDef.enemySpots.length) {
        var bFar = null, bd2 = -1;
        var bEntries = lastDef.entries || [];
        lastDef.enemySpots.forEach(function (sp2) {
          var near = 1e9;
          bEntries.forEach(function (en2) {
            var d2 = Math.sqrt((en2.x - sp2.x) * (en2.x - sp2.x) + (en2.y - sp2.y) * (en2.y - sp2.y));
            if (d2 < near) near = d2;
          });
          if (near > bd2) { bd2 = near; bFar = sp2; }
        });
        bpos = bFar ? { x: bFar.x, y: bFar.y } : null;
      }
      if (!bpos) bpos = { x: ROOM.x + ROOM.w / 2, y: ROOM.y + ROOM.h / 3 };
      boss = {
        id: 'BOSS',
        label: pick(rng, BOSS_NAMES),
        short: '收容体',
        floor: lastFloor,
        depth: depthOfY(bpos.y),
        x: bpos.x, y: bpos.y,
        cover: 0.1,
        weapon: 'rifle',
        hp: 6,
        alert: 2,
        behavior: 'standard',
        patrol: null,
        ambush: false,
        traits: ['armor', 'fanatic'],
        isBoss: true,
        exposed: false
      };
      enemies.push(boss);
    }

    /* 7) 目标实体落在目标层锚点 */
    var targetFloor = objective.targetFloor;
    var tdef = floorDefs[targetFloor];
    var anchorPt = tdef.anchor || placeAnchor(rng, tdef.covers, tdef.walls, tdef.entries, tdef.stairs, true);
    var missionExtras = {};
    if (objKind === 'rescue') {
      missionExtras.hostageInfo = { label: '被困人员', name: objective.meta.targetName };
      missionExtras.hostage = { label: '被困人员', name: objective.meta.targetName, x: anchorPt.x, y: anchorPt.y, floor: targetFloor, depth: depthOfY(anchorPt.y) };
      /* 看护：与目标同层的甲壳（无甲壳则任意一名） */
      var guardIdx = -1;
      for (var g = 0; g < enemies.length; g++) {
        if (enemies[g].floor === targetFloor && enemies[g].traits.indexOf('armor') >= 0) { guardIdx = g; break; }
      }
      if (guardIdx < 0) {
        for (var g2 = 0; g2 < enemies.length; g2++) {
          if (enemies[g2].floor === targetFloor) { guardIdx = g2; break; }
        }
      }
      if (guardIdx >= 0) {
        enemies[guardIdx].behavior = 'guard';
        enemies[guardIdx].role = 'guard';
        enemies[guardIdx].patrol = null;
        enemies[guardIdx].ambush = false;
        enemies[guardIdx].x = clamp(anchorPt.x + 2.2, ROOM.x + 4, ROOM.x + ROOM.w - 4);
        enemies[guardIdx].y = clamp(anchorPt.y + 2.2, ROOM.y + 4, ROOM.y + ROOM.h - 4);
      }
    } else if (objKind === 'capture') {
      missionExtras.hvtInfo = { label: objective.meta.targetName, name: objective.meta.targetName };
      missionExtras.hvt = { label: objective.meta.targetName, name: objective.meta.targetName, x: anchorPt.x, y: anchorPt.y, floor: targetFloor, depth: depthOfY(anchorPt.y) };
      /* 看护 +1：抓捕目标身边保留一名贴身护卫（旧 whitenoise 模式） */
      for (var h = 0; h < enemies.length; h++) {
        if (enemies[h].floor === targetFloor &&
            dist(enemies[h].x, enemies[h].y, anchorPt.x, anchorPt.y) < 3.4) {
          enemies[h].x = clamp(enemies[h].x + 4, ROOM.x + 4, ROOM.x + ROOM.w - 4);
          enemies[h].y = clamp(enemies[h].y + 3, ROOM.y + 4, ROOM.y + ROOM.h - 4);
        }
      }
    } else if (objKind === 'recover') {
      missionExtras.caseInfo = { label: objective.meta.targetName };
      missionExtras.case = { label: objective.meta.targetName, x: anchorPt.x, y: anchorPt.y, floor: targetFloor, depth: depthOfY(anchorPt.y) };
      /* 携带体（旧 tinhouse 模式）：样本旁的敌人转为 escape 行为 */
      var carrierIdx = -1;
      for (var ci = 0; ci < enemies.length; ci++) {
        if (enemies[ci].floor === targetFloor && enemies[ci].behavior === 'standard') { carrierIdx = ci; break; }
      }
      if (carrierIdx >= 0) {
        enemies[carrierIdx].behavior = 'escape';
        enemies[carrierIdx].role = 'carrier';
        enemies[carrierIdx].patrol = null;
        enemies[carrierIdx].ambush = false;
        enemies[carrierIdx].x = clamp(anchorPt.x + 2.4, ROOM.x + 4, ROOM.x + ROOM.w - 4);
        enemies[carrierIdx].y = clamp(anchorPt.y + 2.4, ROOM.y + 4, ROOM.y + ROOM.h - 4);
      }
    } else if (objKind === 'sabotage') {
      missionExtras.sabotageInfo = { label: objective.meta.targetName, x: anchorPt.x, y: anchorPt.y, floor: targetFloor };
    }

    /* 8) 统一撤离（决策 #13）：目标完成后撤到任一入口 */
    var escape;
    if (objKind === 'capture') {
      escape = { mode: 'unified', label: '任一出口', entryId: null, timer: 3, carrier: 'HVT' };
    } else if (objKind === 'recover') {
      escape = { mode: 'unified', label: '任一出口', entryId: null, timer: 3, carrier: 'E1' };
    } else {
      escape = { mode: 'unified', label: '任一出口', entryId: null };
    }

    /* 9) 行动代号：主题词 × 随机序号 */
    var oi = randInt(rng, 0, OP_WORDS.length - 1);
    var seq = randInt(rng, 7, 89);
    var opName = '行动' + OP_WORDS[oi] + OP_NOUNS[randInt(rng, 0, OP_NOUNS.length - 1)];
    var codename = CODE_WORDS[oi] + '-' + CODE_NOUNS[randInt(rng, 0, CODE_NOUNS.length - 1)] + ' ' + seq;

    var night = chance(rng, themes[0].night);
    var totalEnemies = enemies.length;
    var armedMin = Math.max(1, Math.round(totalEnemies * 0.7));

    /* 情报 */
    var notes = [];
    notes.push('楼层剖面：共 ' + floorCount + ' 层（' + themes.map(function (t) { return t.name; }).join(' / ') + '），每层 126×69 单位。');
    notes.push('突入点仅在 1 层（' + shells[0].entries.length + ' 处）；层间靠楼梯井连通，穿越约需 3 秒。');
    var darkFloors = [];
    shells.forEach(function (shell, di) {
      if (shell.darkZone) darkFloors.push('F' + (di + 1));
    });
    if (darkFloors.length) notes.push('侦察显示 ' + darkFloors.join('、') + ' 存在照明失效区（暗区）：视距受限、命中下降。');
    else notes.push('各层照明完好，未发现暗区。');
    if (isBoss) notes.push('侦察捕捉到大型信号：最后一层疑似存在收容体级目标（BOSS）。');
    notes.push('临时掩体与敌方布防每次行动不同，进入前只能确认大致分布。');

    /* 组装 mission */
    var typeMap = {
      rescue: { type: 'rescue', typeLabel: '异常收容 · 救援' },
      capture: { type: 'capture', typeLabel: '异常收容 · 核心处置' },
      clear: { type: 'clear', typeLabel: '异常收容 · 区域清除' },
      recover: { type: 'clear', typeLabel: '异常收容 · 样品回收' },
      sabotage: { type: 'purge', typeLabel: '异常收容 · 设备破坏' }
    };
    var tm = typeMap[objKind];
    var clockH = randInt(rng, 0, 23);
    var clockM = pick(rng, ['00', '10', '20', '30', '40', '50']);
    var mission = {
      id: 'gen-' + String(seed),
      gen: true,
      op: opName,
      codename: codename,
      scene: 'img/scene_atrium_px.jpg',
      type: tm.type,
      typeLabel: tm.typeLabel,
      difficulty: clamp(1 + Math.round(floorCount / 2), 1, 3),
      location: '异常管理部 · 多层设施（' + themes[0].suffix + '）',
      clock: (clockH < 10 ? '0' + clockH : String(clockH)) + ':' + clockM,
      night: night,
      budget: randInt(rng, 9, 11),
      areaMode: true,
      objective: objective.meta,
      intel: {
        confidence: pick(rng, ['中等', '较高']),
        armedMin: armedMin,
        armedMax: totalEnemies,
        notes: notes
      },
      briefing: buildBriefing(objective, floorCount, isBoss),
      narrative: buildNarrative(),
      blastRisk: objKind === 'rescue' || objKind === 'capture',
      spawnCount: [totalEnemies, totalEnemies],
      features: [],
      pool: ENEMY_POOL,
      floors: [],
      enemies: enemies,
      escape: escape,
      boss: boss ? { floor: boss.floor, label: boss.label } : null
    };

    if (opts.content && opts.content.revision > 0) {
      mission.contentRevision = opts.content.revision;
      if (opts.content.brief && opts.content.brief[objKind]) {
        mission.contentBrief = opts.content.brief[objKind];
      }
    }

    /* 首层 layout/entries/overwatch 兼容别名 */
    mission.layout = buildLayout(shells[0], 'F1 · ' + themes[0].name);
    mission.entries = shells[0].entries;
    mission.overwatch = {
      available: true,
      label: '设施桁架',
      x: ROOM.x + ROOM.w - 10, y: ROOM.y + 6,
      note: '观察手占据设施顶部桁架，可支援首层作战。'
    };

    /* floors 结构 */
    for (var ff = 0; ff < floorCount; ff++) {
      mission.floors.push({
        index: ff,
        name: 'F' + (ff + 1) + ' · ' + themes[ff].name,
        theme: themes[ff].id,
        layout: buildLayout(shells[ff], 'F' + (ff + 1) + ' · ' + themes[ff].name),
        entries: shells[ff].entries,
        stairs: shells[ff].stairs,
        darkZones: shells[ff].darkZone ? [shells[ff].darkZone] : []
      });
    }

    if (missionExtras.hostage) mission.hostage = missionExtras.hostage;
    if (missionExtras.hvt) mission.hvt = missionExtras.hvt;
    if (missionExtras.case) mission.case = missionExtras.case;
    if (missionExtras.hostageInfo) mission.hostageInfo = missionExtras.hostageInfo;
    if (missionExtras.hvtInfo) mission.hvtInfo = missionExtras.hvtInfo;
    if (missionExtras.caseInfo) mission.caseInfo = missionExtras.caseInfo;
    if (missionExtras.sabotageInfo) mission.sabotageInfo = missionExtras.sabotageInfo;

    return mission;
  }

  function buildLayout(shell, label) {
    return {
      room: { x: ROOM.x, y: ROOM.y, w: ROOM.w, h: ROOM.h },
      walls: shell.walls,
      covers: shell.covers || [],
      labels: [{ x: ROOM.x + ROOM.w / 2, y: ROOM.y - 2.6, text: label, cls: 'area' }]
    };
  }

  /* 单层装配：锚点 → 掩体 → 敌位 → flood 连通校验（失败重掷） */
  function assembleFloor(rng, shell, needEnemies, needAnchor, anchorFar, coverBias) {
    var lastErr = '';
    for (var attempt = 0; attempt <= MAX_REGEN; attempt++) {
      var fdef = {
        index: shell.index,
        theme: shell.theme,
        walls: shell.walls,
        entries: shell.entries,
        stairs: shell.stairs,
        darkZone: shell.darkZone,
        covers: [],
        anchor: null,
        enemySpots: null
      };
      var anchor = null;
      if (needAnchor) {
        /* 锚点先定，掩体为它让位 */
        anchor = placeAnchor(rng, [], fdef.walls, fdef.entries, fdef.stairs, anchorFar);
      }
      fdef.covers = placeCovers(rng, shell.theme, fdef.walls, fdef.entries, fdef.darkZone, anchor ? [anchor] : [], coverBias, fdef.stairs);
      if (fdef.covers.length < MIN_COVERS) { lastErr = 'covers<' + MIN_COVERS; continue; }
      if (anchor) fdef.anchor = anchor;
      if (needEnemies > 0) {
        fdef.enemySpots = placeEnemySpots(rng, fdef, fdef.covers, anchor, needEnemies);
      }
      if (!floorConnected(fdef)) { lastErr = 'conn:' + (fdef.connErr || '?'); continue; }
      /* 成功后回写 shell，供 buildLayout / 主流程取用 */
      shell.covers = fdef.covers;
      shell.anchor = fdef.anchor;
      return fdef;
    }
    throw new Error('floor ' + shell.index + ' 校验失败（' + lastErr + '），重掷 ' + MAX_REGEN + ' 次仍未通过');
  }

  function inRect(p, r) {
    return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  }

  function coverValueAt(pos, covers) {
    var best = 0;
    covers.forEach(function (c) {
      var d = pointRectDist(pos.x, pos.y, c);
      if (d < 2.6) best = Math.max(best, 1 - d / 2.6);
    });
    return Math.round(best * 0.3 * 100) / 100;
  }

  /* 巡逻路径：2~4 个净空点 */
  function makePatrol(rng, fdef, from) {
    var room = ROOM;
    var solids = fdef.walls.concat(fdef.covers || []);
    var pts = [{ x: from.x, y: from.y }];
    for (var i = 0; i < 3; i++) {
      for (var a = 0; a < 24; a++) {
        var x = room.x + 6 + rng() * (room.w - 12);
        var y = room.y + 6 + rng() * (room.h - 12);
        var bad = false;
        for (var j = 0; j < solids.length; j++) {
          if (pointRectDist(x, y, solids[j]) < 2) { bad = true; break; }
        }
        for (var k = 0; k < fdef.stairs.length; k++) {
          if (dist(fdef.stairs[k].x + 3, fdef.stairs[k].y + 3, x, y) < 3.5) { bad = true; break; }
        }
        if (!bad) { pts.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }); break; }
      }
      if (pts.length >= 4) break;
    }
    return pts.length > 1 ? pts : null;
  }

  /* ---------- 目标文案 ---------- */

  function buildObjective(rng, kind, floorCount) {
    var targetFloor = chance(rng, 0.6)
      ? floorCount - 1
      : randInt(rng, 0, floorCount - 1);
    var meta = { title: '', text: '', targetName: '', kind: kind, floor: targetFloor };
    if (kind === 'rescue') {
      meta.targetName = pick(rng, HOSTAGE_NAMES);
      meta.title = '救出被困人员';
      meta.text = '被困者在 F' + (targetFloor + 1) + ' 层。救出被困者并清除全部收容体，随后从任一入口统一撤离。';
    } else if (kind === 'capture') {
      meta.targetName = pick(rng, HVT_NAMES);
      meta.title = '控制目标载体';
      meta.text = '控制位于 F' + (targetFloor + 1) + ' 层的' + meta.targetName + '，清除其余收容体，阻止其从任何出口脱离。';
    } else if (kind === 'clear') {
      meta.targetName = '全部收容体';
      meta.title = '歼灭清场';
      meta.text = '清除设施内全部收容体信号，逐层推进，确保 F1 至 F' + floorCount + ' 无活动威胁。';
    } else if (kind === 'recover') {
      meta.targetName = '异常样本箱';
      meta.title = '回收样本箱';
      meta.text = '样本箱位于 F' + (targetFloor + 1) + ' 层。清除护卫，回收样本箱，阻止携带体脱离设施。';
    } else {
      meta.targetName = '渗漏源设备';
      meta.title = '破坏渗漏设备';
      meta.text = '找到 F' + (targetFloor + 1) + ' 层的渗漏源设备并将其摧毁，清除沿途全部收容体。';
    }
    return { kind: kind, targetFloor: targetFloor, meta: meta };
  }

  function buildBriefing(objective, floorCount, isBoss) {
    var lines = [];
    lines.push('侦察确认目标位于 F' + (objective.targetFloor + 1) + ' 层，设施共 ' + floorCount + ' 层，靠楼梯井连通。');
    lines.push('突入点在 1 层；目标完成后从任一入口统一撤离。');
    lines.push(objective.meta.text);
    if (isBoss) lines.push('注意：最后一层存在大型收容体信号，交火烈度将显著上升。');
    return lines;
  }

  function buildNarrative() {
    return {
      approach: '小队抵达设施外围。侦察链路已建立，布防确认以现场为准。',
      room: '多层设施内部比简报描述的更乱。楼梯井方向的回声表明威胁分布在多个楼层。',
      success: '目标完成。设施内威胁清除，小队从就近入口撤离。',
      fail: '行动失败，目标未能完成。'
    };
  }

  /* ---------- 校验（供测试与运行时快速自检） ---------- */

  function validate(mission) {
    var errors = [];
    var TAC = getTAC();
    if (!mission.floors || mission.floors.length < 2 || mission.floors.length > 4) {
      errors.push('楼层数必须在 2~4');
      return { ok: false, errors: errors };
    }
    for (var i = 0; i < mission.floors.length; i++) {
      var f = mission.floors[i];
      if (!f.layout.covers || f.layout.covers.length < MIN_COVERS) errors.push('F' + (i + 1) + ' 掩体不足');
      /* 楼梯链：i 与 i+1 必须有同坐标竖井 */
      if (i < mission.floors.length - 1) {
        var ok = false;
        for (var a = 0; a < f.stairs.length; a++) {
          for (var b = 0; b < mission.floors[i + 1].stairs.length; b++) {
            var sa = f.stairs[a], sb = mission.floors[i + 1].stairs[b];
            if (sa.x === sb.x && sa.y === sb.y &&
                sa.toFloors.indexOf(i + 1) >= 0 && sb.toFloors.indexOf(i) >= 0) ok = true;
          }
        }
        if (!ok) errors.push('F' + (i + 1) + '→F' + (i + 2) + ' 楼梯链断裂');
      }
      if (TAC && f.layout.covers.length) {
        var space = TAC.createSpace(f.layout);
        var seeds = [];
        f.stairs.forEach(function (s) { seeds.push({ x: s.x + s.w / 2, y: s.y + s.h / 2 }); });
        f.entries.forEach(function (e) {
          var v = inwardOf(e);
          seeds.push({ x: e.x + v.x * 3, y: e.y + v.y * 3 });
        });
        if (seeds.length) {
          var reach = floodReach(space, seeds);
          /* 掩体四边中点任一可达即可（AI 掩体评估的可用性底盘）。
             判定走「网格可达集 + 引擎寻路」双口径，与生成期完全一致：
             网格只认格点，掩体边中点常落在两格之间，单靠 reached 会误报。 */
          for (var c = 0; c < f.layout.covers.length; c++) {
            var cov = f.layout.covers[c];
            var mids = [
              { x: cov.x + cov.w / 2, y: cov.y - 2 },
              { x: cov.x + cov.w / 2, y: cov.y + cov.h + 2 },
              { x: cov.x - 2, y: cov.y + cov.h / 2 },
              { x: cov.x + cov.w + 2, y: cov.y + cov.h / 2 }
            ];
            var sideOk = false;
            for (var sv = 0; sv < mids.length && !sideOk; sv++) {
              var pt = mids[sv];
              if (pt.x < f.layout.room.x + 2 || pt.y < f.layout.room.y + 2 ||
                  pt.x > f.layout.room.x + f.layout.room.w - 2 ||
                  pt.y > f.layout.room.y + f.layout.room.h - 2) continue;
              if (reach(pt.x, pt.y)) sideOk = true;
              else if (space.findPath(seeds[0].x, seeds[0].y, pt.x, pt.y)) sideOk = true;
            }
            if (!sideOk) { errors.push('F' + (i + 1) + ' 存在不可达区域'); break; }
          }
        }
      }
    }
    (mission.enemies || []).forEach(function (en) {
      if (en.floor < 0 || en.floor >= mission.floors.length) errors.push('敌人层号越界');
    });
    if (mission.hostage && (mission.hostage.floor < 0 || mission.hostage.floor >= mission.floors.length)) errors.push('人质层号越界');
    if (mission.hvt && (mission.hvt.floor < 0 || mission.hvt.floor >= mission.floors.length)) errors.push('目标层号越界');
    if (mission.case && (mission.case.floor < 0 || mission.case.floor >= mission.floors.length)) errors.push('样本箱层号越界');
    return { ok: errors.length === 0, errors: errors };
  }

  var api = { generate: generate, validate: validate, ROOM: ROOM, THEMES: THEMES, SKELETONS: SKELETONS, OBJECTIVE_POOL: OBJECTIVE_POOL };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBGen = api;
  }
})(typeof self !== 'undefined' ? self : this);
