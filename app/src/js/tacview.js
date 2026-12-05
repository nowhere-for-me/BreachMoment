/* 破门时刻 · 动态战术态势窗
 * 简化符号 + 固定楼层全景 + 交火演出
 */
(function (root) {
  'use strict';

  var DATA = (typeof module === 'object' && module.exports)
    ? require('./missions.js') : root.CQB_DATA;
  var NS = 'http://www.w3.org/2000/svg';
  var TAC = (typeof module === 'object' && module.exports)
    ? require('./tactics.js')
    : root.CQBTactics;

  function emptyView() {
    return {
      handleEvent: function () {},
      syncState: function () {},
      setViewFloor: function () {},
      finalize: function () {},
      freezeRemaining: function () { return 0; },
      destroy: function () {},
      getView: function () { return { floor: 0 }; }
    };
  }

  function now() {
    return (typeof performance !== 'undefined' && performance.now)
      ? performance.now() : Date.now();
  }

  function create(container, sim, plan, mission) {
    if (!container || !sim || !mission) return emptyView();

    /* v3.0 步骤 3：实时会话（hold 句柄）直接驱动；旧回放结构仍兼容 */
    var RT_SESSION = !!sim.hold;
    var interpolatedRT = RT_SESSION && typeof sim.renderPoses === 'function';
    var session = sim;
    var state = RT_SESSION ? session.snapshot() : sim.state;
    if (!state) return emptyView();

    /* 多层任务：每层独立布局；单层任务行为与旧版完全一致 */
    var FLOORS = (mission.floors && mission.floors.length > 1) ? mission.floors : null;
    var MULTI = !!FLOORS;
    var STAIR_SEC = 3;   /* 与引擎 RTC.STAIR_SEC 同步 */
    var viewFloor = 0;
    var floorEpoch = 0;

    var baseLayout = mission.layout || (FLOORS ? FLOORS[0].layout : null) || {
      room: { x: 8, y: 8, w: 84, h: 46 },
      walls: [],
      covers: []
    };
    var layout = baseLayout;
    var space = TAC.createSpace(layout);
    var floorSpaces = null;
    if (MULTI) {
      floorSpaces = FLOORS.map(function (f) { return TAC.createSpace(f.layout); });
    }
    var room = baseLayout.room;
    var walls = baseLayout.walls || [];
    /* 固定全景：四周留出入口外待命位与单位标签所需的空间。 */
    var OVERVIEW_PAD = 10;
    var overview = overviewFrame(getRoom());
    var units = {};
    var timers = {};
    var timerSeq = 0;
    var effectsLayer, impactLayer, unitsLayer, marksLayer, sayLayer, overlayLayer, svgEl, aiLayer, poseLayer;
    var mapSvg, fogSvg, visionLayer, fogMemoryPath, fogVisionGroup;
    var rafId = null;
    var lastFrame = 0;
    var fogDirty = true;
    var lastFog = 0;
    var lastConeAt = 0;
    var visionNodes = Object.create(null);
    var fogMemoryDirty = true;
    var fogTimer = null;
    var VISION_R = 22;
    var VISION_HALF = 0.78;
    var VISION_RAYS = 18;
    var VISION_GRID = 3;
    var visionRays = [];
    for (var ray = 0; ray <= VISION_RAYS; ray++) {
      var angle = -VISION_HALF + (VISION_HALF * 2) * ray / VISION_RAYS;
      visionRays.push({ x: Math.cos(angle), y: Math.sin(angle) });
    }
    var FOG_ID = 'tacFogMask';
    var reduceMotion = false;
    try {
      reduceMotion = !!(window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (err) { /* ignore */ }

    /* ---------- 像素步进与冲击 ---------- */
    var stepDt = 0;
    var hitStopUntil = 0;
    var trailClock = 0;
    var routeTrail = 0;

    /* 保留旧诊断字段供历史探针读取；固定全景下运镜和震屏计数恒为 0。 */
    var tacDbg = {
      focusTry: 0,   /* 请求运镜次数 */
      focusLock: 0,  /* 被锁定窗口 / 硬间隔挡掉 */
      focusDup: 0,   /* 同区域跳过 */
      focusInView: 0,/* 已经在画面里，不运镜 */
      focusOK: 0,    /* 真正改了镜头目标 */
      view: 0,       /* viewBox 写入次数 */
      kick: 0,       /* 受击重播次数 */
      reflow: 0,     /* 强制同步布局次数 */
      shake: 0,      /* 震屏启动次数 */
      focusAt: []    /* 采纳时刻，算切镜间隔用 */
    };
    if (typeof window !== 'undefined') window.__CQBTAC_DBG = tacDbg;

    /* 命中顿帧：只在间隔够久时顿一次，避免连续冻帧把动作切碎。
       prio 2 = 倒地/击杀，可以打断普通命中的冷却。 */
    function hitStop(ms, prio) {
      /* v3.1.3：顿帧全量移除（用户决策：连贯性优先于打击定格）。
         保留函数签名，9 处调用点无需改动；freezeRemaining 恒 0，
         app.js 的引擎冻结联动随之自动失效。 */
      return;
    }

    function freezeRemaining() {
      return 0;
    }

    function overviewFrame(rm) {
      return {
        x: rm.x - OVERVIEW_PAD,
        y: rm.y - OVERVIEW_PAD,
        w: rm.w + OVERVIEW_PAD * 2,
        h: rm.h + OVERVIEW_PAD * 2
      };
    }

    function overviewViewBox(frame) {
      return [frame.x, frame.y, frame.w, frame.h].join(' ');
    }

    function later(fn, ms) {
      /* 执行后立即从表中移除，避免长局里定时器 id 只增不减 */
      var key = ++timerSeq;
      timers[key] = setTimeout(function () {
        delete timers[key];
        fn();
      }, ms);
      return key;
    }

    function removeNode(node) {
      if (node && node.parentNode) node.parentNode.removeChild(node);
    }

    function findEntry(id) {
      for (var i = 0; i < mission.entries.length; i++) {
        if (mission.entries[i].id === id) return mission.entries[i];
      }
      return mission.entries[0];
    }

    function inward(entry) {
      if (!entry) return { x: 0, y: -1 };
      if (entry.arrow === 'up') return { x: 0, y: -1 };
      if (entry.arrow === 'right') return { x: 1, y: 0 };
      return { x: -1, y: 0 };
    }

    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

    function dist2(ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay;
      return Math.sqrt(dx * dx + dy * dy) || 1;
    }

    function normAngle(a) {
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      return a;
    }

    function rayRect(ox, oy, dx, dy, r) {
      var tmin = -Infinity, tmax = Infinity;
      if (Math.abs(dx) < 1e-6) {
        if (ox < r.x || ox > r.x + r.w) return null;
      } else {
        var tx1 = (r.x - ox) / dx;
        var tx2 = (r.x + r.w - ox) / dx;
        if (tx1 > tx2) { var tx = tx1; tx1 = tx2; tx2 = tx; }
        tmin = Math.max(tmin, tx1);
        tmax = Math.min(tmax, tx2);
      }
      if (Math.abs(dy) < 1e-6) {
        if (oy < r.y || oy > r.y + r.h) return null;
      } else {
        var ty1 = (r.y - oy) / dy;
        var ty2 = (r.y + r.h - oy) / dy;
        if (ty1 > ty2) { var ty = ty1; ty1 = ty2; ty2 = ty; }
        tmin = Math.max(tmin, ty1);
        tmax = Math.min(tmax, ty2);
      }
      if (tmax < Math.max(tmin, 0)) return null;
      return tmin > 0 ? tmin : 0;
    }

    /* 多层：几何与探索记忆按当前查看层取（单层时与旧字段一致） */
    function getRoom() {
      return MULTI ? FLOORS[viewFloor].layout.room : room;
    }
    function getWalls() {
      return MULTI ? (FLOORS[viewFloor].layout.walls || []) : walls;
    }
    var exploredByFloor = {};
    var explored = {};   /* 当前层的探索记忆（setViewFloor 时切换） */
    function switchExplored() {
      if (!exploredByFloor[viewFloor]) exploredByFloor[viewFloor] = {};
      explored = exploredByFloor[viewFloor];
      fogMemoryDirty = true;
    }
    switchExplored();

    function visionReach(ox, oy, dx, dy, rm, wl) {
      var t = VISION_R;
      var pad = 0.4;
      rm = rm || getRoom();
      if (dx > 1e-6) t = Math.min(t, (rm.x + rm.w - pad - ox) / dx);
      else if (dx < -1e-6) t = Math.min(t, (rm.x + pad - ox) / dx);
      if (dy > 1e-6) t = Math.min(t, (rm.y + rm.h - pad - oy) / dy);
      else if (dy < -1e-6) t = Math.min(t, (rm.y + pad - oy) / dy);
      wl = wl || getWalls();
      for (var i = 0; i < wl.length; i++) {
        var hit = rayRect(ox, oy, dx, dy, wl[i]);
        if (hit !== null && hit > 0.05 && hit < t) t = hit;
      }
      return Math.max(0, t);
    }

    function visionPoints(x, y, facing) {
      var pts = [x + ',' + y];
      var rm = getRoom();
      var wl = getWalls().filter(function (wall) {
        return wall.x < x + VISION_R && wall.x + wall.w > x - VISION_R &&
          wall.y < y + VISION_R && wall.y + wall.h > y - VISION_R;
      });
      var cos = Math.cos(facing), sin = Math.sin(facing);
      for (var i = 0; i < visionRays.length; i++) {
        var ray = visionRays[i];
        var dx = cos * ray.x - sin * ray.y;
        var dy = sin * ray.x + cos * ray.y;
        var d = visionReach(x, y, dx, dy, rm, wl);
        pts.push((x + dx * d).toFixed(2) + ',' + (y + dy * d).toFixed(2));
      }
      return pts.join(' ');
    }

    function visibleOps() {
      return Object.keys(units).map(function (id) { return units[id]; }).filter(function (u) {
        return u && u.type === 'op' &&
          (!MULTI || u.floor === viewFloor) &&
          !u.g.classList.contains('kia') && !u.g.classList.contains('wia') &&
          !u.g.classList.contains('downed');
      });
    }

    function pointVisibleWith(ops, x, y) {
      for (var i = 0; i < ops.length; i++) {
        var u = ops[i];
        var ox = interpolatedRT && u.drawX != null ? u.drawX : u.x;
        var oy = interpolatedRT && u.drawY != null ? u.drawY : u.y;
        var dx = x - ox;
        var dy = y - oy;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > VISION_R || d < 1e-4) {
          if (d < 1e-4) return true;
          continue;
        }
        var angle = Math.atan2(dy, dx);
        var facing = interpolatedRT ? displayAngle(u) * Math.PI / 180 : u.facing || 0;
        if (Math.abs(normAngle(angle - facing)) > VISION_HALF) continue;
        if (visionReach(ox, oy, dx / d, dy / d) >= d - 0.2) return true;
      }
      return false;
    }

    function pointVisible(x, y) {
      return pointVisibleWith(visibleOps(), x, y);
    }

    function onViewFloor(unit) {
      return !!unit && (!MULTI || (unit.floor || 0) === viewFloor);
    }

    function shotPathLength(from, to) {
      var length = dist2(from.x, from.y, to.x, to.y);
      var dx = (to.x - from.x) / length;
      var dy = (to.y - from.y) / length;
      getWalls().forEach(function (wall) {
        var hit = rayRect(from.x, from.y, dx, dy, wall);
        if (hit !== null && hit > 0.05 && hit < length) length = hit;
      });
      return length;
    }

    function exploredPath() {
      var d = '';
      var rm = getRoom();
      var cols = Math.ceil(rm.w / VISION_GRID);
      var rows = Math.ceil(rm.h / VISION_GRID);
      Object.keys(explored).forEach(function (key) {
        var parts = key.split(',');
        var gx = Number(parts[0]);
        var gy = Number(parts[1]);
        if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
        var x = rm.x + gx * VISION_GRID;
        var y = rm.y + gy * VISION_GRID;
        var w = Math.min(VISION_GRID, rm.x + rm.w - x);
        var h = Math.min(VISION_GRID, rm.y + rm.h - y);
        if (w <= 0 || h <= 0) return;
        d += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) +
          'h' + w.toFixed(1) + 'v' + h.toFixed(1) + 'h-' + w.toFixed(1) + 'z';
      });
      return d;
    }

    /* 两个视锥图层共用同一份几何，留住节点，只更新变化的坐标。 */
    function updateVisionCones(ops) {
      if (!fogVisionGroup && !visionLayer) return;
      if (!interpolatedRT) lastConeAt = now();
      var changed = false;
      var count = ops.length;
      for (var i = 0; i < count; i++) {
        var u = ops[i];
        var nodes = visionNodes[u.id];
        if (!nodes) {
          nodes = visionNodes[u.id] = {};
          if (fogVisionGroup) {
            nodes.mask = document.createElementNS(NS, 'polygon');
            nodes.mask.setAttribute('data-id', u.id);
            fogVisionGroup.appendChild(nodes.mask);
          }
          if (visionLayer) {
            nodes.cone = document.createElementNS(NS, 'polygon');
            nodes.cone.setAttribute('class', 'tac-vision-cone');
            nodes.cone.setAttribute('data-id', u.id);
            visionLayer.appendChild(nodes.cone);
          }
        }
        var x = u.visible && u.drawX != null ? u.drawX : u.x;
        var y = u.visible && u.drawY != null ? u.drawY : u.y;
        var facing = displayAngle(u) * Math.PI / 180;
        if (nodes.floor === viewFloor && nodes.x === x && nodes.y === y && nodes.facing === facing) continue;
        nodes.floor = viewFloor;
        nodes.x = x;
        nodes.y = y;
        nodes.facing = facing;
        var points = visionPoints(x, y, facing);
        if (points === nodes.points) continue;
        nodes.points = points;
        changed = true;
        if (nodes.mask) nodes.mask.setAttribute('points', points);
        if (nodes.cone) nodes.cone.setAttribute('points', points);
      }
      Object.keys(visionNodes).forEach(function (id) {
        if (ops.some(function (op) { return op.id === id; })) return;
        removeNode(visionNodes[id].mask);
        removeNode(visionNodes[id].cone);
        delete visionNodes[id];
        changed = true;
      });
      return changed;
    }

    function updateFog(force, ops) {
      var ts = now();
      /* v3.12.0：90ms → 130ms。这个函数要遍历整个房间的视野网格，
         且每次都重设 fogMemoryPath 的 d——比看上去贵。 */
      if (!force && ts - lastFog < 130) return;
      lastFog = ts;

      ops = ops || visibleOps();
      if (!interpolatedRT) updateVisionCones(ops);

      var rm = getRoom();
      var cols = Math.ceil(rm.w / VISION_GRID);
      var rows = Math.ceil(rm.h / VISION_GRID);
      /* 只检查各队员最大视距内的格子，沿用原来的格心与墙体裁决。 */
      for (var i = 0; i < ops.length; i++) {
        var u = ops[i];
        var gx0 = Math.max(0, Math.floor((u.x - VISION_R - rm.x) / VISION_GRID));
        var gy0 = Math.max(0, Math.floor((u.y - VISION_R - rm.y) / VISION_GRID));
        var gx1 = Math.min(cols - 1, Math.floor((u.x + VISION_R - rm.x) / VISION_GRID));
        var gy1 = Math.min(rows - 1, Math.floor((u.y + VISION_R - rm.y) / VISION_GRID));
        var observer = [u];
        for (var gy = gy0; gy <= gy1; gy++) {
          for (var gx = gx0; gx <= gx1; gx++) {
            var key = gx + ',' + gy;
            if (explored[key]) continue;
            var cx = rm.x + gx * VISION_GRID + VISION_GRID / 2;
            var cy = rm.y + gy * VISION_GRID + VISION_GRID / 2;
            if (pointVisibleWith(observer, cx, cy)) {
              explored[key] = true;
              fogMemoryDirty = true;
            }
          }
        }
      }
      if (fogMemoryDirty) {
        if (fogMemoryPath) fogMemoryPath.setAttribute('d', exploredPath());
        fogMemoryDirty = false;
      }

      Object.keys(units).forEach(function (id) {
        var unit = units[id];
        if (!unit || unit.type === 'op') return;
        if (RT_SESSION) return; /* 实时路径：可见性由 syncState 每帧直驱 */
        setUnitVisible(unit, pointVisibleWith(ops, unit.x, unit.y));
      });
      fogDirty = false;
    }

    function scheduleFog() {
      fogDirty = true;
      ensureTick();
      if (fogTimer !== null) return;
      fogTimer = later(function () {
        fogTimer = null;
        updateFog(true);
      }, 40);
    }

    /* ---------- 实时直驱（步骤 3）：引擎 tick 状态 → 渲染单位 ----------
       每帧把快照写入单位位置/朝向/血条/状态类；handleEvent 只负责特效。
       可见性在此统一裁决：层匹配 × 视野 × 潜伏揭示。 */
    var lastRailUpdate = 0;

    function updateStairRing(u, ent) {
      if (!u.stairRing) return;
      var active = ent.stairTarget != null && ent.stairT > 0 && ent.stairT < STAIR_SEC;
      if (active) {
        var p = Math.min(1, ent.stairT / STAIR_SEC);
        var offset = (u.ringLen * (1 - p)).toFixed(1);
        if (u.stairOffset !== offset) {
          u.stairOffset = offset;
          u.stairRing.setAttribute('stroke-dashoffset', offset);
        }
      }
      if (u.stairActive === active) return;
      u.stairActive = active;
      if (u.stairRing.style) u.stairRing.style.display = active ? '' : 'none';
      else u.stairRing.setAttribute('style', active ? '' : 'display:none');
    }

    function setUnitVisible(u, on) {
      if (u.visible === on) return;
      u.visible = on;
      if (on && interpolatedRT) {
        applyPos(u);
        applyFacing(u);
      }
      u.g.style.opacity = on ? '' : '0';
      u.g.style.pointerEvents = on ? '' : 'none';
    }

    var noFireLabel = {
      blocked: '射界受阻', noLineOfSight: '未发现目标', reloading: '换弹中',
      recovering: '受压恢复', lowChance: '射击机会差', outOfAmmo: '弹药耗尽'
    };

    function syncState(snap) {
      if (!snap || !RT_SESSION || !unitsLayer) return;
      /* 事件使用最近一次实时快照。 */
      state = snap;

      /* 先把「谁在说话」扫一遍再画：放在同一个循环里会出现顺序依赖——
         排在说话者前面的单位先建了标签，等轮到说话者时已经来不及拦。 */
      speakingSpots.length = 0;
      snap.operators.forEach(function (o) {
        if (!o.say) return;
        var su = units[o.id];
        if (!su) return;
        /* 用快照字段判断可见性，不要读 su.inside/u.floor——
           那两个值要等下面的主循环才更新，预扫描时还是上一帧的。 */
        if (o.outside || !o.entered) return;
        if (MULTI && (o.floor || 0) !== viewFloor) return;
        speakingSpots.push({ id: o.id, x: o.x, y: o.y });
      });

      var dragged = {};
      snap.operators.forEach(function (o) { if (o.dragging) dragged[o.dragging] = true; });
      snap.operators.forEach(function (o) {
        var u = units[o.id];
        if (!u) return;
        if (u.g.classList) u.g.classList.toggle('dragged', !!dragged[o.id]);
        var flCh = u.floor !== (o.floor || 0);
        var wasIn = u.inside;
        u.floor = o.floor || 0;
        if (!interpolatedRT) {
          setPos(u, o.x, o.y, flCh);
          setFacing(u, o.facing || 0);
        }
        if (typeof o.hp === 'number') setHp(o.id, o.hp, o.hpMax || DATA.OP_HP);
        if (o.status === 'downed') setDowned(o.id, true);
        else if (o.status === 'kia') {
          setDowned(o.id, true);
          if (u.g.classList && !u.g.classList.contains('kia')) u.g.classList.add('kia');
        } else {
          setDowned(o.id, false);
          u.g.classList.toggle('kia', false);
        }
        updateStairRing(u, o);
        /* v3.9.0：换弹期间图形微微下沉——环表示「还有多久」，下沉表示
           「人正低头换弹」，两件事分开画才不混。 */
        if (u.g.classList) {
          u.g.classList.toggle('reloading', o.reloadT > 0);
        }
        /* v3.13.0：开火前 0.22 秒把枪端起来。两枪之间人完全静止，
           是「像回合制」的另一半原因——不是没有动作，是没有准备动作。 */
        var aimNow = o.status === 'ok' && o.fireCd > 0 && o.fireCd <= 0.22;
        if (aimNow !== u.aiming) {
          u.aiming = aimNow;
          if (u.g.classList) {
            if (aimNow) u.g.classList.add('aiming');
            else u.g.classList.remove('aiming');
          }
        }
        u.inside = !o.outside && o.entered;
        /* v3.9.0：刚进屋的那一下给一道切角弧——CQB 里最经典的动作，
           从门口向两侧各扫 70°，0.85 秒收掉。只在「楼外 → 楼内」跳变时触发。 */
        if (u.inside && !wasIn) sweepIn(o.id, u);
        var show = onViewFloor(u);
        setUnitVisible(u, show);
        /* 意图标签只给看得见的单位，看不见的不用维护。
           说话的两秒里把这个人的意图收起来——气泡已经说了更具体的事，
           两层字叠在一起反而都读不清。气泡消失后下一帧自动恢复。 */
        if (show && u.inside) {
          if (o.say) {
            if (u.intentEl) clearIntent(u.id);
          } else {
            var reasonText = o.status === 'ok' && o.noFireReason && noFireLabel[o.noFireReason];
            syncOpIntent(u, reasonText ? { t: reasonText, k: 'info', hold: true } : o.intent);
          }
          syncSay(u, o.say);
        } else {
          if (u.intentEl) clearIntent(u.id);
          if (u.sayEl) syncSay(u, null);
        }
      });

      var ops = visibleOps();
      snap.enemies.forEach(function (e) {
        var u = units[e.id];
        if (!u) return;
        var flCh = u.floor !== (e.floor || 0);
        u.floor = e.floor || 0;
        if (!interpolatedRT) {
          setPos(u, e.x, e.y, flCh);
          setFacing(u, e.facing || 0);
        }
        if (typeof e.hp === 'number') setHp(e.id, e.hp, e.hpMax || 6);
        if (e.status === 'down') markDown(e.id);
        if (u.g.classList) {
          u.g.classList.toggle('stunned', !!e.stunned);
          /* v3.13.0：敌人也一样，开火前先把枪端起来。
             缩头期（peek=down）不算——那一段它本来就不该有攻击意图。 */
          var eAim = e.status === 'active' && !e.stunned &&
            e.fireCd > 0 && e.fireCd <= 0.22 && e.peek !== 'down';
          if (eAim !== u.aiming) {
            u.aiming = eAim;
            if (eAim) u.g.classList.add('aiming');
            else u.g.classList.remove('aiming');
          }
        }
        updateStairRing(u, e);
        var layerOk = !MULTI || u.floor === viewFloor;
        /* 无名之口留下的躯壳虽然已经 down，但仍要能看见——不然没法封存 */
        var aliveish = e.status === 'active' || (e.status === 'down' && e.recoverable);
        var seen = aliveish && !e.hidden && layerOk &&
          pointVisibleWith(ops, u.x, u.y);
        setUnitVisible(u, seen);
        if (u.g.classList) {
          var marked = !!(snap.cmd && snap.cmd.focusId && e.id === snap.cmd.focusId && seen);
          u.g.classList.toggle('focus-mark', marked);
          /* 可收容：镀一层脉动的琥珀边，玩家一眼看出「这个能带走」 */
          u.g.classList.toggle('containable', !!(seen && e.containable));
          u.g.classList.toggle('contain-target', !!(seen && snap.cmd && snap.cmd.containId === e.id));
        }
      });

      /* AI 行为标记：包抄弧线 / 压制 / 换弹，画在单位之下不挡图标 */
      syncAiMarks(snap);
      /* 战术动作：贴墙 / 手势 / 掩护，同样在单位之下 */
      syncPose(snap);

      if (snap.hvt && units.HVT) {
        var hu = units.HVT;
        var huFl = hu.floor !== (snap.hvt.floor || 0);
        hu.floor = snap.hvt.floor || 0;
        if (!interpolatedRT) setPos(hu, snap.hvt.x, snap.hvt.y, huFl);
        if (snap.hvt.status === 'killed') markDown('HVT');
        setUnitVisible(hu, (!MULTI || hu.floor === viewFloor));
      }
      if (snap.hostage) {
        var ho = units.HOSTAGE || addUnit('HOSTAGE', 'hostage', snap.hostage.x, snap.hostage.y, 'H', 1.82);
        var hoFl = ho.floor !== (snap.hostage.floor || 0);
        ho.floor = snap.hostage.floor || 0;
        if (!interpolatedRT) setPos(ho, snap.hostage.x, snap.hostage.y, hoFl);
        if (snap.hostage.status === 'dead') markDown('HOSTAGE');
        setUnitVisible(ho, snap.hostage.status !== 'extracted' && onViewFloor(ho));
      } else if (units.HOSTAGE) {
        setUnitVisible(units.HOSTAGE, false);
      }
      if (units.CASE) setUnitVisible(units.CASE, onViewFloor(units.CASE));

      /* 狙击支援充能环：0 → 满的环形进度，就绪时呼吸光 + 击杀计数 */
      if (sniperWrap && snap.sniper) {
        var snNeed = snap.sniper.need || 20;
        var snFrac = Math.max(0, Math.min(1, (snap.sniper.charge || 0) / snNeed));
        if (sniperArcEl) {
          var circ = sniperArcEl.__circ || 97;
          sniperArcEl.setAttribute('stroke-dashoffset', (circ * (1 - snFrac)).toFixed(2));
        }
        if (sniperWrap.classList) {
          sniperWrap.classList.toggle('ready', !!snap.sniper.ready);
          sniperWrap.classList.toggle('empty', !!snap.sniper.empty);
          sniperWrap.setAttribute('title',
            '狙击支援 ' + (snap.sniper.callsign || 'OW') + ' · 弹 ' + (snap.sniper.mag || 0) + '/' + (snap.sniper.magMax || 0) +
            ' · 狙杀 ' + (snap.sniper.kills || 0));
        }
        var killEl = sniperWrap.querySelector ? sniperWrap.querySelector('.tsr-kills') : null;
        if (killEl) {
          var nKill = snap.sniper.kills || 0;
          if (String(nKill) !== killEl.textContent) killEl.textContent = String(nKill);
          if (killEl.style) killEl.style.display = nKill > 0 ? '' : 'none';
        }
      }

      /* 楼层指示条：敌情估算 + 到达标记，节流 500ms */
      if (floorRail && snap.clock * 1000 - lastRailUpdate > 500) {
        lastRailUpdate = snap.clock * 1000;
        var foes = {};
        var reached = {};
        snap.enemies.forEach(function (e) {
          if (e.status !== 'active') return;
          var f = e.floor || 0;
          foes[f] = (foes[f] || 0) + 1;
        });
        snap.operators.forEach(function (o) {
          if (o.status !== 'ok' || o.outside || !o.entered) return;
          var f = o.floor || 0;
          reached[f] = true;
        });
        floorBtns.forEach(function (b, fi) {
          var foeEl = b.querySelector ? b.querySelector('.tac-floor-foes') : null;
          var n = foes[fi] || 0;
          if (foeEl && foeEl.textContent !== String(n)) foeEl.textContent = String(n);
          if (b.classList) {
            b.classList.toggle('reached', !!reached[fi]);
            b.classList.toggle('blind', !reached[fi]);
          }
        });
      }

      /* 敌方投掷物：落地圈 + 收缩中的内圈表示引信 */
      syncThrows(snap);
    }

    /* v3.7.0：投掷物警示圈。外圈是杀伤范围，内圈从外向内收缩，
       收到圆心就炸——玩家看圈的大小就知道还剩多久，不用读文字。 */
    var throwMarks = {};

    function syncThrows(snap) {
      var host = marksLayer || effectsLayer;
      if (!host) return;
      var list = (snap && snap.throws) || [];
      var seen = {};
      list.forEach(function (t) {
        seen[t.id] = true;
        var m = throwMarks[t.id];
        if (!m) {
          var g = document.createElementNS(NS, 'g');
          g.setAttribute('class', 'tac-throw');
          var ring = document.createElementNS(NS, 'circle');
          ring.setAttribute('class', 'tt-ring');
          ring.setAttribute('cx', t.x);
          ring.setAttribute('cy', t.y);
          ring.setAttribute('r', t.radius);
          var core = document.createElementNS(NS, 'circle');
          core.setAttribute('class', 'tt-core');
          core.setAttribute('cx', t.x);
          core.setAttribute('cy', t.y);
          core.setAttribute('r', 0.4);
          g.appendChild(ring);
          g.appendChild(core);
          host.appendChild(g);
          m = throwMarks[t.id] = { g: g, ring: ring, core: core, floor: t.floor || 0 };
        }
        var frac = t.total > 0 ? Math.max(0, Math.min(1, t.left / t.total)) : 0;
        m.core.setAttribute('r', (0.35 + (1 - frac) * t.radius).toFixed(2));
        m.g.setAttribute('class', frac < 0.34 ? 'tac-throw urgent' : 'tac-throw');
        m.g.setAttribute('display',
          (!MULTI || m.floor === viewFloor) ? '' : 'none');
      });
      Object.keys(throwMarks).forEach(function (k) {
        if (seen[k]) return;
        removeNode(throwMarks[k].g);
        delete throwMarks[k];
      });
    }

    function entryMarkup(entry) {
      var x = entry.x, y = entry.y;
      var pts;
      if (entry.arrow === 'up') pts = x + ',' + y + ' ' + (x - 1.8) + ',' + (y + 2.6) + ' ' + (x + 1.8) + ',' + (y + 2.6);
      else if (entry.arrow === 'right') pts = x + ',' + y + ' ' + (x - 2.6) + ',' + (y - 1.8) + ' ' + (x - 2.6) + ',' + (y + 1.8);
      else pts = x + ',' + y + ' ' + (x + 2.6) + ',' + (y - 1.8) + ' ' + (x + 2.6) + ',' + (y + 1.8);
      return '<polygon class="tac-entry" points="' + pts + '"/>' +
        '<text class="tac-entry-code" x="' + x + '" y="' + (y - 3) + '" text-anchor="middle">' + entry.code + '</text>';
    }

    /* ---------- 静态底图（v3.0：多层各一个 g，单层与旧版一致） ---------- */
    function stairMarkup(s) {
      return '<rect class="tac-stair" data-stair="' + s.id + '" x="' + s.x + '" y="' + s.y +
        '" width="' + s.w + '" height="' + s.h + '" rx="0.5"/>' +
        '<text class="tac-stair-label" x="' + (s.x + s.w / 2) + '" y="' + (s.y + s.h / 2 + 0.9) +
        '" text-anchor="middle">S</text>';
    }

    function floorMarkup(f, fi) {
      var lay = f.layout;
      var rm = lay.room;
      var html = '<rect class="tac-room" data-floor="' + fi + '" x="' + rm.x + '" y="' + rm.y +
        '" width="' + rm.w + '" height="' + rm.h + '" rx="1"/>';
      /* v3.4.0 战场层次：地面先铺细密网格，再压一层房间暗角，
         让"可走区域"和"画幅空白"在低亮度下也能分开。 */
      html += '<rect class="tac-floor-base" x="' + (rm.x + 0.3) + '" y="' + (rm.y + 0.3) +
        '" width="' + Math.max(0, rm.w - 0.6) + '" height="' + Math.max(0, rm.h - 0.6) +
        '" rx="0.9" fill="url(#tacGridCoarse)"/>';
      html += '<rect class="tac-room-light" x="' + (rm.x + 0.3) + '" y="' + (rm.y + 0.3) +
        '" width="' + Math.max(0, rm.w - 0.6) + '" height="' + Math.max(0, rm.h - 0.6) +
        '" rx="0.9" fill="url(#tacRoomLight)"/>';
      html += '<rect class="tac-room-shade" x="' + rm.x + '" y="' + rm.y +
        '" width="' + rm.w + '" height="' + rm.h + '" rx="1" fill="url(#tacRoomShade)"/>';
      (f.darkZones || []).forEach(function (dz) {
        html += '<rect class="tac-dark" x="' + dz.x + '" y="' + dz.y +
          '" width="' + dz.w + '" height="' + dz.h + '" rx="1"/>';
      });
      /* 墙体投影：只给有体量的墙投，碎块跳过，避免地面出现脏点 */
      (lay.walls || []).forEach(function (w) {
        if (w.w < 1.4 && w.h < 1.4) return;
        html += '<rect class="tac-wall-shadow" x="' + (w.x + 0.42) + '" y="' + (w.y + 0.56) +
          '" width="' + w.w + '" height="' + w.h + '" rx="0.2"/>';
      });
      (lay.walls || []).forEach(function (w) {
        html += '<rect class="tac-partition" x="' + w.x + '" y="' + w.y + '" width="' + w.w + '" height="' + w.h + '"/>';
      });
      (lay.covers || []).forEach(function (c) {
        html += '<rect class="tac-cover" x="' + c.x + '" y="' + c.y + '" width="' + c.w + '" height="' + c.h + '" rx="0.5"/>';
        html += '<rect class="tac-cover-hatch" x="' + c.x + '" y="' + c.y + '" width="' + c.w + '" height="' + c.h +
          '" rx="0.5" fill="url(#tacHatch)"/>';
      });
      (f.stairs || []).forEach(function (s) { html += stairMarkup(s); });
      (f.entries || mission.entries || []).forEach(function (e) { html += entryMarkup(e); });
      if (fi === 0 && mission.overwatch && mission.overwatch.available) {
        html += '<circle class="tac-ow" cx="' + mission.overwatch.x + '" cy="' + mission.overwatch.y + '" r="2.2"/>' +
          '<text class="tac-ow-label" x="' + mission.overwatch.x + '" y="' + (mission.overwatch.y + 0.8) + '" text-anchor="middle">OW</text>';
      }
      if (fi === 0 && mission.escape) {
        var carrier = null;
        if (mission.escape.carrier === 'HVT') {
          carrier = mission.hvt;
        } else {
          for (var ce = 0; ce < mission.enemies.length; ce++) {
            if (mission.enemies[ce].id === mission.escape.carrier) carrier = mission.enemies[ce];
          }
        }
        var escapePoint = findEntry(mission.escape.entryId);
        if (carrier && escapePoint) {
          html += '<line class="tac-escape-line" x1="' + carrier.x + '" y1="' + carrier.y + '" x2="' + escapePoint.x + '" y2="' + escapePoint.y + '"/>';
        }
      }
      return html;
    }

    function openLayer(className) {
      return '<svg class="' + className + '" viewBox="' + overviewViewBox(overview) +
        '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">';
    }
    /* 地图、迷雾、单位分别绘制，同一套 viewBox 保证切层和缩放时仍对齐。 */
    var html = openLayer('tac-map-svg') +
      '<defs>' +
        '<pattern id="tacGridFine" width="2" height="2" patternUnits="userSpaceOnUse">' +
          '<path d="M2 0H0V2" fill="none" stroke="rgba(146,178,122,0.26)" stroke-width="0.062"/>' +
        '</pattern>' +
        '<pattern id="tacGridCoarse" width="10" height="10" patternUnits="userSpaceOnUse">' +
          '<rect width="10" height="10" fill="#232c1d"/>' +
          '<rect width="10" height="10" fill="url(#tacGridFine)"/>' +
          '<path d="M10 0H0V10" fill="none" stroke="rgba(158,192,132,0.42)" stroke-width="0.12"/>' +
        '</pattern>' +
        '<radialGradient id="tacRoomShade" cx="50%" cy="44%" r="72%">' +
          '<stop offset="52%" stop-color="#000000" stop-opacity="0"/>' +
          '<stop offset="100%" stop-color="#000000" stop-opacity="0.30"/>' +
        '</radialGradient>' +
        '<pattern id="tacHatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
          '<line x1="0" y1="0" x2="0" y2="1.6" stroke="rgba(201,164,92,0.2)" stroke-width="0.3"/>' +
        '</pattern>' +
        '<linearGradient id="tacRoomLight" x1="0" y1="0" x2="0.85" y2="1">' +
          '<stop offset="0%" stop-color="#dceac8" stop-opacity="0.1"/>' +
          '<stop offset="55%" stop-color="#ffffff" stop-opacity="0.015"/>' +
          '<stop offset="100%" stop-color="#000000" stop-opacity="0.22"/>' +
        '</linearGradient>' +
        '<linearGradient id="tacWallGrad" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" stop-color="#54634a"/>' +
          '<stop offset="18%" stop-color="#414d38"/>' +
          '<stop offset="100%" stop-color="#2a3224"/>' +
        '</linearGradient>' +
        '<linearGradient id="tacCoverGrad" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" stop-color="#c9a45c" stop-opacity="0.24"/>' +
          '<stop offset="100%" stop-color="#7d6a3c" stop-opacity="0.08"/>' +
        '</linearGradient>' +
      '</defs>';
    if (MULTI) {
      FLOORS.forEach(function (f, fi) {
        html += '<g class="tac-floor" data-floor="' + fi + '"' +
          (fi === 0 ? '' : ' style="display:none"') + '>' + floorMarkup(f, fi) + '</g>';
      });
    } else {
      html += floorMarkup({ layout: baseLayout, stairs: [], entries: mission.entries, darkZones: [] }, 0);
    }

    var fogRoom = getRoom();
    html += '</svg>' + openLayer('tac-fog-svg') + '<defs>' +
      '<mask id="' + FOG_ID + '" maskUnits="userSpaceOnUse" x="' + fogRoom.x + '" y="' + fogRoom.y + '" width="' + fogRoom.w + '" height="' + fogRoom.h + '">' +
        '<rect id="tacFogMaskRect" x="' + fogRoom.x + '" y="' + fogRoom.y + '" width="' + fogRoom.w + '" height="' + fogRoom.h + '" fill="#fff"/>' +
        '<path class="tac-fog-memory" fill="#d6d6d6" d=""/>' +
        '<g class="tac-fog-vision" fill="#000"></g>' +
      '</mask>' +
    '</defs>';
    html += '<g class="tac-fog-layer"><rect id="tacFogRect" class="tac-fog" x="' + fogRoom.x + '" y="' + fogRoom.y +
      '" width="' + fogRoom.w + '" height="' + fogRoom.h + '" fill="#060a07" opacity="0.87" mask="url(#' + FOG_ID + ')"/></g>';
    html += '<g class="tac-vision"></g></svg>' + openLayer('tac-live-svg');
    /* v3.7.0：tac-marks 是「必须盖在单位之上」的战术标记层（投掷警示圈）。
       单位层之上、覆盖层之下的独立 g，避免警示圈被队员图标压住看不清。 */
    /* v3.9.0：tac-pose-layer 是战术动作层——贴墙条、手势指向、掩护符号。
       压在地图之上、单位之下：动作是「这个人在做什么」的注释，不能盖住人。 */
    html += '<g class="tac-ai-layer"></g><g class="tac-pose-layer"></g><g class="tac-effects"></g><g class="tac-units"></g><g class="tac-marks"></g>' +
      '<g class="tac-impacts" pointer-events="none"></g><g class="tac-say-layer"></g><g class="tac-overlay"></g></svg>';
    container.innerHTML = html;
    mapSvg = container.querySelector('.tac-map-svg');
    fogSvg = container.querySelector('.tac-fog-svg');
    svgEl = container.querySelector('.tac-live-svg');
    aiLayer = container.querySelector('.tac-ai-layer');
    poseLayer = container.querySelector('.tac-pose-layer');
    effectsLayer = container.querySelector('.tac-effects');
    impactLayer = container.querySelector('.tac-impacts');
    unitsLayer = container.querySelector('.tac-units');
    marksLayer = container.querySelector('.tac-marks');
    sayLayer = container.querySelector('.tac-say-layer');
    overlayLayer = container.querySelector('.tac-overlay');
    visionLayer = container.querySelector('.tac-vision');
    fogMemoryPath = container.querySelector('.tac-fog-memory');
    fogVisionGroup = container.querySelector('.tac-fog-vision');

    /* 楼层指示条（v3.0 步骤 3）：画幅右缘，常显各层敌情估算，点击切层 */
    var floorRail = null;
    var floorBtns = [];
    function buildFloorRail() {
      var wrap = container.parentNode;
      if (!wrap) return;
      floorRail = document.createElement('div');
      floorRail.className = 'tac-floor-rail';
      FLOORS.forEach(function (f, fi) {
        var b = document.createElement('button');
        b.className = 'tac-floor-btn' + (fi === 0 ? ' on' : '');
        b.setAttribute('aria-label', '查看第 ' + (fi + 1) + ' 层');
        b.setAttribute('aria-pressed', fi === 0 ? 'true' : 'false');
        b.innerHTML = '<b>F' + (fi + 1) + '</b><i class="tac-floor-foes">0</i>' +
          /* v3.5.1：floors[].name 自带「F1 · 」前缀，按钮左侧已经画了楼层号，
             直接用会出现「F1 / F1 · 动力泵房」的重复，这里剥掉前缀只留主题名。 */
          '<em class="tac-floor-name">' + (f.name || '').replace(/^F\d+\s*·\s*/, '') + '</em>';
        b.addEventListener('click', function () { setViewFloor(fi); });
        floorRail.appendChild(b);
        floorBtns.push(b);
      });
      wrap.appendChild(floorRail);
      container.classList.add('with-floor-rail');
    }
    if (MULTI) buildFloorRail();

    /* 狙击支援充能环（步骤 4）：画幅右上角常驻，环形进度 + 就绪呼吸光。
       有狙击手时任何任务都显示（单层与多层一致）。 */
    var sniperWrap = null, sniperArcEl = null;
    function buildSniperRing() {
      var wrap = container.parentNode;
      if (!wrap || !state.sniper) return;
      var R = 15.5;
      var CIRC = 2 * Math.PI * R;
      sniperWrap = document.createElement('div');
      sniperWrap.className = 'tac-sniper-ring';
      sniperWrap.innerHTML =
        '<svg viewBox="0 0 36 36" aria-hidden="true">' +
          '<circle class="tsr-bg" cx="18" cy="18" r="' + R + '" fill="none" stroke-width="3"/>' +
          '<circle class="tsr-arc" cx="18" cy="18" r="' + R + '" fill="none" stroke-width="3"' +
            ' stroke-dasharray="' + CIRC.toFixed(2) + '" stroke-dashoffset="' + CIRC.toFixed(2) + '"' +
            ' transform="rotate(-90 18 18)"/>' +
          '<text x="18" y="21.5" text-anchor="middle" class="tsr-txt">SN</text>' +
        '</svg>' +
        '<em class="tsr-label">' + (state.sniper.callsign || 'OW') + '</em>' +
        '<b class="tsr-kills">0</b>';
      wrap.appendChild(sniperWrap);
      sniperArcEl = sniperWrap.querySelector('.tsr-arc');
      sniperArcEl.__circ = CIRC;
    }
    buildSniperRing();

    function setViewFloor(fi) {
      if (!MULTI || !svgEl || fi === viewFloor ||
          !Number.isInteger(fi) || fi < 0 || fi >= FLOORS.length) return;
      viewFloor = fi;
      var groups = mapSvg.querySelectorAll('.tac-floor');
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        var on = Number(g.getAttribute('data-floor')) === fi;
        if (g.style) g.style.display = on ? '' : 'none';
        else g.setAttribute('style', on ? '' : 'display:none');
      }
      floorEpoch++;
      effectsLayer.innerHTML = '';
      impactLayer.innerHTML = '';
      overlayLayer.innerHTML = '';
      poseLayer.querySelectorAll('.tac-pose-sweep').forEach(removeNode);
      Object.keys(units).forEach(function (id) {
        var u = units[id];
        if (!u.g.classList.contains('firing')) return;
        u.shotToken++;
        u.shotAngle = null;
        u.g.classList.remove('firing');
        applyFacing(u);
      });

      var rm = getRoom();
      overview = overviewFrame(rm);
      var viewBox = overviewViewBox(overview);
      if (svgEl.getAttribute('viewBox') !== viewBox) {
        tacDbg.view++;
        mapSvg.setAttribute('viewBox', viewBox);
        fogSvg.setAttribute('viewBox', viewBox);
        svgEl.setAttribute('viewBox', viewBox);
      }
      /* 蒙版及其矩形都要使用新层几何，楼层大小不必相同。 */
      ['#tacFogRect', '#tacFogMaskRect', '#' + FOG_ID].forEach(function (selector) {
        var node = fogSvg.querySelector(selector);
        if (!node) return;
        node.setAttribute('x', rm.x);
        node.setAttribute('y', rm.y);
        node.setAttribute('width', rm.w);
        node.setAttribute('height', rm.h);
      });
      switchExplored();
      if (RT_SESSION) {
        if (interpolatedRT) syncRenderPoses(false);
        syncState(interpolatedRT ? session.snapshot() : state);
      }
      if (interpolatedRT) syncRenderVision(now(), true);
      else updateFog(true);
      floorBtns.forEach(function (b, i) {
        if (b.classList) b.classList.toggle('on', i === fi);
        else b.className = 'tac-floor-btn' + (i === fi ? ' on' : '');
        b.setAttribute('aria-pressed', i === fi ? 'true' : 'false');
      });
      ensureTick();
    }

    /* ---------- 单位 ---------- */
    function applyPos(unit, offsetX, offsetY) {
      var x = Math.round((unit.x + (offsetX || 0)) * 100) / 100;
      var y = Math.round((unit.y + (offsetY || 0)) * 100) / 100;
      if (unit.drawX === x && unit.drawY === y) return;
      unit.drawX = x;
      unit.drawY = y;
      unit.g.style.transform = 'translate(' + unit.drawX + 'px, ' + unit.drawY + 'px)';
    }

    function displayAngle(unit) {
      var angle = unit.shotAngle == null ? unit.facing || 0 : unit.shotAngle;
      return Math.round(angle * 1800 / Math.PI) / 10;
    }

    function applyFacing(unit) {
      if (!unit.weapon) return;
      var d = displayAngle(unit);
      if (unit._deg === d) return;
      unit._deg = d;
      unit.weapon.setAttribute('transform', 'rotate(' + d + ')');
    }

    function showShotPose(unit, angle) {
      if (!unit.weapon) return;
      if (!interpolatedRT || unit.type !== 'op') unit.shotAngle = angle;
      applyFacing(unit);
      var token = (unit.shotToken || 0) + 1;
      unit.shotToken = token;
      unit.g.classList.add('firing');
      later(function () {
        if (unit.shotToken !== token) return;
        unit.shotAngle = null;
        unit.g.classList.remove('firing');
        applyFacing(unit);
      }, 155);
    }

    function setFacing(unit, angle) {
      if (!unit) return;
      /* 目标角制：视图层朝向每帧向 goal 最短弧逼近（tick 内），
         快照 50Hz 的角度阶跃被抹成连续转动 */
      unit.facingGoal = angle;
      if (reduceMotion || unit.facing == null) {
        /* reduceMotion 下渲染 tick 不跑，必须直写——否则朝向冻结在首帧 */
        unit.facing = angle;
        applyFacing(unit);
        return;
      }
      if (unit.facing !== angle) ensureTick();
    }

    /* v3.2 渲染层分离：逻辑坐标不动（AI/寻路/战斗判定完全不受影响），
       只在绘制 transform 上把重叠单位互相推开——消除穿模，且不会像
       逻辑侧推力那样把队员顶出掩体、破坏站位。每帧 O(n²) 纯算术。 */
    function applySeparation() {
      var list = [];
      Object.keys(units).forEach(function (id) {
        var u = units[id];
        if (!u || !u.g) return;
        if (!u.visible || !onViewFloor(u)) return;
        if (typeof u.x !== 'number' || typeof u.y !== 'number') return;
        u._sx = 0; u._sy = 0;
        list.push(u);
      });
      var R = 0.95;
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) {
          var a = list[i], b = list[j];
          if (MULTI && (a.floor || 0) !== (b.floor || 0)) continue;
          var dx = b.x - a.x, dy = b.y - a.y;
          var d2 = dx * dx + dy * dy;
          if (d2 >= R * R) continue;
          var d = Math.sqrt(d2);
          var push = (R - Math.max(d, 0.05)) * 0.5;
          var ux, uy;
          if (d < 1e-4) { ux = 0.7071; uy = 0.7071; }
          else { ux = dx / d; uy = dy / d; }
          a._sx -= ux * push; a._sy -= uy * push;
          b._sx += ux * push; b._sy += uy * push;
        }
      }
      for (var k = 0; k < list.length; k++) {
        var u2 = list[k];
        applyPos(u2, u2._sx, u2._sy);
      }
    }

    function readRenderPose(id, floor, x, y, facing) {
      var unit = units[id];
      if (!unit) return;
      unit.moving = floor === unit.floor && Math.abs(x - unit.x) + Math.abs(y - unit.y) > 0.015;
      if (unit.moving) {
        unit.moveDx = x - unit.x;
        unit.moveDy = y - unit.y;
      }
      unit.floor = floor;
      var onFloor = onViewFloor(unit);
      if (unit.onRenderFloor !== onFloor) {
        unit.onRenderFloor = onFloor;
        unit.g.style.visibility = onFloor ? '' : 'hidden';
      }
      unit.x = x;
      unit.y = y;
      unit.facing = facing;
      if (unit.type === 'op') setUnitVisible(unit, onFloor);
      if (unit.visible && onFloor) applyFacing(unit);
    }

    function syncRenderPoses(exact) {
      if (!interpolatedRT) return;
      session.renderPoses(readRenderPose, exact);
      Object.keys(units).forEach(function (id) {
        var unit = units[id];
        if (!unit.visible || !onViewFloor(unit)) return;
        applyPos(unit);
        if (unit.sayEl) moveSay(unit);
      });
    }

    function syncRenderVision(ts, force) {
      if (!interpolatedRT) return;
      var ops = visibleOps();
      var geometryChanged = updateVisionCones(ops);
      if (geometryChanged) fogDirty = true;
      if (force || (!intentFrozen && fogDirty && ts - lastFog >= 115)) updateFog(true, ops);
    }

    function tick(ts) {
      if (!lastFrame) lastFrame = ts;
      var dt = Math.min(50, ts - lastFrame);
      lastFrame = ts;
      var moving = false;
      var nowMs = ts;
      var frozen = nowMs < hitStopUntil;

      /* 单位动作连续插值：路径行走每帧推进，tx/ty 收敛按帧率无关系数平滑 */
      var stepped = true;
      stepDt = Math.min(240, dt);

      if (stepped && !frozen) {
        /* v3.1.3：位置 τ 45ms——50Hz 快照阶跃被抹平，滞后约一格半单位内 */
        var alpha = 1 - Math.exp(-stepDt / 45);
        var alphaF = alpha;
        trailClock += stepDt;
        var wantTrail = trailClock >= 165;
        if (wantTrail) trailClock = 0;

        /* 路径上的残影按间隔绘制，保留像素格子感。 */
        routeTrail += stepDt;
        var emitTrail = routeTrail >= 140;
        if (emitTrail) routeTrail = 0;
        Object.keys(units).forEach(function (id) {
          var walker = units[id];
          if (!walker.route) return;
          if (advanceRoute(walker, nowMs)) {
            moving = true;
            if (emitTrail && walker.route) trail(walker);
          }
        });

        Object.keys(units).forEach(function (id) {
          var unit = units[id];
          if (typeof unit.tx !== 'number') return;
          var dx = unit.tx - unit.x;
          var dy = unit.ty - unit.y;
          if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02) {
            unit.x += dx * alpha;
            unit.y += dy * alpha;
            applyPos(unit);
            moving = true;
            if (wantTrail && Math.abs(dx) + Math.abs(dy) > 0.6) trail(unit);
          } else if (unit.x !== unit.tx || unit.y !== unit.ty) {
            unit.x = unit.tx;
            unit.y = unit.ty;
            applyPos(unit);
          }
        });

        /* v3.1.3：朝向插值——向目标角最短弧指数逼近，与位置追踪同帧。
           快照 20→50Hz 的角度阶跃 + 5° 量化台阶全部消除 */
        Object.keys(units).forEach(function (id) {
          var unit = units[id];
          if (typeof unit.facingGoal !== 'number') return;
          if (typeof unit.facing !== 'number') { unit.facing = unit.facingGoal; applyFacing(unit); return; }
          var df = normAngle(unit.facingGoal - unit.facing);
          if (Math.abs(df) > 0.002) {
            unit.facing = normAngle(unit.facing + df * alphaF);
            applyFacing(unit);
            moving = true;
          } else if (unit.facing !== unit.facingGoal) {
            unit.facing = unit.facingGoal;
            applyFacing(unit);
          }
        });

        if (moving && RT_SESSION && nowMs - lastConeAt >= 32) updateVisionCones(visibleOps());
        /* v3.2：重叠单位在绘制层互相推开（逻辑坐标不动），消除穿模 */
        if (moving) applySeparation();
      }

      if (fogDirty && ts - lastFog > 90) updateFog(false);

      if (moving || fogDirty) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
        lastFrame = 0;
      }
    }

    function ensureTick() {
      if (reduceMotion || interpolatedRT) return;
      if (rafId === null) {
        lastFrame = 0;
        rafId = requestAnimationFrame(tick);
      }
    }

    function setPos(unit, x, y, immediate) {
      unit.route = null;
      unit.tx = x;
      unit.ty = y;
      /* v3.1.3：实时链路默认走平滑追踪。瞬移兜底三条件——显式 immediate
         （跨层/创建）、无初始坐标、目标距离 > 14 单位（传送级跳变，
         平滑滑过去会横穿整层画面）。普通 50Hz 快照步进交给插值。 */
      if (immediate || reduceMotion || unit.x == null ||
          Math.abs(x - unit.x) + Math.abs(y - unit.y) > 14) {
        unit.x = x;
        unit.y = y;
        applyPos(unit);
        return;
      }
      if (unit.x !== x || unit.y !== y) ensureTick();
    }

    /* 路径行走：沿折线按弧长推进，起停带缓动，避免"瞬移一格"的硬跳 */
    function walkTo(unit, path, dur) {
      if (!unit || !path || !path.length) return;
      if (reduceMotion) {
        var end0 = path[path.length - 1];
        unit.x = end0.x; unit.y = end0.y;
        unit.tx = end0.x; unit.ty = end0.y;
        unit.route = null;
        applyPos(unit);
        return;
      }
      var pts = [{ x: unit.x, y: unit.y }].concat(path);
      var segs = [];
      var total = 0;
      for (var i = 1; i < pts.length; i++) {
        var dx = pts[i].x - pts[i - 1].x;
        var dy = pts[i].y - pts[i - 1].y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < 0.05) continue;
        segs.push({ ax: pts[i - 1].x, ay: pts[i - 1].y, bx: pts[i].x, by: pts[i].y, d: d, a: total });
        total += d;
      }
      if (!segs.length) return;
      unit.route = {
        segs: segs, total: total,
        start: now(),
        dur: Math.max(160, dur || (total / 14 * 1000))
      };
      unit.walking = true;
      ensureTick();
    }

    function advanceRoute(unit, ts) {
      var r = unit.route;
      if (!r) return false;
      var k = (ts - r.start) / r.dur;
      if (k >= 1) {
        var last = r.segs[r.segs.length - 1];
        unit.x = last.bx; unit.y = last.by;
        unit.tx = last.bx; unit.ty = last.by;
        unit.route = null;
        unit.walking = false;
        applyPos(unit);
        return true;
      }
      if (k < 0) k = 0;
      /* ease-in-out：起步慢、中段快、到点收住 */
      var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      var moved = r.total * e;
      var seg = r.segs[r.segs.length - 1];
      for (var i = 0; i < r.segs.length; i++) {
        if (moved <= r.segs[i].a + r.segs[i].d) { seg = r.segs[i]; break; }
      }
      var local = seg.d > 0 ? (moved - seg.a) / seg.d : 1;
      if (local < 0) local = 0;
      if (local > 1) local = 1;
      unit.x = seg.ax + (seg.bx - seg.ax) * local;
      unit.y = seg.ay + (seg.by - seg.ay) * local;
      unit.tx = unit.x;
      unit.ty = unit.y;
      applyPos(unit);
      if (unit.type === 'op' || unit.type === 'enemy') {
        setFacing(unit, Math.atan2(seg.by - seg.ay, seg.bx - seg.ax));
      }
      return true;
    }

    /* 移动意图：头顶浮一个词，玩家不用猜敌人是在包抄、增援还是溃退。
       v3.5.3：队员也走这套（战斗日志移除后，这是唯一的行动说明）。
       hold=true 时标签不自动消失，由下一次行为变化接管——行进、包扎、
       倒地这类持续几秒的行为需要一个一直在的标签，闪一下就没等于没写。
       返回 false 表示这次被去重/挤位规则跳过，调用方不要记 lastIntent，
       下一帧还会再试。 */
    var intentFrozen = false;
    /* v3.8.0：正在说话的位置。气泡宽约 11 个单位，落在它边上的意图标签
       会和气泡糊成一块——所以说话的两秒里，这一圈内的意图标签让位。 */
    var speakingSpots = [];

    /* 意图标签画在锚点上方 6.4，气泡画在说话者上方 8.8——两者是否打架
       要看「文字所在的那一行」，不是看脚底坐标。所以这里换算成行坐标再比。 */
    function nearSpeaking(x, y) {
      var rowY = y - 6.4;
      for (var i = 0; i < speakingSpots.length; i++) {
        var sp = speakingSpots[i];
        if (Math.abs(sp.x - x) < 12 && Math.abs((sp.y - 8.8) - rowY) < 5.5) return sp.id;
      }
      return null;
    }

    function showIntent(id, text, kind, hold) {
      var u = units[id];
      if (!u || !text) return false;
      /* 说话的那两秒里，这一行归气泡。原来这里写了 `hit !== id`，
         等于放行「说话者自己的意图标签」，气泡正下方就压着一行字——
         截图里「有雷！散开！」下面糊着「找射界」就是这么来的。 */
      var hit = nearSpeaking(u.x, u.y);
      if (hit) return false;

      /* 四人挤在门口时会有四个「找射界」叠在同一个位置，糊成一团。
         同一片区域同一句话只留一个标签——信息没丢，视觉清爽。
         阈值按标签自身宽度取（字号 2.5 单位、三个字约 7.5 单位宽），
         留一倍余量避免斜向错位时仍然压字。 */
      var dup = false;
      var near = 0;
      Object.keys(units).forEach(function (k) {
        var o = units[k];
        if (o === u || !o.intentEl) return;
        if (Math.abs(o.x - u.x) < 16 && Math.abs(o.y - u.y) < 10) {
          near++;
          if (o.intentEl._text === text) dup = true;
        }
      });
      if (dup) return false;
      if (near > 2) near = 2;

      var prev = u.intentEl;
      if (prev && prev._hold && prev._text === text) return true;
      if (prev) removeNode(prev);
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('class', 'tac-intent' + (kind ? ' k-' + kind : '') + (hold ? ' hold' : ''));
      t.setAttribute('text-anchor', 'middle');
      /* 同区已经有标签时抬高一档：字号 2.5 单位，4 单位一档不会叠 */
      t.setAttribute('y', -(6.4 + near * 4));
      t.textContent = text;
      t._text = text;
      t._hold = !!hold;
      u.g.appendChild(t);
      u.intentEl = t;
      var token = (u.intentToken || 0) + 1;
      u.intentToken = token;
      if (hold) return true;
      later(function () {
        if (intentFrozen) return;   /* 暂停期间标签留着，恢复时统一重计时 */
        if (u.intentToken !== token) return;
        if (u.intentEl) { removeNode(u.intentEl); u.intentEl = null; }
      }, 1600);
      return true;
    }

    /* ---------- v3.8.4 AI 行为可视化 ----------
       行为改了但画面上看不出来，等于没改。这里只画「玩家本来就该看得见」的
       三件事：
         1. 看见的敌人正在往哪绕（包抄弧线）——他的移动方向本来就是公开信息；
         2. 谁被压住了（头顶下压弧）——这是我方火力的直接结果；
         3. 谁在换弹（头顶圆环倒计时）——枪声停了本来也听得出来。
       刻意不画敌人的「最后已知位置」：那是他的内部记忆，画出来等于开图。
       全部沿用同步式写法（节点按 id 复用），避免每帧重建 DOM。 */
    var aiMarks = {};

    function aiNode(id, key, tag, cls) {
      var m = aiMarks[id] || (aiMarks[id] = {});
      if (m[key]) return m[key];
      var n = document.createElementNS(NS, tag);
      n.setAttribute('class', cls);
      n.setAttribute('aria-hidden', 'true');
      if (aiLayer) aiLayer.appendChild(n);
      m[key] = n;
      return n;
    }

    function aiDrop(id, key) {
      var m = aiMarks[id];
      if (!m || !m[key]) return;
      removeNode(m[key]);
      m[key] = null;
    }

    function aiDropAll(id) {
      var m = aiMarks[id];
      if (!m) return;
      ['arc', 'head', 'sup', 'mag', 'magArc'].forEach(function (k) { aiDrop(id, k); });
      delete aiMarks[id];
    }

    function syncAiMarks(snap) {
      if (!aiLayer) return;
      var live = {};

      snap.enemies.forEach(function (e) {
        if (e.status !== 'active' || e.hp <= 0) return;
        if (!units[e.id] || !units[e.id].visible) return;
        live[e.id] = true;

        /* 1. 包抄弧线：从当前位置弯到路线终点 */
        if (e.flanking && e.routeToX != null && e.routeToY != null) {
          var tx = e.routeToX, ty = e.routeToY;
          var dx = tx - e.x, dy = ty - e.y;
          var len = Math.sqrt(dx * dx + dy * dy) || 1;
          if (len > 2.2) {
            var bow = Math.min(2.6, len * 0.2);
            var cx = (e.x + tx) / 2 - dy / len * bow;
            var cy = (e.y + ty) / 2 + dx / len * bow;
            var path = aiNode(e.id, 'arc', 'path', 'tac-ai-arc');
            path.setAttribute('d',
              'M' + e.x.toFixed(2) + ',' + e.y.toFixed(2) +
              ' Q' + cx.toFixed(2) + ',' + cy.toFixed(2) +
              ' ' + tx.toFixed(2) + ',' + ty.toFixed(2));
            var head = aiNode(e.id, 'head', 'circle', 'tac-ai-head');
            head.setAttribute('cx', tx.toFixed(2));
            head.setAttribute('cy', ty.toFixed(2));
            head.setAttribute('r', '0.85');
          } else {
            aiDrop(e.id, 'arc'); aiDrop(e.id, 'head');
          }
        } else {
          aiDrop(e.id, 'arc'); aiDrop(e.id, 'head');
        }

        /* 2. 被压制：头顶一道向下压的弧，宽度随压制值 */
        var sup = e.suppressed || 0;
        if (sup > 0.35) {
          var r0 = 1.5 + sup * 1.5;
          var arc = aiNode(e.id, 'sup', 'path', 'tac-ai-sup');
          arc.setAttribute('d',
            'M' + (e.x - r0).toFixed(2) + ',' + (e.y - 3.6).toFixed(2) +
            ' A' + r0.toFixed(2) + ',' + r0.toFixed(2) + ' 0 0 0 ' +
            (e.x + r0).toFixed(2) + ',' + (e.y - 3.6).toFixed(2));
          arc.setAttribute('opacity', (0.35 + sup * 0.5).toFixed(2));
        } else {
          aiDrop(e.id, 'sup');
        }
      });

      /* 3. 队员换弹：头顶圆环，越接近完成缺口越小 */
      snap.operators.forEach(function (o) {
        if (!o.reloadT || o.reloadT <= 0) { if (aiMarks[o.id]) { aiDrop(o.id, 'mag'); } return; }
        if (o.outside || !o.entered) return;
        if (MULTI && (o.floor || 0) !== viewFloor) return;
        live[o.id] = true;
        var R = 1.35;
        var frac = Math.max(0, Math.min(1, 1 - o.reloadT / 1.1));
        var circ = 2 * Math.PI * R;
        var arc = aiNode(o.id, 'mag', 'path', 'tac-ai-mag');
        arc.setAttribute('d',
          'M' + (o.x - R).toFixed(2) + ',' + (o.y - 5.4).toFixed(2) +
          ' a' + R + ',' + R + ' 0 1 1 ' + (2 * R).toFixed(2) + ',0');
        arc.setAttribute('stroke-dasharray', circ.toFixed(2));
        arc.setAttribute('stroke-dashoffset', (circ * (1 - frac)).toFixed(2));
      });

      /* 清理：不在场 / 已结束的标记必须收掉，否则敌人走出视野、
         被击倒、换层之后，弧线会一直赖在画面上。 */
      Object.keys(aiMarks).forEach(function (id) {
        if (!live[id]) aiDropAll(id);
      });
    }

    /* v3.9.0 入室切角：进屋那一下从门口向两侧各扫 70°。
       两道弧用 dashoffset 动画自己「长出来」，0.85 秒后连节点一起删干净——
       这是演出，不是常驻标记，所以不进 poseMarks，也不做同步。 */
    function sweepIn(id, unit) {
      if (!poseLayer || reduceMotion || !onViewFloor(unit)) return;
      var f = unit.facing || 0;
      var spread = 1.22;      /* 70° */
      var r = 3.6;
      [f - spread, f + spread].forEach(function (a, idx) {
        var from = f, to = a;
        var x1 = unit.x + Math.cos(from) * r, y1 = unit.y + Math.sin(from) * r;
        var x2 = unit.x + Math.cos(to) * r, y2 = unit.y + Math.sin(to) * r;
        var p = document.createElementNS(NS, 'path');
        p.setAttribute('class', 'tac-pose-sweep');
        p.setAttribute('d',
          'M' + x1.toFixed(2) + ',' + y1.toFixed(2) +
          ' A' + r + ',' + r + ' 0 0 ' + (idx ? 1 : 0) + ' ' + x2.toFixed(2) + ',' + y2.toFixed(2));
        poseLayer.appendChild(p);
        later(function () { removeNode(p); }, 900);
      });
    }

    /* ---------- v3.9.0 战术动作层 ----------
       读法是「单位正在做什么战术动作」，不是动画表演：贴墙条表示沿墙 sweep，
       指向虚线表示这条口令是发给谁的，盾形表示他在给别人掩护。
       全部只用线、刻度、短弧和现有配色，和 AI 标记层同一套语言。 */
    var poseMarks = {};

    function poseNode(id, key, tag, cls) {
      var m = poseMarks[id] || (poseMarks[id] = {});
      if (m[key]) return m[key];
      var n = document.createElementNS(NS, tag);
      n.setAttribute('class', cls);
      n.setAttribute('aria-hidden', 'true');
      if (poseLayer) poseLayer.appendChild(n);
      m[key] = n;
      return n;
    }

    function poseDrop(id, key) {
      var m = poseMarks[id];
      if (!m || !m[key]) return;
      removeNode(m[key]);
      m[key] = null;
    }

    function poseDropAll(id) {
      var m = poseMarks[id];
      if (!m) return;
      ['hug', 'hugTick', 'wave', 'waveHead', 'shield', 'guard', 'guardEnd'].forEach(function (k) { poseDrop(id, k); });
      delete poseMarks[id];
    }

    /* 贴墙条几何：找 near 单位内最近的墙，沿它的长边画一条 4.2 单位的带刻度线。
       墙太短（< 3.2）不画——否则刻度会挤成一坨，反而看不清是墙。
       移动中放宽到 2.2：走到墙根再贴上去，视觉上太晚，动作读不出来。
       房间四壁也算墙：真实战术里贴外墙 sweep 是最常见的动作，
       只认内部隔断的话，开局那 40 秒一条都画不出来。 */
    function wallHugAt(x, y, near) {
      var room = getRoom(), walls = getWalls();
      near = near || 1.6;
      var best = null, bestD = 1e9;

      function consider(cand, d) {
        if (d <= near && d < bestD) { bestD = d; best = cand; }
      }
      /* 四壁 */
      consider({
        vert: true, at: room.x - 0.5, span: room.h, from: room.y, len: Math.min(4.2, room.h - 0.4)
      }, Math.abs(x - room.x));
      consider({
        vert: true, at: room.x + room.w + 0.5, span: room.h, from: room.y, len: Math.min(4.2, room.h - 0.4)
      }, Math.abs(x - (room.x + room.w)));
      consider({
        vert: false, at: room.y - 0.5, span: room.w, from: room.x, len: Math.min(4.2, room.w - 0.4)
      }, Math.abs(y - room.y));
      consider({
        vert: false, at: room.y + room.h + 0.5, span: room.w, from: room.x, len: Math.min(4.2, room.w - 0.4)
      }, Math.abs(y - (room.y + room.h)));

      /* 内部隔断 */
      for (var i = 0; i < walls.length; i++) {
        var w = walls[i];
        if (!w || w.w <= 0 || w.h <= 0) continue;
        var cx = x < w.x ? w.x : (x > w.x + w.w ? w.x + w.w : x);
        var cy = y < w.y ? w.y : (y > w.y + w.h ? w.y + w.h : y);
        var dx = x - cx, dy = y - cy;
        var d = Math.sqrt(dx * dx + dy * dy);
        var vert = w.h >= w.w;
        var span = vert ? w.h : w.w;
        if (span < 3.2) continue;
        consider({
          vert: vert,
          at: vert ? (x < w.x + w.w / 2 ? w.x - 0.5 : w.x + w.w + 0.5)
                   : (y < w.y + w.h / 2 ? w.y - 0.5 : w.y + w.h + 0.5),
          span: span,
          from: vert ? w.y : w.x,
          len: Math.min(4.2, span - 0.4)
        }, d);
      }
      if (!best) return null;

      var lx, ly;
      var half = best.len / 2;
      if (best.vert) {
        lx = best.at;
        ly = clamp(y, best.from + half, best.from + best.span - half);
      } else {
        ly = best.at;
        lx = clamp(x, best.from + half, best.from + best.span - half);
      }
      return { vert: best.vert, x: lx, y: ly, len: best.len };
    }

    function isPoseMoving(unit) {
      if (interpolatedRT) return unit.moving;
      return Math.abs(unit.tx - unit.x) + Math.abs(unit.ty - unit.y) > 0.34;
    }

    function syncPose(snap) {
      if (!poseLayer) return;
      var live = {};

      /* 掩护推断：谁在动、谁在看他。以前只有 bound 事件才给 covering，
         但那个事件要玩家下「交替跃进」才触发，平时根本看不到掩护动作。
         这里改成读姿态——一人移动、另一人朝向他就成立，画面自己说话。 */
      var movers = [];
      snap.operators.forEach(function (o) {
        if (o.status !== 'ok' || o.outside || !o.entered) return;
        if (MULTI && (o.floor || 0) !== viewFloor) return;
        var mu = units[o.id];
        if (!mu) return;
        if (isPoseMoving(mu)) movers.push(o);
      });
      function coverFor(o) {
        if (o.status !== 'ok') return false;
        var mu = units[o.id];
        if (!mu) return false;
        if (isPoseMoving(mu)) return false;
        for (var i = 0; i < movers.length; i++) {
          var m = movers[i];
          if (m.id === o.id) continue;
          var dx = m.x - o.x, dy = m.y - o.y;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d < 2.6 || d > 9.5) continue;
          var ang = Math.atan2(dy, dx);
          if (Math.abs(normAngle(ang - (mu.facing || 0))) < 1.05) return true;
        }
        return false;
      }

      snap.operators.forEach(function (o) {
        if (o.status === 'kia' || o.outside || !o.entered) { poseDropAll(o.id); return; }
        if (MULTI && (o.floor || 0) !== viewFloor) { poseDropAll(o.id); return; }
        var u = units[o.id];
        if (!u) return;
        live[o.id] = true;

        /* 1. 贴墙推进：移动时放宽到 2.2（走到墙根再贴就太晚），
           静止时收紧到 1.15（真蹲在墙边才画，否则满屏都是条） */
        var movingNow = isPoseMoving(u);
        var hug = wallHugAt(u.x, u.y, movingNow ? 2.2 : 1.5);
        /* 移动方向要大致平行于墙——直冲墙面的人不是「沿墙推进」，
           给他画贴墙条会把动作读成相反的意图。 */
        if (hug && movingNow) {
          var mvx = Math.abs(interpolatedRT ? u.moveDx : u.tx - u.x);
          var mvy = Math.abs(interpolatedRT ? u.moveDy : u.ty - u.y);
          var par = hug.vert ? mvy > mvx * 0.75 : mvx > mvy * 0.75;
          if (!par) hug = null;
        }
        if (hug) {
          var half = hug.len / 2;
          var main = poseNode(o.id, 'hug', 'path', 'tac-pose-hug');
          main.setAttribute('d', hug.vert
            ? 'M' + hug.x.toFixed(2) + ',' + (hug.y - half).toFixed(2) +
              ' L' + hug.x.toFixed(2) + ',' + (hug.y + half).toFixed(2)
            : 'M' + (hug.x - half).toFixed(2) + ',' + hug.y.toFixed(2) +
              ' L' + (hug.x + half).toFixed(2) + ',' + hug.y.toFixed(2));
          /* 三道刻度：贴墙条与普通辅助线的区别就在这里，梯子状才读得出「沿墙」 */
          var ticks = poseNode(o.id, 'hugTick', 'path', 'tac-pose-hug-tick');
          var d = '';
          for (var ti = -1; ti <= 1; ti++) {
            var off = ti * (hug.len / 3.6);
            if (hug.vert) {
              d += 'M' + (hug.x - 0.55).toFixed(2) + ',' + (hug.y + off).toFixed(2) +
                   ' L' + (hug.x + 0.55).toFixed(2) + ',' + (hug.y + off).toFixed(2);
            } else {
              d += 'M' + (hug.x + off).toFixed(2) + ',' + (hug.y - 0.55).toFixed(2) +
                   ' L' + (hug.x + off).toFixed(2) + ',' + (hug.y + 0.55).toFixed(2);
            }
          }
          ticks.setAttribute('d', d);
        } else {
          poseDrop(o.id, 'hug'); poseDrop(o.id, 'hugTick');
        }

        /* 2. 手势口令：说了话，就画一条指向「这句话是给谁」的短虚线。
           找最近的同层队友，太远（> 11）不画——喊给谁听不该被画成拉线。 */
        if (o.say) {
          var mate = null, mateD = 11;
          snap.operators.forEach(function (m2) {
            if (m2.id === o.id || m2.status !== 'ok') return;
            if (m2.outside || !m2.entered) return;
            if (MULTI && (m2.floor || 0) !== viewFloor) return;
            var dd = Math.sqrt((m2.x - o.x) * (m2.x - o.x) + (m2.y - o.y) * (m2.y - o.y));
            if (dd < mateD) { mateD = dd; mate = m2; }
          });
          if (mate && mateD > 1.6) {
            var ang = Math.atan2(mate.y - o.y, mate.x - o.x);
            var ax = o.x + Math.cos(ang) * 1.5, ay = o.y + Math.sin(ang) * 1.5;
            var bx = o.x + Math.cos(ang) * 3.3, by = o.y + Math.sin(ang) * 3.3;
            var wv = poseNode(o.id, 'wave', 'line', 'tac-pose-wave');
            wv.setAttribute('x1', ax.toFixed(2)); wv.setAttribute('y1', ay.toFixed(2));
            wv.setAttribute('x2', bx.toFixed(2)); wv.setAttribute('y2', by.toFixed(2));
            var hd = poseNode(o.id, 'waveHead', 'polygon', 'tac-pose-wave-head');
            var h1x = bx + Math.cos(ang) * 0.62, h1y = by + Math.sin(ang) * 0.62;
            var h2x = bx + Math.cos(ang + 2.5) * 0.42, h2y = by + Math.sin(ang + 2.5) * 0.42;
            var h3x = bx + Math.cos(ang - 2.5) * 0.42, h3y = by + Math.sin(ang - 2.5) * 0.42;
            hd.setAttribute('points',
              h1x.toFixed(2) + ',' + h1y.toFixed(2) + ' ' +
              h2x.toFixed(2) + ',' + h2y.toFixed(2) + ' ' +
              h3x.toFixed(2) + ',' + h3y.toFixed(2));
          } else {
            poseDrop(o.id, 'wave'); poseDrop(o.id, 'waveHead');
          }
        } else {
          poseDrop(o.id, 'wave'); poseDrop(o.id, 'waveHead');
        }

        /* 3. 掩护符号：被 bound 事件点名、或按姿态推断成立的人，脚边画一个小盾。
           盾朝向他面向的方向——「掩护的是哪个方向」比「他在掩护」更有用。 */
        var cov = !movingNow && (u.g.classList.contains('covering') || coverFor(o));
        if (cov) {
          var f = u.facing || 0;
          var sxp = u.x + Math.cos(f) * 1.85, syp = u.y + Math.sin(f) * 1.85;
          var sh = poseNode(o.id, 'shield', 'path', 'tac-pose-shield');
          var sa = f + Math.PI / 2;
          var p1 = { x: sxp + Math.cos(sa) * 0.55, y: syp + Math.sin(sa) * 0.55 };
          var p2 = { x: sxp - Math.cos(sa) * 0.55, y: syp - Math.sin(sa) * 0.55 };
          var tip = { x: sxp + Math.cos(f) * 0.75, y: syp + Math.sin(f) * 0.75 };
          sh.setAttribute('d',
            'M' + p1.x.toFixed(2) + ',' + p1.y.toFixed(2) +
            ' L' + p2.x.toFixed(2) + ',' + p2.y.toFixed(2) +
            ' L' + tip.x.toFixed(2) + ',' + tip.y.toFixed(2) + ' Z');
        } else {
          poseDrop(o.id, 'shield');
        }

        /* 4. 贴墙条已经在上面按「移动中 2.2 / 站定 1.5」画过。
           原先这里还有一条 60° 警戒弧，但视野锥本来就是朝前的扇形，
           两条弧叠在一起读者只会当成同一条——删掉，把对比度留给视野锥。 */
      });

      Object.keys(poseMarks).forEach(function (id) {
        if (!live[id]) poseDropAll(id);
      });
    }

    /* ---------- v3.8.0 台词气泡 ----------
       画在 units 之上的独立层（tac-say-layer），否则会被后绘制的队员图标压住。
       位置每帧跟着 u.x/u.y 走，用 transform 属性而不是 CSS——CSS 的 transform
       会覆盖属性，两者只能用一个。 */
    function syncSay(u, text) {
      if (!u) return;
      if (!sayLayer) return;
      if (!text) {
        if (u.sayEl) { removeNode(u.sayEl); u.sayEl = null; }
        return;
      }
      if (!u.sayEl || u.sayEl._text !== text) {
        if (u.sayEl) { removeNode(u.sayEl); u.sayEl = null; }
        var g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'tac-say');
        var t = document.createElementNS(NS, 'text');
        t.setAttribute('class', 'tac-say-text');
        t.setAttribute('text-anchor', 'middle');
        t.setAttribute('y', 0);
        t.textContent = text;
        g.appendChild(t);
        sayLayer.appendChild(g);
        u.sayEl = g;
        g._text = text;
        try {
          var bb = t.getBBox();
          var r = document.createElementNS(NS, 'rect');
          r.setAttribute('class', 'tac-say-box');
          r.setAttribute('x', (bb.x - 0.9).toFixed(2));
          r.setAttribute('y', (bb.y - 0.7).toFixed(2));
          r.setAttribute('width', (bb.width + 1.8).toFixed(2));
          r.setAttribute('height', (bb.height + 1.4).toFixed(2));
          g.insertBefore(r, t);
        } catch (err) { /* 量不到就只显示文字，不阻断演出 */ }
        /* 这一圈里已有的意图标签直接收掉：showIntent 只拦新建，
           已经在场上的 hold 标签不会自己消失，得点名清一次。 */
        Object.keys(units).forEach(function (k) {
          var nb = units[k];
          if (nb === u || !nb.intentEl) return;
          if (nearSpeaking(nb.x, nb.y)) clearIntent(k);
        });
      }
      moveSay(u);
    }

    function moveSay(u) {
      var transform = 'translate(' + u.x.toFixed(2) + ',' + (u.y - 8.8).toFixed(2) + ')';
      if (u.sayEl.getAttribute('transform') !== transform) u.sayEl.setAttribute('transform', transform);
    }

    /* 暂停 / 继续。暂停时不清标签——玩家按暂停就是为了看清谁在干什么，
       头顶空掉等于白停；恢复后给非 hold 标签重新起一轮 1.6 秒计时，
       免得暂停期间的旧标签永久赖在头上。 */
    function setFrozen(v) {
      v = !!v;
      if (intentFrozen === v) return;
      intentFrozen = v;
      if (v) return; // Freeze the last displayed pose without jumping a tick forward.
      Object.keys(units).forEach(function (k) {
        var u = units[k];
        if (!u.intentEl || u.intentEl._hold) return;
        var token = (u.intentToken || 0) + 1;
        u.intentToken = token;
        later(function () {
          if (u.intentToken !== token) return;
          if (u.intentEl) { removeNode(u.intentEl); u.intentEl = null; }
        }, 1600);
      });
    }

    function clearIntent(id) {
      var u = units[id];
      if (!u) return;
      u.intentToken = (u.intentToken || 0) + 1;
      if (u.intentEl) { removeNode(u.intentEl); u.intentEl = null; }
      u.lastIntent = null;
    }

    /* 队员意图由快照直驱：文本不变就不动 DOM，变了才换标签。
       20 人局里每帧重画标签会把 rAF 撑爆，这里只做字符串比较。 */
    function syncOpIntent(u, it) {
      if (!it) { clearIntent(u.id); return; }
      if (u.lastIntent === it.t) return;
      if (showIntent(u.id, it.t, it.k, it.hold)) u.lastIntent = it.t;
    }

    function intentKind(reason) {
      if (reason === 'charge' || reason === 'rout') return 'warn';
      if (reason === 'reinforce') return 'info';
      if (reason === 'advance' || reason === 'los') return 'move';
      return 'mute';
    }

    function snapAll() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      Object.keys(units).forEach(function (id) {
        var unit = units[id];
        /* 走到一半的路径先走完：rAF 已停，留着 route 单位会永远冻在半途 */
        if (unit.route) {
          var last = unit.route.segs[unit.route.segs.length - 1];
          unit.x = last.bx; unit.y = last.by;
          unit.route = null;
          unit.walking = false;
          trail(unit);
        }
        if (!interpolatedRT && typeof unit.tx === 'number') {
          unit.x = unit.tx;
          unit.y = unit.ty;
        }
        applyPos(unit);
      });
    }

    function addUnit(id, type, x, y, label, coreR, labelBelow, titleText) {
      var g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'tac-unit ' + type);
      g.setAttribute('data-id', id);

      /* 血泊：倒地时才显形，垫在所有图元下面 */
      var pool = document.createElementNS(NS, 'ellipse');
      pool.setAttribute('rx', '2.6');
      pool.setAttribute('ry', '0.78');
      pool.setAttribute('cy', '1.38');
      pool.setAttribute('class', 'tac-pool');
      g.appendChild(pool);

      if (type !== 'op') {
        var halo = document.createElementNS(NS, 'circle');
        halo.setAttribute('r', coreR + 1.35);
        halo.setAttribute('class', 'tac-halo');
        g.appendChild(halo);
      }

      var core;
      if (type === 'enemy') {
        core = document.createElementNS(NS, 'polygon');
        core.setAttribute('points',
          '0,' + (-coreR) + ' ' + coreR + ',0 0,' + coreR + ' ' + (-coreR) + ',0');
        core.setAttribute('class', 'tac-core tac-diamond');
      } else if (type === 'op') {
        var ring = document.createElementNS(NS, 'circle');
        ring.setAttribute('r', coreR + 0.8);
        ring.setAttribute('class', 'tac-op-ring');
        g.appendChild(ring);
        core = document.createElementNS(NS, 'circle');
        core.setAttribute('r', coreR);
        core.setAttribute('class', 'tac-core');
      } else {
        core = document.createElementNS(NS, 'rect');
        core.setAttribute('x', -coreR);
        core.setAttribute('y', -coreR);
        core.setAttribute('width', coreR * 2);
        core.setAttribute('height', coreR * 2);
        core.setAttribute('rx', 0.4);
        core.setAttribute('class', 'tac-core');
      }
      g.appendChild(core);

      /* 敌我形状之外再加一层内部符号：缩到 1.3 单位后，
         菱形与圆形的区分仍要一眼成立。 */
      if (type === 'enemy') {
        var dot = document.createElementNS(NS, 'circle');
        dot.setAttribute('r', '0.34');
        dot.setAttribute('class', 'tac-enemy-dot');
        g.appendChild(dot);
        var focusRing = document.createElementNS(NS, 'circle');
        focusRing.setAttribute('r', (coreR + 1.9).toFixed(2));
        focusRing.setAttribute('class', 'tac-focus-ring');
        focusRing.setAttribute('fill', 'none');
        g.appendChild(focusRing);
      }

      /* 短枪管和朝外的尖端共用一个角度，开火时只让枪后坐。 */
      var weapon = null;
      if (type === 'op' || type === 'enemy') {
        weapon = document.createElementNS(NS, 'g');
        weapon.setAttribute('class', 'tac-weapon');
        var barrel = document.createElementNS(NS, 'path');
        var edge = coreR + 0.35;
        barrel.setAttribute('d', 'M' + edge + ' -.48 H2.9 V-.9 L3.65 0 2.9 .9 V.48 H' + edge + 'Z');
        barrel.setAttribute('class', 'tac-facing');
        weapon.appendChild(barrel);
        g.appendChild(weapon);
      }

      if (label) {
        var text = document.createElementNS(NS, 'text');
        var innerLabel = type === 'hvt' || type === 'hostage' || type === 'case';
        text.setAttribute('class', innerLabel ? 'tac-inner-label' : 'tac-unit-label');
        text.setAttribute('text-anchor', 'middle');
        var labelY;
        if (innerLabel) labelY = 0.9;
        else if (labelBelow) labelY = coreR + 3.85;
        else labelY = -coreR - 1.2;
        text.setAttribute('y', labelY);
        text.textContent = label;
        g.appendChild(text);
      }

      /* 血条：满血时隐藏，掉血才出现——屏幕上不该有一排常驻的绿条。
         编号在下方时血条改到上方：两者同侧会压在一起（掉血的单位尤为明显）。 */
      var hpW = coreR * 3.1;
      var hpY = labelBelow ? -coreR - 2.2 : coreR + 1.7;
      var hpBg = document.createElementNS(NS, 'rect');
      hpBg.setAttribute('class', 'tac-hp-bg');
      hpBg.setAttribute('x', (-hpW / 2).toFixed(2));
      hpBg.setAttribute('y', hpY.toFixed(2));
      hpBg.setAttribute('width', hpW.toFixed(2));
      hpBg.setAttribute('height', '0.95');
      hpBg.setAttribute('rx', '0.3');
      g.appendChild(hpBg);

      var hpFill = document.createElementNS(NS, 'rect');
      hpFill.setAttribute('class', 'tac-hp-fill');
      hpFill.setAttribute('x', (-hpW / 2).toFixed(2));
      hpFill.setAttribute('y', hpY.toFixed(2));
      hpFill.setAttribute('width', hpW.toFixed(2));
      hpFill.setAttribute('height', '0.95');
      hpFill.setAttribute('rx', '0.3');
      g.appendChild(hpFill);
      var hpValue = null;
      if (type === 'op') {
        hpValue = document.createElementNS(NS, 'text');
        hpValue.setAttribute('class', 'tac-hp-value');
        hpValue.setAttribute('x', '0');
        hpValue.setAttribute('y', (labelBelow ? hpY - 0.75 : hpY + 2.75).toFixed(2));
        hpValue.setAttribute('text-anchor', 'middle');
        g.appendChild(hpValue);
      }

      var downMark = document.createElementNS(NS, 'g');
      downMark.setAttribute('class', 'tac-downmark');
      var dm1 = document.createElementNS(NS, 'line');
      dm1.setAttribute('x1', '-1.85'); dm1.setAttribute('y1', '-1.85');
      dm1.setAttribute('x2', '1.85'); dm1.setAttribute('y2', '1.85');
      var dm2 = document.createElementNS(NS, 'line');
      dm2.setAttribute('x1', '1.85'); dm2.setAttribute('y1', '-1.85');
      dm2.setAttribute('x2', '-1.85'); dm2.setAttribute('y2', '1.85');
      downMark.appendChild(dm1);
      downMark.appendChild(dm2);
      g.appendChild(downMark);

      /* 跨层进度环（v3.0）：楼梯井穿越 3 秒计时 */
      var RING_R = coreR + 2.2;
      var ringLen = Math.round(2 * Math.PI * RING_R * 10) / 10;
      var stairRing = document.createElementNS(NS, 'circle');
      stairRing.setAttribute('class', 'tac-stair-ring');
      stairRing.setAttribute('r', RING_R.toFixed(2));
      stairRing.setAttribute('fill', 'none');
      stairRing.setAttribute('stroke-dasharray', ringLen);
      stairRing.setAttribute('stroke-dashoffset', ringLen);
      stairRing.setAttribute('transform', 'rotate(-90)');
      g.appendChild(stairRing);

      var title = document.createElementNS(NS, 'title');
      title.textContent = titleText || id;
      g.appendChild(title);

      unitsLayer.appendChild(g);
      if (stairRing.style) stairRing.style.display = 'none';
      else stairRing.setAttribute('style', 'display:none');
      var unit = {
        id: id, type: type, g: g, core: core, weapon: weapon,
        hpFill: hpFill, hpW: hpW, hpBg: hpBg, hpValue: hpValue,
        stairRing: stairRing, ringLen: ringLen,
        x: x, y: y, tx: x, ty: y, inside: false, floor: 0, visible: true
      };
      units[id] = unit;
      applyPos(unit);
      if (weapon) applyFacing(unit);
      return unit;
    }

    function trail(unit) {
      if (unit.type === 'op' || !onViewFloor(unit) || !unit.visible || !fxRoom(1)) return;
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', unit.x.toFixed(2));
      c.setAttribute('cy', unit.y.toFixed(2));
      c.setAttribute('r', unit.type === 'op' ? 0.6 : 0.5);
      c.setAttribute('class', 'tac-trail ' + unit.type);
      effectsLayer.appendChild(c);
      later(function () { removeNode(c); }, 240);
    }

    function placeOutside(entry, index, count) {
      return TAC.placeOutside(mission.layout, entry, index, count);
    }

    function placeInside(entry, index, count) {
      return TAC.placeInside(space, entry, index, count);
    }

    /* 我方：先放在入口外 */
    var groups = {};
    var opStateById = {};
    (state.operators || []).forEach(function (op) {
      opStateById[op.id] = op;
      var eid = op.entryId || plan.primaryEntry;
      if (!groups[eid]) groups[eid] = [];
      groups[eid].push(op);
    });

    var guardId = null;
    var escapeCarrierId = null;
    (state.enemies || []).forEach(function (en) {
      if (en.behavior === 'guard') guardId = en.id;
      if (en.behavior === 'escape') escapeCarrierId = en.id;
    });

    Object.keys(groups).forEach(function (eid) {
      var entry = findEntry(eid);
      var list = groups[eid];
      list.forEach(function (op, index) {
        var pos = placeOutside(entry, index, list.length);
        var slotLabel = String(op.callsign || op.id).split('-').pop() || op.id;
        /* 图标直径：旧值 2.05（含外环约 6 单位 / 31px）在竖屏上压住掩体与走廊，
           且入口外集结点间距 6.4 单位，四人并排几乎贴在一起。收小到 1.72。 */
        var unit = addUnit(op.id, 'op', pos.x, pos.y, slotLabel, 1.65, index % 2 === 1, op.callsign || op.id);
        var v = inward(entry);
        setFacing(unit, Math.atan2(v.y, v.x));
        if (typeof op.hp === 'number') setHp(op.id, op.hp, op.hpMax || DATA.OP_HP);
      });
    });

    /* 敌方 */
    (state.enemies || []).forEach(function (e) {
      var unit = addUnit(e.id, 'enemy', e.x, e.y, null, 1.49);
      (e.traits || []).forEach(function (t) {
        unit.g.classList.add('trait-' + t);
      });
      if (typeof e.hp === 'number') setHp(e.id, e.hp, e.hpMax || 3);
    });

    /* 人质 / 目标 / 情报箱 */
    if (state.hostage) {
      addUnit('HOSTAGE', 'hostage', state.hostage.x, state.hostage.y, 'H', 1.82);
    }
    if (state.hvt) {
      addUnit('HVT', 'hvt', state.hvt.x, state.hvt.y, 'T', 2.0);
    }
    if (mission.case) {
      var caseMarker = addUnit('CASE', 'case', mission.case.x, mission.case.y, 'C', 1.49);
      caseMarker.floor = mission.case.floor || 0;
    }

    if (!RT_SESSION) updateFog(true);

    /* ---------- 效果 ---------- */
    function fxRoom(n) {
      return effectsLayer.childElementCount + (n || 1) < 120;
    }

    function shotImpact(p, result) {
      if (!p || impactLayer.childElementCount >= 24) return;
      var mark = document.createElementNS(NS, 'path');
      /* 四角标记命中，菱形标记吸收，偏离单位的像素碎屑标记打偏。 */
      var shape = result === 'miss' ? 'M-1.2 .5h.9M.6-.8h.9M.7 .8h.55' :
        result === 'armor' ? 'M0 -3.8L3.8 0 0 3.8 -3.8 0Z' :
        'M-3.5 -1.6v-1.9h1.9M1.6 -3.5h1.9v1.9M3.5 1.6v1.9H1.6M-1.6 3.5h-1.9V1.6';
      mark.setAttribute('d', shape);
      mark.setAttribute('transform', 'translate(' + p.x.toFixed(2) + ' ' + p.y.toFixed(2) + ')');
      mark.setAttribute('class', 'tac-impact ' + result);
      impactLayer.appendChild(mark);
      later(function () { removeNode(mark); }, 330);
    }

    function drawShot(from, to, side, result, muzzle) {
      var dx = to.x - from.x, dy = to.y - from.y;
      var length = Math.sqrt(dx * dx + dy * dy);
      if (length < 0.05 || !fxRoom(1)) return;
      var start = muzzle ? Math.min(from.weapon ? 3.35 : 1.2, length * 0.55) : 0;
      var heading = from.heading == null ? Math.atan2(dy, dx) : from.heading;
      var x = from.x + Math.cos(heading) * start;
      var y = from.y + Math.sin(heading) * start;
      var shot = document.createElementNS(NS, 'g');
      shot.setAttribute('class', 'tac-shot');
      shot.setAttribute('pointer-events', 'none');
      var line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', x.toFixed(2));
      line.setAttribute('y1', y.toFixed(2));
      line.setAttribute('x2', to.x.toFixed(2));
      line.setAttribute('y2', to.y.toFixed(2));
      line.setAttribute('class', 'tac-tracer ' + side + ' ' + result);
      shot.appendChild(line);
      if (muzzle) {
        var flash = document.createElementNS(NS, 'path');
        flash.setAttribute('d', 'M-.3 -.5H.6L1.6 -1.1 1.4 -.4 2.4 0 1.4 .4 1.6 1.1 .6 .5H-.3Z');
        flash.setAttribute('class', 'tac-muzzle ' + side);
        var socket = document.createElementNS(NS, 'g');
        socket.setAttribute('transform', 'translate(' + x.toFixed(2) + ' ' + y.toFixed(2) + ') rotate(' +
          (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1) + ')');
        socket.appendChild(flash);
        shot.appendChild(socket);
      }
      effectsLayer.appendChild(shot);
      later(function () { removeNode(shot); }, 250);
    }

    function showShot(shooter, target, side, result) {
      if (!shooter || !onViewFloor(target) || (side !== 'sniper' && !onViewFloor(shooter))) return;
      var dx = target.x - shooter.x, dy = target.y - shooter.y;
      var gap = Math.sqrt(dx * dx + dy * dy);
      var angle = Math.atan2(dy, dx);
      var seen = side !== 'enemy' || (shooter.visible && pointVisible(shooter.x, shooter.y));
      /* 迷雾中的近身来火只画靠近受击者的一小段，保留方向提示。 */
      if (!seen && (gap < 6 || gap > VISION_R || shotPathLength(shooter, target) < gap - 0.2)) return;
      var aim = { x: target.visible ? target.drawX : target.x, y: target.visible ? target.drawY : target.y };
      if (result === 'miss') {
        var offset = Math.random() < 0.5 ? 3.8 : -3.8;
        aim.x -= Math.sin(angle) * offset;
        aim.y += Math.cos(angle) * offset;
      }
      var from = seen
        ? (shooter.weapon ? { x: shooter.drawX, y: shooter.drawY, weapon: true } : shooter)
        : { x: aim.x - Math.cos(angle) * 4, y: aim.y - Math.sin(angle) * 4 };
      if (result === 'miss' && gap > 0.05 && side !== 'sniper') {
        var path = shotPathLength(from, aim);
        var length = dist2(from.x, from.y, aim.x, aim.y);
        aim.x = from.x + (aim.x - from.x) * path / length;
        aim.y = from.y + (aim.y - from.y) * path / length;
      }
      if (seen) {
        showShotPose(shooter, Math.atan2(aim.y - from.y, aim.x - from.x));
        if (shooter.weapon) from.heading = displayAngle(shooter) * Math.PI / 180;
      }
      drawShot(from, aim, side, result, seen);
      shotImpact(aim, result);
      return true;
    }

    function showOpInjury(unit, source, blast, result) {
      if (!onViewFloor(unit) || !unit.visible) return;
      if (!source || blast || !showShot(source, unit, 'enemy', result)) shotImpact(unit, result);
      if (result === 'hit') splatter(unit, 'blood');
    }

    function impactSpark(p, tint) {
      if (!p) return;
      var count = fxRoom(3) ? 3 : 1;
      for (var i = 0; i < count; i++) {
        var line = document.createElementNS(NS, 'line');
        var ang = Math.random() * Math.PI * 2;
        var len = 1.1 + Math.random() * 2.4;
        var sx = p.x + Math.cos(ang) * 0.4;
        var sy = p.y + Math.sin(ang) * 0.4;
        line.setAttribute('x1', sx.toFixed(2));
        line.setAttribute('y1', sy.toFixed(2));
        line.setAttribute('x2', (sx + Math.cos(ang) * len).toFixed(2));
        line.setAttribute('y2', (sy + Math.sin(ang) * len).toFixed(2));
        line.setAttribute('class', 'tac-spark ' + (tint || ''));
        effectsLayer.appendChild(line);
        later(function (node) {
          return function () { removeNode(node); };
        }(line), 340);
      }
    }

    function splatter(p, tint) {
      if (!p) return;
      var count = fxRoom(5) ? 5 : 2;
      for (var i = 0; i < count; i++) {
        var ang = Math.random() * Math.PI * 2;
        var dist = 0.6 + Math.random() * 3.2;
        var c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', (p.x + Math.cos(ang) * dist).toFixed(2));
        c.setAttribute('cy', (p.y + Math.sin(ang) * dist * 0.8).toFixed(2));
        c.setAttribute('r', (0.35 + Math.random() * 0.75).toFixed(2));
        c.setAttribute('class', 'tac-splat ' + (tint || ''));
        effectsLayer.appendChild(c);
        later(function (node) {
          return function () { removeNode(node); };
        }(c), 920);
      }
    }

    function shockRing(p, cls) {
      if (!p || !fxRoom(1)) return;
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', p.x);
      c.setAttribute('cy', p.y);
      c.setAttribute('r', 1);
      c.setAttribute('class', 'tac-shock ' + (cls || ''));
      effectsLayer.appendChild(c);
      later(function () { removeNode(c); }, 780);
    }

    var lastFlashAt = { white: -1e9, warm: -1e9 };
    function screenFlash(cls) {
      if (!fxRoom(1)) return;
      var key = cls || 'white';
      var t = now();
      /* 破门和强光的全景提示做限流，保持地图对比。 */
      if (reduceMotion || t - lastFlashAt[key] < 260) return;
      lastFlashAt[key] = t;
      var r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', overview.x);
      r.setAttribute('y', overview.y);
      r.setAttribute('width', overview.w);
      r.setAttribute('height', overview.h);
      r.setAttribute('class', 'tac-screen-flash ' + (cls || 'white'));
      overlayLayer.appendChild(r);
      later(function () { removeNode(r); }, 500);
    }

    function debris(p, cls) {
      if (!p) return;
      var count = fxRoom(5) ? 4 : 2;
      for (var i = 0; i < count; i++) {
        var ang = Math.random() * Math.PI * 2;
        var len = 0.8 + Math.random() * 2.2;
        var line = document.createElementNS(NS, 'line');
        line.setAttribute('x1', p.x.toFixed(2));
        line.setAttribute('y1', p.y.toFixed(2));
        line.setAttribute('x2', (p.x + Math.cos(ang) * len).toFixed(2));
        line.setAttribute('y2', (p.y + Math.sin(ang) * len).toFixed(2));
        line.setAttribute('class', 'tac-debris ' + (cls || ''));
        effectsLayer.appendChild(line);
        later(function (node) {
          return function () { removeNode(node); };
        }(line), 620);
      }
    }

    function smokeCloud(p, type) {
      if (!p) return;
      var epoch = floorEpoch;
      var count = type === 'dust' ? 1 : 3;
      for (var i = 0; i < count; i++) {
        (function (i) {
          later(function () {
            if (epoch !== floorEpoch || !fxRoom(1)) return;
            var ang = (i / count) * Math.PI * 2 + Math.random() * 0.6;
            var dist = i === 0 ? 0 : 2 + Math.random() * 2.5;
            var c = document.createElementNS(NS, 'circle');
            c.setAttribute('cx', (p.x + Math.cos(ang) * dist).toFixed(2));
            c.setAttribute('cy', (p.y + Math.sin(ang) * dist * 0.7).toFixed(2));
            c.setAttribute('r', type === 'dust' ? 3.5 : (3 + Math.random() * 2.5).toFixed(2));
            c.setAttribute('class', 'tac-burst ' + type);
            effectsLayer.appendChild(c);
            later(function () { removeNode(c); }, 2900);
          }, i * 90);
        })(i);
      }
    }

    function burst(x, y, type) {
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', x);
      c.setAttribute('cy', y);
      var br = type === 'smoke' ? 5.5
        : type === 'breach' ? 3.8
        : type === 'frag' ? 4.4
        : type === 'flash' ? 3.2
        : 2.2;
      c.setAttribute('r', br);
      c.setAttribute('class', 'tac-burst ' + (type || ''));
      effectsLayer.appendChild(c);

      /* 爆点加一层高亮核心，避免大片暗色平铺 */
      if (type === 'frag' || type === 'breach') {
        var core = document.createElementNS(NS, 'circle');
        core.setAttribute('cx', x);
        core.setAttribute('cy', y);
        core.setAttribute('r', (br * 0.45).toFixed(2));
        core.setAttribute('class', 'tac-burst-core ' + type);
        effectsLayer.appendChild(core);
        later(function () { removeNode(core); }, 360);
      }

      later(function () {
        removeNode(c);
      }, type === 'smoke' ? 2800 : type === 'breach' ? 1250 : 700);
    }

    /* 血条：宽度按比例收缩，接近见底时换色 */
    function setHp(id, hp, hpMax) {
      var u = units[id];
      if (!u || !u.hpFill || (hp === u.hp && hpMax === u.hpMax)) return;
      var ratio = hpMax > 0 ? Math.max(0, Math.min(1, hp / hpMax)) : 0;
      u.hpFill.setAttribute('width', Math.max(0, u.hpW * ratio).toFixed(2));
      var g = u.g;
      g.classList.toggle('hp-hurt', ratio < 0.999);
      syncHpStatus(u, ratio);
      if (u.hpValue) {
        var label = DATA.hpText(hp, hpMax);
        if (u.hpValue.textContent !== label) u.hpValue.textContent = label;
      }
      u.hp = hp;
      u.hpMax = hpMax;
    }

    function syncHpStatus(u, ratio) {
      u.g.classList.toggle('hp-mid', !u.downed && ratio > 0.34 && ratio <= 0.66);
      u.g.classList.toggle('hp-low', !u.downed && ratio > 0.001 && ratio <= 0.34);
      u.g.classList.toggle('hp-empty', !!u.downed || ratio <= 0.001);
    }

    function setDowned(id, on) {
      var u = units[id];
      if (!u || !!u.downed === !!on) return;
      u.downed = !!on;
      u.g.classList.toggle('downed', u.downed);
      syncHpStatus(u, u.hpMax > 0 ? u.hp / u.hpMax : 0);
    }

    function pulse(id, cls, ms) {
      var u = units[id];
      if (!u) return;
      u.g.classList.add(cls);
      later(function () { u.g.classList.remove(cls); }, ms || 1200);
    }

    function kick(id, cls, ms) {
      var u = units[id];
      if (!u) return;
      tacDbg.kick++;
      var key = 'k_' + cls;
      u[key] = (u[key] || 0) + 1;
      var token = u[key];
      /* 连续命中延长状态提示。动画正在运行时无需查布局或重启。 */
      u.g.classList.add(cls);
      later(function () {
        if (u[key] === token) u.g.classList.remove(cls);
      }, ms || 260);
    }

    function markDown(id) {
      var u = units[id];
      if (!u) return;
      if (u.markedDown) return;
      u.markedDown = true;
      u.g.classList.add('down');
      if (!u.g.querySelector('.tac-dead-mark')) {
        var mark = document.createElementNS(NS, 'text');
        mark.setAttribute('class', 'tac-dead-mark');
        mark.setAttribute('text-anchor', 'middle');
        mark.setAttribute('y', '1.1');
        mark.textContent = '×';
        u.g.appendChild(mark);
      }
    }

    function zonePoint(depth) {
      var points = [];
      (state.enemies || []).forEach(function (e) {
        if (e.depth === depth) points.push(e);
      });
      if (depth === 'far') {
        if (state.hvt) points.push(state.hvt);
        if (state.hostage) points.push(state.hostage);
      }
      if (points.length) {
        var x = 0, y = 0;
        points.forEach(function (p) { x += p.x; y += p.y; });
        return { x: x / points.length, y: y / points.length };
      }
      var entry = findEntry(plan.primaryEntry);
      var v = inward(entry);
      var dist = depth === 'far' ? 16 : 7;
      return { x: entry.x + v.x * dist, y: entry.y + v.y * dist };
    }

    function moveTowardEscape(id, fraction) {
      var u = units[id];
      if (!u || !mission.escape) return;
      var escape = findEntry(mission.escape.entryId);
      var start = { x: u.x, y: u.y };
      var tgt = {
        x: start.x + (escape.x - start.x) * fraction,
        y: start.y + (escape.y - start.y) * fraction
      };
      var path = space.findPath(u.x, u.y, tgt.x, tgt.y) || [tgt];
      walkTo(u, path, 820);
    }

    function escapeUnit(id) {
      var u = units[id];
      if (!u) return;
      var escape = findEntry(mission.escape.entryId);
      var v = inward(escape);
      var tgt = { x: escape.x - v.x * 4, y: escape.y - v.y * 4 };
      var path = space.findPath(u.x, u.y, tgt.x, tgt.y) || [tgt];
      walkTo(u, path, 1100);
      later(function () { u.g.classList.add('escaped'); }, 1080);
    }

    function entryPoint(id) {
      var e = findEntry(id);
      return e ? { x: e.x, y: e.y } : null;
    }

    /* ---------- 事件 ---------- */
    function handleEvent(e) {
      if (!e) return;
      if (!interpolatedRT) scheduleFog();

      if (e.kind === 'breach') {
        if (viewFloor !== 0) return;
        var p = entryPoint(e.entryId);
        if (p) {
          /* 入口坐标贴在房间边界上，特效要往室内推一点才不会被画幅裁掉 */
          var iv = inward(findEntry(e.entryId));
          var bp = { x: p.x + iv.x * 2.4, y: p.y + iv.y * 2.4 };
          screenFlash('warm');
          shockRing(bp, 'good');
          burst(bp.x, bp.y, 'breach');
          smokeCloud(bp, 'dust');
          debris(bp, 'dust');
          hitStop(55, 2);
        }
        if (e.secondaryId) {
          var s = entryPoint(e.secondaryId);
          if (s) {
            var iv2 = inward(findEntry(e.secondaryId));
            var sp = { x: s.x + iv2.x * 2.4, y: s.y + iv2.y * 2.4 };
            burst(sp.x, sp.y, 'breach');
            debris(sp, 'dust');
          }
        }
        return;
      }

      if (e.kind === 'sniper' && e.result !== 'no-target') {
        var targetUnit = units[e.targetId];
        if (onViewFloor(targetUnit)) {
          var sniperHit = e.result === 'hit';
          showShot(mission.overwatch, targetUnit, 'sniper', sniperHit ? 'hit' : 'miss');
          if (sniperHit) {
            markDown(e.targetId);
            splatter(targetUnit, 'ichor');
          }
        }
        return;
      }

      if (e.kind === 'sniperShot') {
        var snFrom = (mission.overwatch && mission.overwatch.available)
          ? mission.overwatch
          : { x: (room.x + room.w) + 8, y: room.y - 8 };
        var snId = e.result === 'pin' ? 'HVT' : e.targetId;
        var snTgt = units[snId];
        if (onViewFloor(snTgt)) {
          showShot(snFrom, snTgt, 'sniper', e.result === 'kill' ? 'hit' : e.result === 'armor' ? 'armor' : 'miss');
          if (e.result === 'kill') {
            markDown(snId);
            splatter(snTgt, 'ichor');
          } else if (e.result === 'pin') {
            kick(snId, 'stunned', 900);
          }
        }
        return;
      }

      if (e.kind === 'skill') {
        var skillUnit = units[e.opId];
        if (skillUnit) {
          pulse(e.opId, 'treated', 1400);
          kick(e.opId, 'firing', 220);
        }
        (e.downIds || []).forEach(function (id) {
          markDown(id);
          if (units[id]) splatter(units[id], 'ichor');
        });
        (e.stunIds || []).forEach(function (id) {
          kick(id, 'stunned', 1200);
        });
        return;
      }

      if (e.kind === 'skillProc') {
        pulse(e.opId, 'treated', 1200);
        return;
      }

      if (e.kind === 'armorBreak') {
        var armored = units[e.targetId];
        if (armored) {
          armored.g.classList.remove('trait-armor');
          if (onViewFloor(armored) && armored.visible) impactSpark(armored, 'armor');
          pulse(e.targetId, 'treated', 700);
        }
        return;
      }

      if (e.kind === 'volatile') {
        var volatileUnit = units[e.enemyId];
        if (onViewFloor(volatileUnit)) {
          shockRing(volatileUnit, 'frag');
          burst(volatileUnit.x, volatileUnit.y, 'frag');
          debris(volatileUnit, 'dust');
          splatter(volatileUnit, 'ichor');
          screenFlash('warm');
        }
        if (e.opId) kick(e.opId, 'hit', 360);
        return;
      }

      if (e.kind === 'lurkerReveal') {
        var lurker = units[e.enemyId];
        if (lurker) {
          lurker.g.classList.remove('trait-lurker');
          pulse(e.enemyId, 'hit-pulse', 900);
          kick(e.enemyId, 'stunned', 600);
        }
        return;
      }

      if (e.kind === 'frag') {
        if (viewFloor === 0) {
          var fp = zonePoint(e.depth);
          screenFlash('warm');
          shockRing(fp, 'frag');
          burst(fp.x, fp.y, 'frag');
          debris(fp, 'frag');
        }
        (e.killedIds || []).forEach(function (id) {
          markDown(id);
          if (onViewFloor(units[id])) splatter(units[id], 'ichor');
        });
        return;
      }

      if (e.kind === 'enemyBlast' || e.kind === 'throwable') {
        if ((e.floor || 0) !== viewFloor) return;
        var zp = typeof e.x === 'number' && typeof e.y === 'number' ? e : zonePoint(e.depth);
        if (e.kind === 'enemyBlast' || e.type === 'frag') {
          shockRing(zp, 'frag');
          burst(zp.x, zp.y, 'frag');
          debris(zp, 'frag');
          return;
        }
        if (e.type === 'flash') {
          screenFlash('white');
          shockRing(zp, '');
          burst(zp.x, zp.y, 'flash');
          (e.stunnedIds || []).forEach(function (id) {
            kick(id, 'stunned', 1600);
          });
        } else if (e.type === 'smoke') {
          smokeCloud(zp, 'smoke');
        } else if (e.type === 'emp') {
          screenFlash('white');
          shockRing(zp, 'emp');
          (e.stunnedIds || []).forEach(function (id) {
            kick(id, 'stunned', 1400);
          });
        } else if (e.type === 'teargas') {
          smokeCloud(zp, 'gas');
        }
        return;
      }

      if (e.kind === 'radio' && e.key === 'join') {
        /* 位置由紧随其前的 move 事件驱动，这里只标记入场 */
        var joiner = e.opId ? units[e.opId] : null;
        if (joiner) {
          joiner.inside = true;
          pulse(e.opId, 'treated', 520);
        }
        return;
      }

      if (e.kind === 'entry') {
        var primaryEntry = findEntry(e.entryId);
        var secondaryEntry = e.secondaryId ? findEntry(e.secondaryId) : null;
        if (RT_SESSION) {
          /* 实时路径：位置由 syncState 直驱，这里只标记入场 */
          var sweepN = 0;
          var sweepEpoch = floorEpoch;
          (state.operators || []).forEach(function (op) {
            var u = units[op.id];
            if (!u) return;
            if (e.suppressionOpId && op.id === e.suppressionOpId) return;
            u.inside = true;
            /* 位置要等下一帧 syncState 才落到门内，所以切角延 120ms 再画，
               否则两道弧会开在楼外的集结位上。
               四个人挤在门口同时切角会叠成一团光斑，只给先头两人画。 */
            if (sweepN < 2) {
              sweepN++;
              (function (uid, unit) {
                later(function () { if (sweepEpoch === floorEpoch) sweepIn(uid, unit); }, 120);
              })(op.id, u);
            }
          });
        } else {
          (state.operators || []).forEach(function (op) {
            var u = units[op.id];
            if (!u) return;
            if (e.suppressionOpId && op.id === e.suppressionOpId) return;
            var entry = op.entryId === (secondaryEntry && secondaryEntry.id) ? secondaryEntry : primaryEntry;
            var group = groups[entry.id] || [];
            var index = group.indexOf(op);
            var pos2 = placeInside(entry, Math.max(0, index), group.length);
            u.inside = true;
            var iv = inward(entry);
            setFacing(u, Math.atan2(iv.y, iv.x));
            setPos(u, pos2.x, pos2.y);
          });
        }
        if (viewFloor !== 0) return;
        burst(primaryEntry.x, primaryEntry.y, 'breach');
        debris(primaryEntry, 'dust');
        if (secondaryEntry) {
          burst(secondaryEntry.x, secondaryEntry.y, 'breach');
          debris(secondaryEntry, 'dust');
        }
        return;
      }

      if (e.kind === 'bound') {
        /* 掩护组用脚边的小盾提示。 */
        Object.keys(units).forEach(function (id) {
          if (units[id].type === 'op') units[id].g.classList.remove('covering');
        });
        (e.cover || []).forEach(function (id) {
          if (units[id]) units[id].g.classList.add('covering');
        });
        return;
      }

      if (e.kind === 'move') {
        var mover = units[e.id];
        if (!mover) return;
        if (!RT_SESSION) walkTo(mover, e.path, e.dur);
        /* 实时路径：位置由 syncState 直驱。队员意图也由快照驱动（syncOpIntent），
           这里只处理敌人；非实时回放没有快照，双方都靠事件浮词。 */
        if (e.intent && (!RT_SESSION || e.side === 'enemy')) {
          showIntent(e.id, e.intent, intentKind(e.reason), false);
        }
        if (e.reason === 'charge' || e.reason === 'rout') kick(e.id, 'stunned', 420);
        return;
      }

      if (e.kind === 'drag') {
        var carrier = units[e.id];
        var victimU = units[e.victimId];
        if (e.phase === 'drag') {
          if (!RT_SESSION) {
            if (carrier) walkTo(carrier, e.path, e.dur);
            if (victimU) {
              walkTo(victimU, e.victimPath, e.dur);
              victimU.g.classList.add('dragged');
            }
          } else if (victimU && victimU.g.classList) {
            victimU.g.classList.add('dragged');
          }
        } else if (e.phase === 'check') {
          if (carrier) kick(e.id, 'treated', 620);
          if (victimU) pulse(e.victimId, 'treated', 900);
        }
        return;
      }

      if (e.kind === 'pinned') {
        var pinU = units[e.enemyId];
        if (onViewFloor(pinU) && pinU.visible) {
          kick(e.enemyId, 'stunned', 760);
          impactSpark({ x: pinU.x + 0.8, y: pinU.y - 1.2 }, '');
        }
        return;
      }

      if (e.kind === 'enemyShot') {
        showShot(units[e.shooterId], units[e.targetId], 'enemy', 'miss');
        return;
      }

      if (e.kind === 'engage') {
        var opUnit = units[e.opId];
        var enemyUnit = units[e.targetId];
        if (!opUnit || !enemyUnit || e.result === 'jam' || e.result === 'dry') return;
        var enemyDown = e.result === 'down';
        showShot(opUnit, enemyUnit, 'friendly', enemyDown ? 'hit' : e.result);
        if (!RT_SESSION && typeof e.targetHp === 'number') setHp(e.targetId, e.targetHp, e.targetHpMax);
        if (enemyDown) {
          markDown(e.targetId);
          if (onViewFloor(enemyUnit)) splatter(enemyUnit, 'ichor');
        } else if (e.result === 'hit') {
          kick(e.targetId, 'hit', 300);
        }
        return;
      }

      if (e.kind === 'wound' || e.kind === 'downed') {
        var injured = units[e.opId];
        if (!injured) return;
        var downed = e.kind === 'downed';
        var absorbed = !downed && e.dmg === 0;
        var source = units[e.sourceId];
        if (e.protectedOpId) {
          showShot(source, units[e.protectedOpId], 'enemy', 'armor');
          source = null;
        }
        showOpInjury(injured, source, e.blast || e.damageKind === 'blast', absorbed ? 'armor' : 'hit');
        if (!absorbed) kick(e.opId, 'hit', downed ? 460 : 340);
        if (!RT_SESSION) setHp(e.opId, downed ? 0 : e.hp, e.hpMax || injured.hpMax || DATA.OP_HP);
        if (downed) setDowned(e.opId, true);
        else if (e.hp / e.hpMax <= 0.34) pulse(e.opId, 'hp-crit', 1000);
        return;
      }

      if (e.kind === 'bleeding') {
        var bleedU = units[e.opId];
        if (onViewFloor(bleedU)) {
          pulse(e.opId, 'bleeding', 760);
          if (fxRoom(1)) {
            var drop = document.createElementNS(NS, 'circle');
            drop.setAttribute('cx', (bleedU.x + (Math.random() - 0.5) * 1.6).toFixed(2));
            drop.setAttribute('cy', (bleedU.y + 1.0).toFixed(2));
            drop.setAttribute('r', '0.42');
            drop.setAttribute('class', 'tac-blooddrop');
            effectsLayer.appendChild(drop);
            later(function () { removeNode(drop); }, 900);
          }
        }
        return;
      }

      if (e.kind === 'bleedout') {
        var deadU = units[e.opId];
        if (deadU) {
          setHp(e.opId, 0, deadU.hpMax || DATA.OP_HP);
          setDowned(e.opId, true);
          if (deadU.g.classList) deadU.g.classList.remove('dragged');
          deadU.g.classList.add('kia');
          if (onViewFloor(deadU)) shotImpact(deadU, 'hit');
        }
        return;
      }

      if (e.kind === 'revive') {
        var revU = units[e.victimId];
        if (revU) {
          setDowned(e.victimId, false);
          if (revU.g.classList) revU.g.classList.remove('dragged');
          setHp(e.victimId, e.hp, e.hpMax);
          pulse(e.victimId, 'treated', 1200);
        }
        return;
      }

      if (e.kind === 'medkit') {
        var medU = units[e.opId];
        if (medU) {
          setHp(e.opId, e.hp, e.hpMax);
          pulse(e.opId, 'treated', 940);
        }
        return;
      }

      if (e.kind === 'casualty') {
        var victim = units[e.opId];
        if (victim) {
          showOpInjury(victim, units[e.sourceId], e.blast, 'hit');
          kick(e.opId, 'hit', 360);
          later(function () {
            victim.g.classList.add(e.severity === 'kia' ? 'kia' : 'wia');
          }, 240);
        }
        return;
      }

      if (e.kind === 'enemyVolley') {
        /* 旧回放只提供齐射与压制，没有每发的命中判定。 */
        var activeOps = (state.operators || []).filter(function (op) {
          var unit = units[op.id];
          return onViewFloor(unit) && !unit.g.classList.contains('kia') && !unit.g.classList.contains('downed');
        });
        if (activeOps.length) {
          var suppressedOp = activeOps[e.round % activeOps.length];
          kick(suppressedOp.id, 'suppressed', 900);
        }
        return;
      }

      if (e.kind === 'medkit') {
        var medUnit = units[e.opId];
        if (medUnit) {
          pulse(e.opId, 'treated', 1600);
          shockRing(medUnit, 'good');
          burst(medUnit.x, medUnit.y, 'good');
        }
        return;
      }

      if (e.kind === 'hostageFound') {
        var found = units.HOSTAGE || addUnit('HOSTAGE', 'hostage', e.x, e.y, 'H', 1.82);
        found.floor = e.floor || 0;
        setUnitVisible(found, onViewFloor(found));
        return;
      }

      if (e.kind === 'guardThreat') {
        if (onViewFloor(units.HOSTAGE)) pulse('HOSTAGE', 'threat', 1200);
        return;
      }

      if (e.kind === 'hostageDown') {
        var hostageUnit = units.HOSTAGE;
        if (onViewFloor(hostageUnit) && hostageUnit.visible) {
          if (e.cause !== 'guard' || !showShot(units[guardId], hostageUnit, 'enemy', 'hit')) {
            shotImpact(hostageUnit, 'hit');
          }
          splatter(hostageUnit, 'blood');
        }
        markDown('HOSTAGE');
        return;
      }

      if (e.kind === 'hvtDown') {
        var hvd = units.HVT;
        if (onViewFloor(hvd)) {
          shotImpact(hvd, 'hit');
          splatter(hvd, 'ichor');
        }
        markDown('HVT');
        if (hvd) burst(hvd.x, hvd.y, 'frag');
        return;
      }

      if (e.kind === 'hvtFlee') {
        moveTowardEscape('HVT', e.stage === 'last' ? 0.72 : 0.38);
        pulse('HVT', 'threat', 900);
        return;
      }

      if (e.kind === 'hvtEscaped') {
        escapeUnit('HVT');
        return;
      }

      if (e.kind === 'escapeBlocked') {
        var escEntry = mission.escape ? findEntry(mission.escape.entryId) : null;
        if (escEntry) {
          burst(escEntry.x, escEntry.y, 'blocked');
          shockRing({ x: escEntry.x, y: escEntry.y }, 'good');
        }
        var blockedId = units.HVT ? 'HVT' : (escapeCarrierId || 'HVT');
        pulse(blockedId, 'blocked', 1400);
        return;
      }

      if (e.kind === 'escapeFlee') {
        moveTowardEscape(e.carrierId, e.stage === 'last' ? 0.72 : 0.38);
        pulse(e.carrierId, 'threat', 900);
        return;
      }

      if (e.kind === 'escapeDone') {
        escapeUnit(e.carrierId);
        return;
      }

      if (e.kind === 'capture') {
        var hvtUnit = units.HVT;
        if (hvtUnit) {
          hvtUnit.g.classList.add('controlled');
          shockRing(hvtUnit, 'good');
          burst(hvtUnit.x, hvtUnit.y, 'good');
        }
        return;
      }

      if (e.kind === 'caseSecure') {
        var caseUnit = units.CASE;
        if (caseUnit) {
          caseUnit.g.classList.add('controlled');
          shockRing(caseUnit, 'good');
          burst(caseUnit.x, caseUnit.y, 'good');
        }
        return;
      }

      if (e.kind === 'clear') {
        var clearRoom = getRoom();
        var clearRing = { x: clearRoom.x + clearRoom.w / 2, y: clearRoom.y + clearRoom.h / 2 };
        shockRing(clearRing, 'good');
        var label = document.createElementNS(NS, 'text');
        label.setAttribute('class', 'tac-clear');
        label.setAttribute('x', clearRing.x);
        label.setAttribute('y', clearRing.y);
        label.setAttribute('text-anchor', 'middle');
        label.textContent = 'CLEAR';
        overlayLayer.appendChild(label);
        later(function () { removeNode(label); }, 2400);
        return;
      }
    }

    function finalize(stats) {
      /* 实时会话：终局状态以引擎 result 快照为准 */
      var finalState = (RT_SESSION && session.done && session.done())
        ? session.result().state
        : state;
      if (interpolatedRT) {
        syncRenderPoses(true);
        syncState(finalState);
      }
      if (!interpolatedRT) snapAll();
      hitStopUntil = 0;
      var success = stats && stats.success;
      container.classList.add('ended');
      container.classList.add(success ? 'success' : 'fail');

      (finalState.operators || []).forEach(function (op) {
        var u = units[op.id];
        if (!u) return;
        if (op.status === 'kia') u.g.classList.add('kia');
        else if (op.status === 'wia') u.g.classList.add('wia');
      });
      (finalState.enemies || []).forEach(function (en) {
        if (en.status === 'down') markDown(en.id);
        else if (en.status === 'escaped') {
          var u = units[en.id];
          if (u) escapeUnit(en.id);
        }
      });
      if (interpolatedRT) syncRenderVision(now(), true);
      if (finalState.hostage && finalState.hostage.status === 'dead') markDown('HOSTAGE');
      if (finalState.hvt) {
        if (finalState.hvt.status === 'captured') {
          var hu = units.HVT;
          if (hu) hu.g.classList.add('controlled');
        } else if (finalState.hvt.status === 'killed') {
          markDown('HVT');
        } else if (finalState.hvt.status === 'escaped') {
          escapeUnit('HVT');
        }
      }
    }

    function destroy() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      Object.keys(timers).forEach(function (k) { clearTimeout(timers[k]); });
      timers = {};
      if (floorRail && floorRail.parentNode) floorRail.parentNode.removeChild(floorRail);
      floorRail = null;
      floorBtns = [];
      if (sniperWrap && sniperWrap.parentNode) sniperWrap.parentNode.removeChild(sniperWrap);
      sniperWrap = null;
      sniperArcEl = null;
      container.classList.remove('ended', 'success', 'fail', 'with-floor-rail');
      container.innerHTML = '';
    }

    function getView() {
      return {
        cx: overview.x + overview.w / 2,
        cy: overview.y + overview.h / 2,
        w: overview.w,
        zoom: 1,
        floor: viewFloor
      };
    }

    if (RT_SESSION) {
      syncRenderPoses(true);
      syncState(state);
      if (interpolatedRT) syncRenderVision(now(), true);
      else updateFog(true);
    }

    return {
      handleEvent: handleEvent,
      syncState: syncState,
      syncRenderPoses: syncRenderPoses,
      syncRenderVision: syncRenderVision,
      setFrozen: setFrozen,
      setViewFloor: setViewFloor,
      finalize: finalize,
      freezeRemaining: freezeRemaining,
      destroy: destroy,
      getView: getView
    };
  }

  var api = { create: create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CQBTac = api;
})(typeof self !== 'undefined' ? self : this);
