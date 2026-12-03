/* 破门时刻 · 战术空间层
 * 纯数学，无 DOM：网格占位、视线、A* 寻路、掩体评估、站位生成。
 * 引擎用它算命中，演出层用它放人——两边必须读同一份坐标，否则画面与结算会错位。
 */
(function (root) {
  'use strict';

  var STEP = 1.5;        /* 网格步长（世界单位） */
  var UNIT_R = 1.15;     /* 单位半径，用于障碍膨胀 */
  /* 掩体一律按“可探头射击”处理，只有承重隔断真正挡死视线。
   否则四个人会轮流卡在看不见人的角落，射击回合被大量浪费。 */
  var TALL_COVER = {};

  /* 平衡系数集中在这里，方便整体收敛而不动逻辑 */
  var TUNE = {
    coverMax: 0.30,      /* 贴掩体且方向正对时的最大命中削减 */
    coverFalloff: 3.0,   /* 离开掩体多远后掩体失效 */
    rayGrazing: 2.2,     /* 射线掠过掩体多近才算"被挡" */
    distUnit: 0.0022,    /* 每超出舒适距离 1 单位命中衰减 */
    distFree: 9,         /* 舒适射程 */
    distMax: 0.16,       /* 距离惩罚上限 */
    flankHard: 0.08,     /* 侧后（>100°）加成 */
    flankSoft: 0.04,     /* 侧翼（>55°）加成 */
    flankAngleHard: 100,
    flankAngleSoft: 55,
    suppress: 0.07,      /* 被压制目标更易命中 */
    moving: 0.07         /* 移动中射击的惩罚 */
  };

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function dist(ax, ay, bx, by) {
    var dx = ax - bx, dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function pointRectDist(px, py, r) {
    var dx = Math.max(r.x - px, 0, px - (r.x + r.w));
    var dy = Math.max(r.y - py, 0, py - (r.y + r.h));
    return Math.sqrt(dx * dx + dy * dy);
  }

  function rectOverlap(a, b, pad) {
    pad = pad || 0;
    return a.x - pad < b.x + b.w && a.x + a.w + pad > b.x &&
      a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;
  }

  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  /* 线段到矩形的最短距离：采样足够密即可，矩形最小边 3 单位，
     0.55 步长不会漏掉擦边情况。 */
  function segRectDist(ax, ay, bx, by, r) {
    var d = dist(ax, ay, bx, by);
    var n = Math.max(2, Math.ceil(d / 0.55));
    var best = 999;
    for (var i = 0; i <= n; i++) {
      var k = i / n;
      var px = ax + (bx - ax) * k;
      var py = ay + (by - ay) * k;
      var pd = pointRectDist(px, py, r);
      if (pd < best) best = pd;
      if (best <= 0) return 0;
    }
    return best;
  }

  function inwardOf(entry) {
    if (!entry) return { x: 0, y: -1 };
    if (entry.arrow === 'up') return { x: 0, y: -1 };
    if (entry.arrow === 'right') return { x: 1, y: 0 };
    if (entry.arrow === 'left') return { x: -1, y: 0 };
    if (entry.arrow === 'down') return { x: 0, y: 1 };
    return { x: 0, y: -1 };
  }

  /* 破门前的待命位：贴入口外侧，沿入口法线横向展开 */
  function placeOutside(layout, entry, index, count) {
    var v = inwardOf(entry);
    var p = { x: -v.y, y: v.x };
    var spread = (index - (count - 1) / 2) * 6.4;
    return {
      x: clamp(entry.x - v.x * 3.4 + p.x * spread, 2, 98),
      y: clamp(entry.y - v.y * 3.4 + p.y * spread, 2, 62)
    };
  }

  /* 破门瞬间的入房位 */
  function placeInside(space, entry, index, count) {
    var v = inwardOf(entry);
    var p = { x: -v.y, y: v.x };
    var spread = (index - (count - 1) / 2) * 6.8;
    var room = space.room;
    var pt = {
      x: clamp(entry.x + v.x * 4.6 + p.x * spread, room.x + 2, room.x + room.w - 2),
      y: clamp(entry.y + v.y * 4.6 + p.y * spread, room.y + 2, room.y + room.h - 2)
    };
    return space.nearestFree(pt.x, pt.y);
  }

  /* ---------- 空间 ---------- */

  function createSpace(layout) {
    var room = layout.room;
    var walls = layout.walls || [];
    var covers = layout.covers || [];
    var cols = Math.floor(room.w / STEP) + 1;
    var rows = Math.floor(room.h / STEP) + 1;

    var MOVE = 1, SIGHT = 2;
    var cell = [];
    var i;
    for (i = 0; i < cols * rows; i++) cell[i] = 0;

    /* 格子只给 A* 用：格矩形与膨胀矩形相交即标记，宁保守勿漏。
       真正对外暴露的 blocked/blocksSight 走精确几何，避免网格误差。 */
    function markRect(r, moveBit, sightBit) {
      var pad = UNIT_R + STEP * 0.5;
      var gx0 = Math.max(0, Math.floor((r.x - pad - room.x) / STEP));
      var gx1 = Math.min(cols - 1, Math.ceil((r.x + r.w + pad - room.x) / STEP));
      var gy0 = Math.max(0, Math.floor((r.y - pad - room.y) / STEP));
      var gy1 = Math.min(rows - 1, Math.ceil((r.y + r.h + pad - room.y) / STEP));
      for (var gy = gy0; gy <= gy1; gy++) {
        for (var gx = gx0; gx <= gx1; gx++) {
          var wx = room.x + gx * STEP;
          var wy = room.y + gy * STEP;
          if (pointRectDist(wx, wy, r) > pad) continue;
          cell[gx + gy * cols] |= moveBit | sightBit;
        }
      }
    }

    walls.forEach(function (w) { markRect(w, MOVE, SIGHT); });
    covers.forEach(function (c) {
      /* 集装箱与罐体是高的，挡视线；箱子、控制台、担架只挡移动 */
      markRect(c, MOVE, TALL_COVER[c.kind] ? SIGHT : 0);
    });

    var moveRects = walls.concat(covers);
    var sightRects = walls.concat(covers.filter(function (c) { return TALL_COVER[c.kind]; }));

    function gxOf(x) { return clamp(Math.round((x - room.x) / STEP), 0, cols - 1); }
    function gyOf(y) { return clamp(Math.round((y - room.y) / STEP), 0, rows - 1); }
    function wxOf(gx) { return room.x + gx * STEP; }
    function wyOf(gy) { return room.y + gy * STEP; }

    function at(gx, gy) {
      if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return MOVE | SIGHT;
      return cell[gx + gy * cols];
    }

    /* 精确判定：障碍只有十来个矩形，直接遍历比查表还快 */
    function blockedAt(x, y, pad) {
      var need = UNIT_R + (pad || 0);
      for (var i = 0; i < moveRects.length; i++) {
        if (pointRectDist(x, y, moveRects[i]) < need) return true;
      }
      return false;
    }

    function blocked(x, y) {
      return blockedAt(x, y, 0);
    }

    /* 可达集：和 A* 共用同一张网格、同一套膨胀与禁穿角规则，返回 reach(x, y)。
       生成期连通校验、死区判定、通道检查统一走这里——以前这里和 A* 各有一套
       几何实现（一个吃 1.9 膨胀，一个吃精确几何），于是同一张图会得出
       「生成说通、校验说死」两套结论，整队卡在楼下查不出来。 */
    function reachSet(seeds) {
      var seen = new Uint8Array(cols * rows);
      var queue2 = [], head = 0, si, i;
      for (i = 0; i < seeds.length; i++) {
        /* 种子落进膨胀区时按 A* 同一套吸附口径推出去（半径 3 圈、不许穿墙） */
        var sp = gridNearestFree(seeds[i].x, seeds[i].y);
        si = gxOf(sp.x) + gyOf(sp.y) * cols;
        if (seen[si]) continue;
        seen[si] = 1;
        queue2.push(si);
      }
      while (head < queue2.length) {
        var cur = queue2[head++];
        var cx = cur % cols, cy = (cur - cx) / cols;
        for (var dy = -1; dy <= 1; dy++) {
          for (var dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            var nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            var ni = nx + ny * cols;
            if (seen[ni]) continue;
            if (at(nx, ny) & MOVE) continue;
            if (dx && dy && ((at(cx + dx, cy) & MOVE) || (at(cx, cy + dy) & MOVE))) continue;
            seen[ni] = 1;
            queue2.push(ni);
          }
        }
      }
      return function (x, y) { return !!seen[gxOf(x) + gyOf(y) * cols]; };
    }

    function blocksSight(x, y) {
      for (var i = 0; i < sightRects.length; i++) {
        var r = sightRects[i];
        if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) return true;
      }
      return false;
    }

    /* 视线：沿线段按 0.7 格采样，起终点本身不算遮挡 */
    function sight(ax, ay, bx, by) {
      var d = dist(ax, ay, bx, by);
      if (d < 0.5) return true;
      var n = Math.ceil(d / 0.7);
      for (var k = 1; k < n; k++) {
        var t = k / n;
        if (blocksSight(ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
      }
      return true;
    }

    /* 把点从障碍里推出来：八向试探，逐步放大半径 */
    function nearestFree(x, y) {
      if (!blocked(x, y)) return { x: x, y: y };
      for (var r = 1; r <= 14; r += 1) {
        for (var a = 0; a < 8; a++) {
          var ang = a * Math.PI / 4;
          var nx = clamp(x + Math.cos(ang) * r, room.x + 1.2, room.x + room.w - 1.2);
          var ny = clamp(y + Math.sin(ang) * r, room.y + 1.2, room.y + room.h - 1.2);
          if (!blocked(nx, ny)) return { x: nx, y: ny };
        }
      }
      return { x: room.x + room.w / 2, y: room.y + room.h / 2 };
    }

    /* 网格吸附：nearestFree 只按精确几何推点，可能把终点留在「网格膨胀区」
       里。此时 A* 的终点格是 MOVE，且周围 8 格全 MOVE，收尾判定永远不成立，
       整条路径返回 null——实测楼梯井紧贴掩体时全队卡在楼下不上楼。
       吸附半径 8 圈（12 单位）足以跨过隔断墙：目标被封在死区时总能"找到"
       隔壁的可走格，于是生成期校验把死区判成可达、引擎也把死区当成目的地。
       8 圈还会把起点"传送"出窄口壁龛——A* 从壁龛外出发，自然四通八达。
       膨胀区厚度只有 1.9，2 圈足够，取 3 圈（4.5 单位）留余量。 */
    function gridNearestFree(x, y) {
      var gx = gxOf(x), gy = gyOf(y);
      if (gx >= 0 && gy >= 0 && gx < cols && gy < rows && !(at(gx, gy) & MOVE)) return { x: x, y: y };
      for (var r = 1; r <= 3; r++) {
        for (var a = 0; a < 16; a++) {
          var ang = a * Math.PI / 8;
          var nx = Math.round(gx + Math.cos(ang) * r), ny = Math.round(gy + Math.sin(ang) * r);
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          if (at(nx, ny) & MOVE) continue;
          /* 吸附不许穿墙：候选点必须能沿精确几何直线走到原点，否则宁可放弃 */
          if (!walkable(wxOf(nx), wyOf(ny), x, y)) continue;
          return { x: wxOf(nx), y: wyOf(ny) };
        }
      }
      return { x: x, y: y };
    }

    /* ---------- A* ---------- */
    /* 网格只有 1.5k 格，二叉堆足够；路径再做一次拉直，避免锯齿移动 */
    /* v3.5.0：可选 opts.blockers 把「人」也当障碍。以前寻路只认墙和掩体，
       敌我身体在寻路里等于空气，于是两个人可以走同一个坐标穿过去。
       gap = 身体半径之和再留的余量；引擎传 2.1 左右，比接触停步距离略小。 */
    function findPath(ax, ay, bx, by, opts) {
      var ax0 = ax, ay0 = ay, bx0 = bx, by0 = by;
      var bodies = (opts && opts.blockers && opts.blockers.length) ? opts.blockers : null;
      var bodyR = (opts && opts.bodyR) || UNIT_R;
      var avoidD = bodyR + ((opts && opts.gap != null) ? opts.gap : 0.95);
      var avoidSq = avoidD * avoidD;

      function bodyHot(x, y) {
        if (!bodies) return false;
        for (var bi = 0; bi < bodies.length; bi++) {
          var b = bodies[bi];
          var bdx = x - b.x, bdy = y - b.y;
          if (bdx * bdx + bdy * bdy < avoidSq) return true;
        }
        return false;
      }
      /* 线段采样：拉直后的长边可能整段擦着身体过去，只查端点不够 */
      function segBodyHot(sx, sy, tx2, ty2) {
        if (!bodies) return false;
        var dxs = tx2 - sx, dys = ty2 - sy;
        var len = Math.sqrt(dxs * dxs + dys * dys);
        var steps = Math.max(1, Math.ceil(len / 0.7));
        for (var s = 0; s <= steps; s++) {
          var t = steps ? s / steps : 0;
          if (bodyHot(sx + dxs * t, sy + dys * t)) return true;
        }
        return false;
      }

      /* 贴墙站位会让起点落进膨胀区，先推到最近可站点再寻路 */
      var s = nearestFree(ax, ay);
      var t = nearestFree(bx, by);
      s = gridNearestFree(s.x, s.y);
      t = gridNearestFree(t.x, t.y);
      ax = s.x; ay = s.y; bx = t.x; by = t.y;
      var sx = gxOf(ax), sy = gyOf(ay), tx = gxOf(bx), ty = gyOf(by);
      if (sx === tx && sy === ty) return [{ x: bx, y: by }];
      var total = cols * rows;
      var gScore = new Array(total);
      var from = new Array(total);
      var closed = new Uint8Array(total);
      var heap = [];

      function hPush(idx, f) {
        heap.push({ i: idx, f: f });
        var n = heap.length - 1;
        while (n > 0) {
          var p = (n - 1) >> 1;
          if (heap[p].f <= heap[n].f) break;
          var tmp = heap[p]; heap[p] = heap[n]; heap[n] = tmp;
          n = p;
        }
      }
      function hPop() {
        var top = heap[0];
        var last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          var n = 0;
          for (;;) {
            var l = n * 2 + 1, r = l + 1, m = n;
            if (l < heap.length && heap[l].f < heap[m].f) m = l;
            if (r < heap.length && heap[r].f < heap[m].f) m = r;
            if (m === n) break;
            var tmp = heap[m]; heap[m] = heap[n]; heap[n] = tmp;
            n = m;
          }
        }
        return top.i;
      }

      var startIdx = sx + sy * cols;
      var goalIdx = tx + ty * cols;
      gScore[startIdx] = 0;
      hPush(startIdx, 0);
      var guard = 0;
      var guardMax = total * 8;
      var reached = -1;
      while (heap.length && guard++ < guardMax) {
        var cur = hPop();
        if (closed[cur]) continue;
        var cx = cur % cols, cy = (cur - cx) / cols;
        if (cur === goalIdx) { reached = cur; break; }
        /* 目标格可能因为网格保守标记被判死，只要相邻格能精确走到真实目标就收尾 */
        if (cur !== startIdx && Math.abs(cx - tx) <= 1 && Math.abs(cy - ty) <= 1 &&
            walkable(wxOf(cx), wyOf(cy), bx, by) && !bodyHot(bx, by) &&
            !segBodyHot(wxOf(cx), wyOf(cy), bx, by)) {
          reached = cur;
          break;
        }
        closed[cur] = 1;
        for (var dy = -1; dy <= 1; dy++) {
          for (var dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            var nx2 = cx + dx, ny2 = cy + dy;
            if (nx2 < 0 || ny2 < 0 || nx2 >= cols || ny2 >= rows) continue;
            if (at(nx2, ny2) & MOVE) continue;
            /* 身体占住的格子直接丢弃，路径自然会绕开 */
            if (bodyHot(wxOf(nx2), wyOf(ny2))) continue;
            /* 对角穿墙角要禁止，否则会从两个掩体缝隙里穿过去 */
            if (dx && dy && ((at(cx + dx, cy) & MOVE) || (at(cx, cy + dy) & MOVE))) continue;
            var nIdx = nx2 + ny2 * cols;
            if (closed[nIdx]) continue;
            var cost = gScore[cur] + (dx && dy ? 1.4142 : 1);
            if (gScore[nIdx] === undefined || cost < gScore[nIdx]) {
              gScore[nIdx] = cost;
              from[nIdx] = cur;
              var hx = Math.abs(nx2 - tx), hy = Math.abs(ny2 - ty);
              hPush(nIdx, cost + Math.max(hx, hy) + 0.4142 * Math.min(hx, hy));
            }
          }
        }
      }

      if (reached < 0) {
        /* 身体把路彻底堵死时退回「只认墙」的老口径：宁可走到贴身再停步，
           也不要因为一个人挡门就整队原地不动。 */
        if (bodies) return findPath(ax0, ay0, bx0, by0);
        return null;
      }
      var pts = [];
      var walk = reached;
      var limit = 0;
      while (walk !== startIdx && limit++ < total) {
        var wgx = walk % cols, wgy = (walk - wgx) / cols;
        pts.push({ x: wxOf(wgx), y: wyOf(wgy) });
        walk = from[walk];
        if (walk === undefined) break;
      }
      pts.reverse();
      pts.push({ x: bx, y: by });
      return smooth(pts, segBodyHot);
    }

    /* 拉直：能直达就跳过中间点，路径越短移动越自然 */
    function smooth(pts, segBodyHot) {
      if (pts.length <= 2) return pts;
      var out = [];
      var cur = { x: pts[0].x, y: pts[0].y };
      var idx = 1;
      while (idx < pts.length) {
        var far = idx;
        for (var probe = pts.length - 1; probe > idx; probe--) {
          if (walkable(cur.x, cur.y, pts[probe].x, pts[probe].y) &&
              !(segBodyHot && segBodyHot(cur.x, cur.y, pts[probe].x, pts[probe].y))) { far = probe; break; }
        }
        out.push(pts[far]);
        cur = pts[far];
        idx = far + 1;
      }
      return out;
    }

    /* 走位可达性：与视线不同，这里还要检查身体宽度，并留一点余量 */
    function walkable(ax, ay, bx, by) {
      var d = dist(ax, ay, bx, by);
      var n = Math.max(2, Math.ceil(d / 0.9));
      for (var k = 1; k < n; k++) {
        var t = k / n;
        if (blockedAt(ax + (bx - ax) * t, ay + (by - ay) * t, 0.14)) return false;
      }
      return true;
    }

    /* ---------- 掩体评估 ---------- */

    /* 站在 (px,py)、威胁来自 (fx,fy) 时，能吃到多少掩体。
       只看"射线是否紧贴掩体"和"人是否贴着掩体"，不做方向性猜测。 */
    function coverAt(px, py, fx, fy, opts) {
      opts = opts || {};
      var best = 0;
      for (var i = 0; i < covers.length; i++) {
        var c = covers[i];
        var dPoint = pointRectDist(px, py, c);
        if (dPoint > TUNE.coverFalloff) continue;
        var dRay = segRectDist(px, py, fx, fy, c);
        if (dRay > TUNE.rayGrazing) continue;
        var near = 1 - dPoint / TUNE.coverFalloff;
        var graze = 1 - dRay / TUNE.rayGrazing;
        var s = near * graze;
        if (s > best) best = s;
      }
      return clamp(best, 0, 1);
    }

    /* 掩体四边的可站位置，供 AI 挑点 */
    function coverSpots() {
      var spots = [];
      covers.forEach(function (c, ci) {
        var cx = c.x + c.w / 2, cy = c.y + c.h / 2;
        var pad = 1.9;
        var cand = [
          { x: cx, y: c.y - pad, side: 'n' },
          { x: cx, y: c.y + c.h + pad, side: 's' },
          { x: c.x - pad, y: cy, side: 'w' },
          { x: c.x + c.w + pad, y: cy, side: 'e' }
        ];
        cand.forEach(function (p) {
          if (p.x < room.x + 1.5 || p.y < room.y + 1.5 ||
              p.x > room.x + room.w - 1.5 || p.y > room.y + room.h - 1.5) return;
          if (blocked(p.x, p.y)) return;
          var blockedByOther = false;
          for (var j = 0; j < covers.length; j++) {
            if (j === ci) continue;
            if (pointRectDist(p.x, p.y, covers[j]) < 1.3) { blockedByOther = true; break; }
          }
          if (blockedByOther) return;
          spots.push({ x: p.x, y: p.y, coverId: ci, side: p.side });
        });
      });
      return spots;
    }

    function zoneOf(x, y) {
      if (y <= room.y + 16) return 'far';
      if (y >= room.y + 28) return 'near';
      return 'mid';
    }

    /* 随机落点：用于巡逻与增援的候选目标 */
    function randomPoint(rng, filter) {
      for (var k = 0; k < 40; k++) {
        var x = room.x + 3 + rng() * (room.w - 6);
        var y = room.y + 3 + rng() * (room.h - 6);
        if (blocked(x, y)) continue;
        if (filter && !filter(x, y)) continue;
        return { x: x, y: y };
      }
      return null;
    }

    return {
      room: room, walls: walls, covers: covers, cols: cols, rows: rows,
      blocked: blocked, blocksSight: blocksSight, sight: sight,
      nearestFree: nearestFree, findPath: findPath, walkable: walkable, reachSet: reachSet,
      coverAt: coverAt, coverSpots: coverSpots, zoneOf: zoneOf, randomPoint: randomPoint
    };
  }

  /* ---------- 战术评分 ---------- */

  /* 攻击方位置修正：距离、掩体、侧翼、压制、移动中射击 */
  function attackMods(space, attacker, target) {
    var out = { dist: 0, cover: 0, flank: 0, suppress: 0, moving: 0, total: 0 };
    var d = dist(attacker.x, attacker.y, target.x, target.y);
    out.dist = -clamp((d - TUNE.distFree) * TUNE.distUnit, 0, TUNE.distMax);

    var cv = space.coverAt(target.x, target.y, attacker.x, attacker.y);
    out.cover = -cv * TUNE.coverMax;

    if (target.facing !== undefined && target.facing !== null) {
      var toAttacker = Math.atan2(attacker.y - target.y, attacker.x - target.x);
      var rel = Math.abs(normAngle(toAttacker - target.facing)) * 180 / Math.PI;
      if (rel > TUNE.flankAngleHard) out.flank = TUNE.flankHard;
      else if (rel > TUNE.flankAngleSoft) out.flank = TUNE.flankSoft;
    }

    out.suppress = (target.suppressed || 0) * TUNE.suppress;
    out.moving = attacker.moved ? -TUNE.moving : 0;
    out.total = out.dist + out.cover + out.flank + out.suppress + out.moving;
    return out;
  }

  /* 敌方同样吃侧翼惩罚：站在我方的包围里更危险 */
  function defenseMods(space, defender, threat) {
    var out = { cover: 0, flank: 0 };
    var cv = space.coverAt(defender.x, defender.y, threat.x, threat.y);
    out.cover = cv * TUNE.coverMax;
    if (defender.facing !== undefined && defender.facing !== null) {
      var toThreat = Math.atan2(threat.y - defender.y, threat.x - defender.x);
      var rel = Math.abs(normAngle(toThreat - defender.facing)) * 180 / Math.PI;
      if (rel > TUNE.flankAngleHard) out.flank = TUNE.flankHard;
      else if (rel > TUNE.flankAngleSoft) out.flank = TUNE.flankSoft;
    }
    return out;
  }

  var api = {
    TUNE: TUNE,
    STEP: STEP,
    createSpace: createSpace,
    placeOutside: placeOutside,
    placeInside: placeInside,
    inwardOf: inwardOf,
    dist: dist,
    normAngle: normAngle,
    pointRectDist: pointRectDist,
    rectOverlap: rectOverlap,
    attackMods: attackMods,
    defenseMods: defenseMods,
    clamp: clamp
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBTactics = api;
  }
})(typeof self !== 'undefined' ? self : this);
