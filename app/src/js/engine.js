/* 破门时刻 · 战术推演引擎
 * 确定性骨架 + 情报误差 + 小幅随机事件
 */
(function (root) {
  'use strict';

  var DATA = (typeof module === 'object' && module.exports)
    ? require('./missions.js')
    : root.CQB_DATA;
  var TAC = (typeof module === 'object' && module.exports)
    ? require('./tactics.js')
    : root.CQBTactics;
  /* v3.8.0：战术提示台词。纯内容层，引擎负责选人、冷却与延迟。 */
  var QUIPS = (typeof module === 'object' && module.exports)
    ? require('./quips.js')
    : root.CQBQuips;

  var SQUAD = DATA.SQUAD;
  var ARSENAL = DATA.ARSENAL;
  var FORMATIONS = DATA.FORMATIONS;

  /* ---------- 血量系统常量 ----------
     OP_HP：普通队员基准血量 100；入伤与治疗最终按受击者 hpScale 换算。
     BLEED_ROUNDS：倒地后无救援的存活回合数。
     REVIVE_HP：急救后回血量。给 3 点而非 1–2 点——只回 2 点的话，
     下一次命中就会再次倒地，救援等于白做。 */
  var OP_HP = DATA.OP_HP || 100;
  var WEAPON_DMG = DATA.WEAPON_DMG || {};
  var BLEED_ROUNDS = 4;
  var REVIVE_HP = 3;
  var MEDKIT_HEAL = 4;

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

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

  function shuffle(rng, arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function getFormation(id) {
    for (var i = 0; i < FORMATIONS.length; i++) {
      if (FORMATIONS[i].id === id) return FORMATIONS[i];
    }
    return FORMATIONS[0];
  }

  function getTool(id) {
    for (var i = 0; i < ARSENAL.breachTools.length; i++) {
      if (ARSENAL.breachTools[i].id === id) return ARSENAL.breachTools[i];
    }
    return ARSENAL.breachTools[0];
  }

  function getThrowable(id) {
    for (var i = 0; i < ARSENAL.throwables.length; i++) {
      if (ARSENAL.throwables[i].id === id) return ARSENAL.throwables[i];
    }
    return null;
  }

  /* 武器字段存在两套写法：人物数据用中文名，敌人池用英文 id。
     统一归一到同一类别，否则武器加成永远不会生效。 */
  function weaponKind(weapon) {
    if (weapon === 'rifle' || weapon === '步枪') return 'rifle';
    if (weapon === 'smg' || weapon === '冲锋枪') return 'smg';
    if (weapon === 'mg' || weapon === '机枪') return 'mg';
    if (weapon === 'pistol' || weapon === '手枪') return 'pistol';
    /* v3.8.2：shotgun 一直漏配。RTC.EN_CD / OP_CD 里都写了 shotgun 的节奏，
       但这里不认，生成器池里的「突进体」就落到默认步枪兜底：
       冷却取 || 3.2（设计是 4.8，射速快 50%），兵种判成步枪手站 12 距离。
       名字叫突进、行为是站桩对射，玩家看到的就是一个跑错位置的靶子。 */
    if (weapon === 'shotgun' || weapon === '霰弹枪') return 'shotgun';
    return 'rifle';
  }

  /* ---------- v3.7.0 兵种 ----------
     以前所有敌人都在 12 距离上站着对射，差别只有命中率，玩家看到的是
     四个一模一样的靶子。兵种从「武器 + 特性」推导，不改 missions 数据：
       冲锋 rusher(smg)      贴到 6 距离，近距更准，冷却更短
       步枪手 rifleman       守 12 距离，远距略准
       游击 skirmisher(pistol) 9 距离，忽近忽远
       压制手 suppressor(mg)  14 距离，远距准、射速慢、单发压人
       甲壳 bulwark(armor)   10 距离，硬吃伤害往前顶
       自爆 bomber(volatile)  3 距离，贴身才炸得响
       伏击 ambusher(lurker)  8 距离，先手
       突进 breacher(shotgun) 5 距离，霰弹近战
     偏好距离写进寻点打分，命中修正写进射击结算，节奏写进冷却。

     可用性（v3.8.2 核对）：现有任务池里 pistol 全挂在 volatile 上、且没有
     任何 mg / shotgun 敌人，所以实际出场的是 rusher / rifleman / bulwark /
     bomber / ambusher 五档，skirmisher 与 suppressor 目前取不到。
     这是数据覆盖面问题，不是代码问题——要激活需要往 missions.js 的
     mission.pool 里加对应武器且**不带上述特性**的敌人，并重跑平衡
     （实测加一个权重 0.5 的弱敌就会让标准档 +2pp、收容档 +3pp，
     因为它会稀释甲壳与冲锋的占比）。 */
  function enemyRole(en) {
    var t = (en && en.traits) || [];
    if (t.indexOf('volatile') >= 0) return 'bomber';
    if (t.indexOf('lurker') >= 0) return 'ambusher';
    if (t.indexOf('armor') >= 0) return 'bulwark';
    var k = weaponKind(en.weapon);
    if (k === 'shotgun') return 'breacher';
    if (k === 'smg') return 'rusher';
    if (k === 'mg') return 'suppressor';
    if (k === 'pistol') return 'skirmisher';
    return 'rifleman';
  }

  var ROLE_PROFILE = {
    rusher:     { pref: 6,  band: 4, near: 0.10, far: -0.09, cd: 0.84, label: '冲锋' },
    /* 霰弹枪：比冲锋兵更贴（5 距离），射速补回原口径。
       原先 weaponKind 不认 shotgun，突进体落到步枪兜底 = 3.2 秒一枪、
       站在 12 距离对着队员对射，名字和行为完全对不上。 */
    breacher:   { pref: 5,  band: 3, near: 0.13, far: -0.20, cd: 0.66, label: '突进' },
    rifleman:   { pref: 12, band: 6, near: 0.00, far: 0.05,  cd: 1.00, label: '步枪' },
    skirmisher: { pref: 9,  band: 5, near: 0.03, far: -0.02, cd: 0.94, label: '游击' },
    suppressor: { pref: 14, band: 7, near: -0.07, far: 0.05, cd: 1.14, label: '压制' },
    bulwark:    { pref: 10, band: 5, near: 0.03, far: 0.00,  cd: 1.02, label: '甲壳' },
    bomber:     { pref: 3,  band: 3, near: 0.12, far: -0.16, cd: 0.90, label: '自爆' },
    ambusher:   { pref: 8,  band: 6, near: 0.05, far: 0.00,  cd: 1.00, label: '伏击' }
  };

  function roleOf(en) {
    if (!en) return 'rifleman';
    if (!en._role) en._role = enemyRole(en);
    return en._role;
  }
  function roleProfile(en) {
    return ROLE_PROFILE[roleOf(en)] || ROLE_PROFILE.rifleman;
  }

  /* 狙击支援目标优先级（决策 #20）：看护 +2.0 / 机枪手 +1.5 / HVT +2.5，
     其余按威胁分（深度 + 警戒 + 残血收割）。导出供优先级单测。 */
  function sniperScoreOf(e, hvt) {
    if (!e) return -1e9;
    var s = 0;
    if (e.behavior === 'guard') s += 2.0;
    if (weaponKind(e.weapon) === 'mg') s += 1.5;
    if (hvt && e === hvt) s += 2.5;
    s += e.depth === 'far' ? 0.6 : (e.depth === 'mid' ? 0.4 : 0.2);
    s += (e.alert || 0) * 0.15;
    var hpMax = Math.max(1, e.hpMax || 6);
    s += Math.max(0, 1 - (e.hp || 0) / hpMax) * 0.8;
    return s;
  }

  function loadoutCost(loadout) {
    var total = getTool(loadout.breachTool).cost;
    for (var i = 0; i < ARSENAL.gear.length; i++) {
      var item = ARSENAL.gear[i];
      if (loadout.gear && loadout.gear[item.id]) total += item.cost;
    }
    for (var j = 0; j < ARSENAL.throwables.length; j++) {
      var t = ARSENAL.throwables[j];
      total += (loadout.throwables && loadout.throwables[t.id] ? loadout.throwables[t.id] : 0) * t.cost;
    }
    /* 标准战术配发的那 1 枚不计装备点（与 run.js costOf 同口径），
       否则自动配装会「超 1 点」导致强攻/救援方针无法出击 */
    if (loadout.bonusThrow && loadout.throwables && loadout.throwables[loadout.bonusThrow] > 0) {
      for (var k = 0; k < ARSENAL.throwables.length; k++) {
        if (ARSENAL.throwables[k].id === loadout.bonusThrow) { total -= ARSENAL.throwables[k].cost; break; }
      }
    }
    return Math.max(0, total);
  }

  function toolCompatibility(entry, toolId) {
    if (!entry) return { ok: false, reason: '未选择入口' };
    if (entry.type === 'window') {
      return { ok: true, note: '攀爬进入，无需破门工具' };
    }
    if (entry.type === 'wall' || entry.door === 'steel') {
      return toolId === 'explosive'
        ? { ok: true, note: '定向爆破有效' }
        : { ok: false, reason: (entry.type === 'wall' ? '薄墙只能定向爆破' : '钢制门无法用当前工具打开') };
    }
    return { ok: true, note: '木门，可正常破门' };
  }

  function findEntry(mission, id) {
    if (!id) return null;
    for (var i = 0; i < mission.entries.length; i++) {
      if (mission.entries[i].id === id) return mission.entries[i];
    }
    return null;
  }

  function findTiming(id) {
    for (var i = 0; i < DATA.TIMINGS.length; i++) {
      if (DATA.TIMINGS[i].id === id) return DATA.TIMINGS[i];
    }
    return DATA.TIMINGS[DATA.TIMINGS.length - 1];
  }

  /* 任务类型同时兼容 type 与 obj.kind，避免不同版本任务模板漏判 */
  function missionKind(mission) {
    if (!mission) return '';
    if (mission.type) return mission.type;
    return (mission.objective && mission.objective.kind) || '';
  }

  function rescueBriefingAreas(mission, plan) {
    if (missionKind(mission) !== 'rescue' || !mission.hostage ||
        !(mission.rescueObjective === true || plan.rescueObjective === true) ||
        !Array.isArray(mission.briefingAreas)) return [];
    var floorCount = mission.floors ? mission.floors.length : 1;
    return mission.briefingAreas.filter(function (area) {
      return area && typeof area.id === 'string' && area.id &&
        Number.isInteger(area.floor) && area.floor >= 0 && area.floor < floorCount &&
        Number.isFinite(area.x) && Number.isFinite(area.y) && area.w > 0 && area.h > 0 &&
        Number.isFinite(area.w) && Number.isFinite(area.h);
    });
  }

  function validatePlan(mission, plan, loadout, opts) {
    var errors = [];
    var warnings = [];
    var primary = findEntry(mission, plan.primaryEntry);
    var secondary = findEntry(mission, plan.secondaryEntry);

    if (!primary) errors.push('未选择主突入点。');
    if (loadoutCost(loadout) > mission.budget) {
      errors.push('装备点超出预算 ' + (loadoutCost(loadout) - mission.budget) + ' 点。');
    }
    if (primary) {
      var pc = toolCompatibility(primary, loadout.breachTool);
      if (!pc.ok) errors.push(primary.label + '：' + pc.reason);
    }
    if (secondary) {
      if (plan.primaryEntry === plan.secondaryEntry) {
        errors.push('主突入点与支援突入点不能相同。');
      }
      var sc = toolCompatibility(secondary, loadout.breachTool);
      if (!sc.ok) errors.push(secondary.label + '：' + sc.reason);
    }

    var timing = findTiming(plan.timing);
    if (timing.requiresSecondary && !secondary) {
      errors.push('「' + timing.name + '」需要选择支援突入点。');
    }

    if (plan.sniper && (!mission.overwatch || !mission.overwatch.available)) {
      errors.push('本行动没有可用的狙击掩护。');
    }

    if (plan.throwable && plan.throwable.type) {
      var owned = loadout.throwables && loadout.throwables[plan.throwable.type]
        ? loadout.throwables[plan.throwable.type] : 0;
      if (owned < (plan.throwable.count || 1)) {
        errors.push('所选投掷物数量不足。');
      }
      if (plan.throwable.type === 'frag') {
        var danger = null;
        if (opts && opts.realtime && rescueBriefingAreas(mission, plan).length) {
          warnings.push('人质具体位置未确认，破片手雷可能波及人质。');
        } else if (mission.hostage && mission.hostage.depth === plan.throwable.depth) {
          danger = '人质';
        }
        if (mission.hvt && mission.hvt.depth === plan.throwable.depth) {
          danger = '抓捕目标';
        }
        if (danger) {
          warnings.push('破片手雷将覆盖' + danger + '所在区域，致死风险极高。');
        }
      }
      if (plan.throwable.type === 'flash' && missionKind(mission) === 'capture' &&
          mission.hvt && plan.throwable.depth === 'far') {
        warnings.push('闪光弹不会伤害目标，但会让他短暂失能——这正是抓捕窗口。');
      }
    }

    if (loadout.breachTool === 'explosive' && (mission.hostage || mission.hvt)) {
      warnings.push('定向爆破的巨响会惊动全场，并可能波及人质/目标。');
    }
    if (mission.blastRisk && loadout.breachTool === 'explosive' &&
        (plan.primaryEntry === 'breach' || plan.secondaryEntry === 'breach')) {
      var blastVictimLabel = mission.hostage ? '人质' : '抓捕目标';
      warnings.push('在薄墙上使用定向爆破，冲击波可能直接杀死' + blastVictimLabel + '。');
    }
    if (mission.night && !(loadout.gear && (loadout.gear.nvg || loadout.gear.thermal))) {
      warnings.push('夜间行动未配备夜视仪：命中率与目标识别下降。');
      if (missionKind(mission) === 'capture' && plan.sniper) {
        var escapeName = '退路';
        if (mission.escape) {
          var escEntry = findEntry(mission, mission.escape.entryId);
          escapeName = escEntry ? escEntry.label : (mission.escape.label || '退路');
        }
        warnings.push('夜间无夜视，观察手无法可靠封锁' + escapeName + '。');
      }
    }
    if (plan.suppression && plan.timing === 'wait') {
      warnings.push('机枪压制会彻底放弃隐蔽，「等待时机」的隐蔽收益将被抵消。');
    }
    if (plan.suppression && plan.secondaryEntry) {
      warnings.push('机枪压制会延迟机枪手入室：支援入口在前两回合只剩一人。');
    }
    if (plan.throwable && plan.throwable.type === 'teargas' &&
        !(loadout.gear && loadout.gear.gasMask)) {
      warnings.push('催泪瓦斯会影响未配防毒面具的队员，降低我方命中。');
    }
    if (loadout.gear && loadout.gear.ladder) {
      var hasWindowEntry = (primary && primary.type === 'window') ||
        (secondary && secondary.type === 'window');
      if (!hasWindowEntry) {
        warnings.push('折叠梯仅在窗口入口生效，本方案没有窗口入口。');
      }
    }
    if (mission.intel.armedMax >= 5 && !plan.suppression &&
        !(plan.throwable && plan.throwable.type)) {
      warnings.push('面对 5 名以上武装人员，没有机枪压制或投掷物掩护，正面交火将非常吃力。');
    }
    if (loadout.breachTool === 'explosive' && !plan.suppression &&
        !(plan.throwable && plan.throwable.type) && mission.intel.armedMax >= 4) {
      warnings.push('爆破突入会惊动全场，但当前方案没有任何压制或投掷物掩护。');
    }
    var formation = getFormation(plan.formation);
    if (formation.id === 'wedge') {
      warnings.push('双人并进会在门口形成更大暴露面。');
    }

    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function simulate(mission, plan, loadout, seed, roster, opts) {
    var validation = validatePlan(mission, plan, loadout, opts);
    if (!validation.ok) {
      return {
        valid: false,
        errors: validation.errors,
        warnings: validation.warnings,
        events: [],
        stats: null
      };
    }

    opts = opts || {};

    /* ---------- v3.0 实时引擎参数（步骤 6 平衡校准的调节旋钮） ---------- */
    var RTC = {
      STEP: 0.02,             /* tick 固定步长（秒）50Hz：人物位移/转向采样密度对齐渲染帧率 */
      BEAT: 2,                /* 决策拍间隔（秒）：AI 决策/技能/充能以拍计 */
      TIME_LIMIT: 330,        /* 单场硬上限（秒），超时判负 */
      EQ_ROUND_SEC: 15,       /* 等效回合：每 15 秒推进一「回合」语义（敌 AI/揭示/增援条件沿用回合数值） */
      OP_CD: { rifle: 2.6, smg: 1.7, pistol: 2.2, mg: 5.0, shotgun: 2.8 },
      EN_CD: { rifle: 4.2, smg: 2.8, pistol: 3.6, mg: 8.0, shotgun: 4.8 },
      /* v3.13.0 交火节奏：把「长冷却 × 大伤害」拆成「短周期 × 单发」。
         旧口径一次步枪点射 = 3 点伤害 / 2.6 秒，屏幕上就是「哒哒 →
         站两三秒 → 哒哒」，观感接近回合制。现在一次判定只结算 1 点，
         冷却同比压到 1/3（2.6 → 0.87 秒），期望 DPS 不变，但枪口焰
         从每 2.6 秒一次变成每 0.87 秒一次；四名队员错峰后平均每
         0.2 秒就有一处在开火。伤害取整后比例不完全精确，用
         rtFireCd 的「伤害比例」反推冷却，保证每把枪的 DPS 守恒。 */
      FIRE: {
        DMG_DIV: 3,           /* 实时单发伤害 = 表值 / 3（最低 1） */
        DMG_FRAC: 1 / 3,      /* 贴脸/护甲这类 ±1 修正按此概率落地，保住原期望 */
        SUPP_SCALE: 0.34,     /* 压制值按开火次数摊薄，否则单发频次翻三倍会瞬间压满 */
        ARMOR_SCALE: 0.5,     /* 甲壳按单发口径重标，否则 6 点甲要挨 6 发才碎 */
        /* 敌人不拆单发：改为「伤害 3→2.34、间隔 3.5→1.9 秒」。
           试过拆成 1 点/1.17 秒——命中频率翻三倍会让「命中即压制」
           把队员压到抬不起头，平衡在两档难度间反复崩，收益不如风险。
           2.34 点保留「一枪掉一格多」的威胁感，间隔同时砍掉 46%。 */
        EN_SPLIT: false,
        EN_DMG_MULT: 0.78,    /* 敌人单发伤害倍率：3 × 0.78 ≈ 2.34，由随机取整落 2 或 3 */
        /* 分难度微调：单发口径把「敌伤方差」压平后，收容失效偏难 7pp。
           这里给高难档一个 0.88 的伤害补偿，把三档胜率拉回 v3.12.0 曲线。 */
        EN_TUNE: { standard: 1.0, high: 1.0, containment: 0.88 },
        EN_CD_EXTRA: 0.55,    /* 敌人冷却倍率：间隔从 3.5 秒压到 1.9 秒 */
        /* 敌人开火频率是旧版的 1.8 倍，每次命中给队员的压制必须同比摊薄——
           否则队员压制稳态翻倍，命中率被拖垮，裸装局胜率从 72% 掉到 36%。 */
        EN_SUPP_SCALE: 0.55
      },
      EN_HP_MULT: 6,          /* 冷却制下拉长战斗：敌血量/甲壳倍率 */
      EN_ACC_MULT: 0.41,      /* 敌命中率倍率 */
      OP_SPEED: 4.6,          /* 队员实时移速（单位/秒） */
      EN_SPEED: 4.2,
      /* v3.5.0 身体占据：以前敌我之间没有任何实体约束，两具身体会走同一坐标穿过去。
         现在 A* 把身体当障碍绕行，贴到 CONTACT_D 就停步互射。 */
      BODY_R: 1.15,           /* 身体半径（与墙体膨胀同口径，走廊宽度天然放得下） */
      CONTACT_D: 2.45,        /* 停步互射的距离：两具身体半径之和 + 0.15 余量 */
      BODY_AVOID: 0.95,       /* A* 绕行时在身体半径外再留的余量 */
      BODY_GIVEUP_SEC: 0.8,   /* 被身体挡住且看不见对方多久后放弃当前路径重算 */
      BODY_SIDE_SEC: 2.2,     /* 换个站位让路的触发时长 */
      DRAG_SPEED: 2.8,
      /* v3.7.0 敌方投掷物：压制手/自爆兵的中距手段。
         必须放在 RTC 里——realtime 分支在文件中部就 return 了，
         写在它后面的 var 赋值永远不会执行（第一版就踩了这个坑，
         结果 fuse 是 undefined，投掷物落地后永不引爆）。 */
      EN_THROW: { MAX: 2, FUSE: 1.7, R: 3.2, DMG: 2 },
      /* v3.8.3 交火节律：敌人不再站定连续对射，而是「缩头—探头」交替，
         只有探头那一段才扣扳机。参数来源：参考项目的实机调参笔记——
         缩头 0.30 秒会让画面变成抖动而不是闪身，所以定在 1.15 秒。
         假动作（FEINT）是探头前的一次虚晃：露头 0.34 秒又缩回去、不开枪。
         命中的修正项做在队员那一侧（HIT_UP / HIT_DOWN），因为判定发生在
         队员开火时，敌人自己无法决定"这一发算不算打中"。
         CD_MUL < 1：射速窗口只剩四成多，冷却相应压缩，净输出与旧版持平。 */
      PEEK: {
        ON: true,             /* 总开关：便于 A/B 与回归定位 */
        UP: 0.95, DOWN: 1.15, FEINT: 0.34, FEINT_P: 0.5,
        CD_MUL: 0.833, HIT_UP: 0.06, HIT_DOWN: -0.10,
        SUP_UP: 0.45,         /* 被压制时探头缩短的比例 */
        SUP_DOWN: 0.35        /* 被压制时缩头延长的比例 */
      },
      /* 换弹：以前打空瞬间补满，没有窗口可言。现在要 1.1 秒，
         这 1.1 秒里不能开枪——「趁对方换弹压上」才第一次成立。 */
      RELOAD_SEC: 1.1,
      RELOAD_AT: 0.35,        /* 弹匣低于这个比例就找机会补弹 */
      RELOAD_SAFE_D: 14,      /* 这个距离内、且敌人有视线指向你，才算「有人盯着」 */
      /* 起步/收步/拐角节奏（v3.1 演出）：只改速度曲线，不改路径与决策 */
      RAMP_SEC: 0.26,         /* 起步加到全速所需时间 */
      STOP_DIST: 1.5,         /* 终点前多少单位开始收步 */
      CORNER_DIST: 0.9,       /* 距拐点多近开始减速 */
      CORNER_FACTOR: 0.66,    /* 拐角速度系数 */
      TURN_OP: 12.0,          /* 队员转向角速度（弧度/秒） */
      TURN_EN: 8.5,
      TURN_HIT: 17.0,         /* 受击锁定期间的转向角速度：中弹立即回头 */
      AIM_TICK_SEC: 0.4,      /* 非移动单位的瞄准刷新间隔（不等决策拍） */
      FACE_LOCK_SEC: 1.6,     /* 受击后朝向来源的锁定时长 */
      BLEED_SEC: 90,          /* 倒地失血窗口（秒） */
      RESCUE_SEC: 6,          /* 包扎耗时（秒） */
      /* v3.10.0：4.5 → 3.4。全托管前收容是玩家手动点，一局最多一两次；
          AI 接管后实测 6.5 次/局，4.5 秒 × 6.5 ≈ 29 秒的火力空窗，
         而且收容期间目标被锁住不能打，等于双重扣输出。 */
      CONTAIN_SEC: 3.4,       /* 封存一具收容体的耗时（秒）；门牌收容物 −40% */
      STUN_MULT: 5,           /* stun 回合 → 秒 */
      SMOKE_MULT: 5,          /* 烟雾/闪光/瓦斯持续 回合 → 秒 */
      REVEAL_SEC: 8,          /* 潜伏型揭示时刻（秒，对应回合制第 3 回合） */
      GUARD_BASE: 40,         /* 人质看护动手倒计时 = 基础 + 每敌增量（随敌量缩放） */
      GUARD_PER_ENEMY: 25,
      GUARD_URGENT_SEC: 35,
      ESCAPE_BASE: 8,         /* 撤离计时 = 原回合数 × (基础 + 每敌增量) */
      ESCAPE_PER_ENEMY: 4,
      JOIN_SEC: 25,           /* 外置队员入室时刻（秒） */
      SUPPRESS_DECAY: 0.74,   /* 压制值每秒衰减（≈旧每回合 0.55） */
      CHARGE_GAIN: 0.4,       /* 技能充能速率（每拍，约 30 秒充满） */
      STAIR_SEC: 3,           /* 楼梯井穿越耗时（秒，决策 #7） */
      VISION: 22,             /* 标准视距（单位） */
      VISION_DARK: 12,        /* 暗区视距（决策：视野 22→12） */
      DARK_ACC: 0.15,         /* 暗区命中惩罚（决策：命中 −15%） */
      SNIPER_CHARGE: 34,      /* 狙击支援充能（秒/发，决策 #21；v3.0 步骤 6 由 20 调到 23） */
      SNIPER_MULTI_EXTRA: 8,  /* 多层追加充能：跨层需要重新寻找射界 */
      SNIPER_MAG: 2,          /* 单层局携带弹量（任务级弹药上限） */
      SNIPER_MAG_EXTRA: 1,    /* 多层每层追加弹量：每层一次架枪机会 */
      SNIPER_ARMOR_MULT: 0.5  /* 甲壳/精英/BOSS 吃狙击伤害减半（决策 #21） */
    };
    var RT_MODE = !!opts.realtime;
    var rescueAreas = RT_MODE ? rescueBriefingAreas(mission, plan) : [];
    var RESCUE_OBJECTIVE = rescueAreas.length > 0;
    var rescueDirection = rescueAreas.find(function (area) { return area.id === plan.rescueDirection; }) || rescueAreas[0];
    var objectiveArea = rescueDirection;
    var rescueSearchPoints;
    var hostageFound = false;
    var hostageEscortId = null;
    var hostageExit = null;
    var rtStart = 0, rtElapsed = 0, beatAcc = 0, rtBeat = 0;
    var rtGuardSec = null, rtEscapeSec = null;
    var rtWarnedG = false, rtWarnedE1 = false, rtWarnedE2 = false, rtEscapeWarnCarrier = false;

    /* 狙击支援（步骤 4）：狙击手是 4+1 槽位的场外单位，不进场、不受伤、无污染。
       在场即自动提供战斗内每 20 秒充能一发（突入前观察手狙击是旧战术选项，
       由 plan.sniper 单独控制，二者不叠加）。 */
    var sniperUnit = opts.sniper || null;
    var sniperSkillId = sniperUnit && sniperUnit.skill ? sniperUnit.skill.id : '';
    var rtSnT = 0, rtSniperShots = 0, rtSniperKills = 0, rtSniperPins = 0, rtSniperBossDown = false;
    /* v3.6.0 收容战果：活捉数与本局首次收容的种类（结算时换蓝图） */
    var containedCount = 0, containedSamples = 0, containedKinds = [];
    var phaseClampUsed = false;
    var rtSnMag = 0; /* 剩余弹量（rtPrepare 按层数初始化） */

    /* v3.7.0 敌方投掷物：以前敌人只有枪。压制手与自爆兵会在中距离甩一颗
       延时雷，落地有圈、约 1.7 秒后炸，逼你离开掩体或提前冲出去。
       记录在飞的那几颗，爆炸后从数组里摘掉。 */
    var enemyThrows = [];
    var enemyThrowSeq = 0;
    var enemyThrowTotal = 0;

    /* v3.8.0 战术提示气泡的队列与冷却。
       注意：这几个变量必须声明在 `if (opts.realtime) { return rtSession() }`
       之前——那一行提前 return，写在它后面的 var 赋值永远不会执行。
       （v3.7.0 的投掷常量就栽在这里，投掷物因此永不引爆。） */
    var quipQueue = [];
    var quipLastAt = -99;
    var quipLastBy = {};

    /* 宏观指令（步骤 5 · 决策 #6）：暂停时下达，恢复后原子生效。
       posture 影响推进激进程度；focusId 是集火目标；retreat 让全员脱离；
       gearQueue 是待执行的投掷道具指令（每决策拍执行 1 条）。
       简报的行动方针（stealth/assault/rescue）映射为交战姿态开局默认值。 */
    var POSTURE_ALIAS = { stealth: 'cautious', assault: 'assault', rescue: 'balanced' };
    var rtCmd = { posture: POSTURE_ALIAS[plan.posture] || 'balanced', focusId: null, retreat: false, containId: null, containLabel: '' };

    /* v3.10.0 战前计划：全托管后，玩家在开打前把话说完，战中零输入。
       这里逐字段兜底而不是直接读 plan.xxx——测试与探针大量传半截 plan，
       缺字段时若变成 undefined，比较运算会静默失效（v3.8.4 的 scaleGate 就是这么栽的）。
       优先级选项按实际敌人池设计：池里只有 smg/rifle/pistol/shotgun，没有机枪手。 */
    var PLAN = {
      priority: plan.priority || 'threat',
      sweep: plan.sweepOrder || 'none',
      retreatHp: typeof plan.retreatHp === 'number' ? plan.retreatHp : 0,
      retreatLoss: typeof plan.retreatLoss === 'number' ? plan.retreatLoss : 0,
      reloadAt: typeof plan.reloadAt === 'number' ? plan.reloadAt : RTC.RELOAD_AT,
      gearWhen: plan.gearWhen || 'auto'
    };
    /* 自主撤退只报一次，否则每拍都刷一条事件 */
    var autoRetreatDone = false;
    var autoRetreatOff = false;
    var RETREAT_EXIT_D = 3.2;
    var RESCUE_REACH = 2.4;
    /* 手动撤销收容后，自动收容不再插手：玩家说了不抓，AI 不该偷偷再指派。
       contain-test 会断言「撤销后 20 秒内没有收容事件」，自动收容若无视这个标记会直接把它推翻。 */
    var containAutoOff = false;
    var autoContainId = null;
    /* 已清空的楼层。必须在这里声明——rtPrepare 会在 rtSession 内部先跑一次 tick，
       那时函数体中段的赋值语句还没执行到，写在中段就是 undefined，
       if (clearedFloors[f]) 直接抛 "reading '0'"。（v3.8.4 的 scaleGate 同一类坑。） */
    var clearedFloors = {};
    var rtGearQueue = [];
    var rtGearLeft = {};
    /* v3.10.0 投掷时机。同样必须写在前面：planGearCheck 由 rtTick 调用，
       而 rtPrepare 会在本函数体内部先跑一次 tick。 */
    var gearPrevActive = 0;   /* 上一拍的活跃敌数，用于判「推进是否卡住」 */
    var gearStallAt = 0;      /* 最近一次敌人减少的时刻 */
    var gearNextAt = 0;       /* 下一颗允许出手的时刻（节流） */
    /* 同一拍内的占位预约：先选点的人占住掩体，后面的人换点，
       避免四个人围着一个箱子叠成一坨。每拍清零。 */
    var spotClaims = {};
    /* v3.2 集火对：每拍给「威胁最高且至少两人可打」的目标指派 2 名射手。
       手动焦点（rtCmd.focusId）优先级更高，存在时不自动分配。
       { enemyId, a: opId, b: opId } / null */
    var focusPair = null;

    var fx = opts.specials || {};
    var gear = loadout.gear || {};
    var opMoveSpeed = RTC.OP_SPEED * (gear.heavyArmor ? 0.94 : 1);
    var squadState = opts.squad || {};
    var diff = opts.difficulty || {};
    /* 单场行动的反噬也必须在交火前生效。战后账目仍由结算统一记录。 */
    var backlash = Object.keys(fx).reduce(function (sum, key) {
      var effect = fx[key];
      return sum + (effect && effect.opId ? (effect.backlash || 0) : 0);
    }, 0);
    var runAlert = (opts.alert || 0) + Math.round(backlash * (diff.backlash || 1));
    var specialCosts = { pollution: {}, injury: {}, backlash: 0 };
    var specialNotes = [];

    var rng = mulberry32(hashString(String(seed || (mission.id + '|' + Date.now() + '|' + Math.random()))));
    /* v3.8.0：台词用自己的随机源。台词是纯演出，不能占用战斗的随机序列——
       否则加一句台词就会推移之后所有判定，同一种子的胜负跟着变。 */
    var quipRng = mulberry32(hashString('quip|' + String(seed || mission.id)));
    /* 交火节律的相位与假动作掷骰走独立随机源：不能借主 rng()，
       否则每个敌人多掷一次骰，整条战斗序列整体推移，平衡读数就不可比了。 */
    var peekRng = mulberry32(hashString('peek|' + String(seed || mission.id)));
    /* v3.8.4：通报误差也走独立源，理由同上——每多掷一次骰，
       整条战斗序列就整体推移，A/B 对照就没法归因了。 */
    var repRng = mulberry32(hashString('report|' + String(seed || mission.id)));
    var events = [];
    var time = 0;
    var formation = getFormation(plan.formation);
    var tool = getTool(loadout.breachTool);
    var primary = findEntry(mission, plan.primaryEntry);
    var secondary = findEntry(mission, plan.secondaryEntry);
    var timing = findTiming(plan.timing);
    var flags = [];
    var skillFx = { teamAcc: 0, teamAccRounds: 0, enemyAcc: 0, enemyAccRounds: 0 };
    var skillSurprise = 0;
    var skillBreachQuiet = 0;
    var skillAlertReduce = 0;
    var skillCasts = [];

    /* 空间层：位置是结算的一等公民，没有 layout 的旧任务退化成整间开阔房 */
    var layout = mission.layout || {
      room: { x: 8, y: 8, w: 84, h: 46 },
      walls: [],
      covers: []
    };
    var space = TAC.createSpace(layout);

    /* ---------- v3.0 多层空间（步骤 2：generator.floors 驱动） ----------
       仅实时模式激活：每层独立 space，实体带 floor；
       跨层只经楼梯井（3 秒穿越），同层结算（视线/射击/掩体）不变。
       单层任务（floors 缺失或非实时）完全走旧路径，零行为差异。 */
    var MULTI = !!(RT_MODE && mission.floors && mission.floors.length > 1);
    var spaces;
    if (MULTI) {
      spaces = mission.floors.map(function (f) {
        var sp = TAC.createSpace(f.layout);
        sp.darkRects = f.darkZones || [];
        sp.stairs = f.stairs || [];
        sp.floorIndex = f.index;
        return sp;
      });
    } else {
      space.darkRects = [];
      space.stairs = [];
      spaces = [space];
    }

    function fIdxOf(ent) { return MULTI ? (ent.floor || 0) : 0; }
    function spOf(ent) { return spaces[fIdxOf(ent)] || spaces[0]; }
    function spAt(i) { return spaces[i] || spaces[0]; }

    function inDarkZone(sp, x, y) {
      var zones = sp.darkRects || [];
      for (var i = 0; i < zones.length; i++) {
        var r = zones[i];
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
      }
      return false;
    }

    /* 暗区视距：任一方在暗区 → 12，否则 22。
       仅多层任务启用视野语义；单层旧布局不引入，保证旧路径零行为差异。 */
    function visionBetween(sp, a, b, origin) {
      if (!MULTI) return 1e9;
      var spot = origin || a;
      /* 冷光片只帮队员：敌人进暗区照样变瞎，否则这件东西等于全图开灯 */
      if (inDarkZone(sp, spot.x, spot.y) || inDarkZone(sp, b.x, b.y)) {
        if ((gear.nvg || fx.darkSight) && operators.indexOf(a) >= 0) return RTC.VISION;
        return RTC.VISION_DARK;
      }
      return RTC.VISION;
    }

    function inStairCell(sp, ent, targetFloor) {
      var stairs = sp.stairs || [];
      /* 判定留出 1.6 的单位半径：单位站在楼梯边缘（坐标已被 nearestFree
         推到格子外侧）时旧判定为 false，同时又「已经在楼梯旁不用再走」，
         形成「不推进也不穿越」的死锁（实测残敌在楼上时整队卡 5 分钟）。 */
      var pad = 1.6;
      for (var i = 0; i < stairs.length; i++) {
        var s = stairs[i];
        if (targetFloor != null && s.toFloors.indexOf(targetFloor) < 0) continue;
        if (ent.x > s.x - pad && ent.x < s.x + s.w + pad &&
            ent.y > s.y - pad && ent.y < s.y + s.h + pad) return s;
      }
      return null;
    }

    function addFlag(text, tone) {
      if (flags.length < 7) flags.push({ text: text, tone: tone || 'info' });
    }

    function addPollution(opId, amount) {
      if (!opId || !amount) return;
      specialCosts.pollution[opId] = (specialCosts.pollution[opId] || 0) + amount;
    }

    function addInjury(opId, amount) {
      if (!opId || !amount) return;
      specialCosts.injury[opId] = (specialCosts.injury[opId] || 0) + amount;
    }

    function addBacklash(amount) {
      if (!amount) return;
      specialCosts.backlash += amount;
    }

    function specialUsed(key, itemName, text, tone) {
      if (!itemName) return;
      specialNotes.push(itemName + '：' + text);
      addFlag(itemName + ' 生效：' + text, tone || 'good');
      ev('special', { key: key, item: itemName, text: text });
    }

    function ev(kind, data) {
      /* 实时制的时间戳与顶部战斗时钟同口径（rtElapsed）；
         旧版用 time，含破门前的静默准备段，日志会比时钟快 7~28 秒。 */
      var e = { kind: kind, t: Math.round(RT_MODE ? rtElapsed : time) };
      if (typeof round === 'number' && round > 0) e.round = round;
      if (data) {
        for (var k in data) {
          if (Object.prototype.hasOwnProperty.call(data, k)) e[k] = data[k];
        }
      }
      events.push(e);
      filmNote(e);
      return e;
    }

    /* ---------- v3.9.0 作战回放：高光采集 ----------
       不重放物理（引擎确定性，重跑一遍代价太大），只存「那一刻的全员位置」。
       战报里逐条播放，每条 0.9 秒——像战术终端在复盘，而不是录像。
       采集点集中在这里：十个调用点各自埋一遍，迟早漏掉一个。 */
    var FILM_W = {
      downed: 9, kia: 10, teamDown: 12, engageDown: 8,
      sniper: 7, sniperShot: 6, contain: 8, hostageSafe: 7, hostageExtracted: 12,
      hvtDown: 6, breach: 5, escapeDone: 5, casualtyEvacuated: 11, casualtyLost: 10
    };
    var FILM_GAP = 3.0;    /* 同类事件最小间隔（秒），否则连杀会占满四条 */
    var film = [];
    var filmLast = {};

    function filmKey(e) {
      if (e.kind === 'engage' && e.result === 'down') return 'engageDown';
      return FILM_W[e.kind] ? e.kind : null;
    }

    function filmNote(e) {
      if (!RT_MODE || film.length >= 50) return;
      var key = filmKey(e);
      if (!key) return;
      var t = e.t || 0;
      if (filmLast[key] != null && t - filmLast[key] < FILM_GAP) return;
      filmLast[key] = t;
      var cast = [];
      for (var i = 0; i < operators.length && cast.length < 6; i++) {
        var o = operators[i];
        if (o.outside || !o.entered) continue;
        cast.push({
          s: 'op', x: Math.round(o.x * 10) / 10, y: Math.round(o.y * 10) / 10,
          f: Math.round((o.facing || 0) * 100) / 100, l: o.callsign, d: o.status !== 'ok' ? 1 : 0
        });
      }
      for (var j = 0; j < enemies.length && cast.length < 9; j++) {
        var en = enemies[j];
        if (en.status !== 'active' || en.hidden) continue;
        cast.push({
          s: 'en', x: Math.round(en.x * 10) / 10, y: Math.round(en.y * 10) / 10,
          f: Math.round((en.facing || 0) * 100) / 100, l: en.short || en.label, d: 0
        });
      }
      /* 破门那一刻全队都还在门外：上面两道过滤会把队员全排除，
         快照只剩敌人，回放卡就读不出「我方视角」。
         这不是理论问题——film-test 的断言会概率性撞上，取决于破门事件
         有没有挤进权重前四。缺队员时补两个进场前的坐标兜底。 */
      var hasOp = false;
      for (var hi = 0; hi < cast.length; hi++) if (cast[hi].s === 'op') { hasOp = true; break; }
      if (!hasOp) {
        var fb = [];
        for (var hk = 0; hk < operators.length && fb.length < 2; hk++) {
          var ho = operators[hk];
          fb.push({
            s: 'op', x: Math.round(ho.x * 10) / 10, y: Math.round(ho.y * 10) / 10,
            f: Math.round((ho.facing || 0) * 100) / 100, l: ho.callsign,
            d: ho.status !== 'ok' ? 1 : 0
          });
        }
        cast = fb.concat(cast).slice(0, 9);
      }
      /* 焦点：事件当事人。找不到就用小队质心——回放框要落在「事情发生的地方」，
         落在画面角落的框比没有框更糟。破门时人还在门外，只能靠入口坐标。 */
      var fx = null, fy = null;
      if (key === 'breach' && e.entryId) {
        var ents = (mission.floors && mission.floors[0] && mission.floors[0].entries) || mission.entries || [];
        for (var q = 0; q < ents.length; q++) {
          if (ents[q].id === e.entryId) { fx = ents[q].x; fy = ents[q].y; break; }
        }
      }
      var who = e.opId || e.targetId || (e.cover && e.cover[0]) || null;
      if (fx == null && who) {
        for (var a = 0; a < operators.length; a++) {
          if (operators[a].id === who) { fx = operators[a].x; fy = operators[a].y; break; }
        }
        if (fx == null) {
          for (var b2 = 0; b2 < enemies.length; b2++) {
            if (enemies[b2].id === who) { fx = enemies[b2].x; fy = enemies[b2].y; break; }
          }
        }
      }
      if (fx == null) {
        var sx = 0, sy = 0, n = 0;
        for (var c2 = 0; c2 < cast.length; c2++) {
          if (cast[c2].s !== 'op') continue;
          sx += cast[c2].x; sy += cast[c2].y; n++;
        }
        if (n) { fx = sx / n; fy = sy / n; }
      }
      film.push({
        t: t, k: key, w: FILM_W[key],
        f: (operators.length && operators[0].floor) || 0,
        fx: fx == null ? null : Math.round(fx * 10) / 10,
        fy: fy == null ? null : Math.round(fy * 10) / 10,
        cast: cast
      });
    }

    function end(success, reason, extra) {
      ev('end', { success: success, reason: reason });
      return extra || {};
    }

    /* ---------- 队伍状态 ---------- */
    var squadDefs = roster ? roster : SQUAD;
    var operators = squadDefs.map(function (o) {
      var st = squadState[o.id] || {};
      var pol = st.pollution || 0;
      var inj = st.injury || 0;
      var accPen = 0;
      if (pol >= 90) accPen += 0.09;
      else if (pol >= 60) accPen += 0.05;
      else if (pol >= 30) accPen += 0.02;
      accPen += inj * 0.02;
      /* injury 仍存 0–6 旧伤点：普通每点扣 10，精英每点扣 1。 */
      var hpScale = DATA.operatorHpScale(o);
      var hpMax = DATA.operatorMaxHp(o, inj);
      var skill = (o.skill && o.skill.name) ? o.skill : null;
      var cost = skill && skill.timing !== 'passive' ? Math.max(3, skill.cost || 6) : 0;
      return {
        id: o.id,
        callsign: o.callsign,
        name: o.name || '',
        role: o.role,
        cls: o.cls || '',
        weapon: o.weapon,
        careerEffects: o.careerEffects || {},
        skill: skill,
        charge: cost ? (skill.timing === 'breach' ? cost : 2) : 0,
        chargeMax: cost,
        skillCasts: 0,
        accBuff: 0,
        accBuffRounds: 0,
        exposureBuff: 0,
        exposureBuffRounds: 0,
        extraBurst: 0,
        extraBurstRounds: 0,
        followUp: 0,
        followUpRounds: 0,
        woundSave: false,
        woundSaveUsed: false,
        hitThisRound: false,
        acc: Math.max(0.28, o.acc - accPen),
        exposure: o.exposure + (pol >= 60 ? 0.05 : 0) +
          (!RT_MODE && gear.heavyArmor ? 0.05 : 0),
        pollution: pol,
        injury: inj,
        /* 血量：归零转 downed，三个回合内没人救就是 kia */
        elite: !!o.elite || !!o.eliteId,
        eliteId: o.eliteId || null,
        hpScale: hpScale,
        hpMax: hpMax,
        hp: hpMax,
        hpLost: 0,
        damageScoreAdjustment: 0,
        sacrificeEvents: 0,
        sacrificeDamage: 0,
        bleedOut: 0,
        treated: false,
        status: 'ok',
        entryId: primary ? primary.id : null,
        advanced: false,
        magSize: 30,
        roundsInMag: 30,
        spareMags: 1 + (loadout.gear && loadout.gear.extraMags ? 1 : 0),
        initialRounds: 30 * (2 + (loadout.gear && loadout.gear.extraMags ? 1 : 0)),
        reloadT: 0,
        shots: 0,
        hits: 0,
        jammed: false,
        outside: false,
        entered: false,
        /* 空间状态：由 resetPositions 在破门前/突入后分别写入 */
        floor: 0,
        x: 0, y: 0, facing: 0,
        moved: false,
        suppressed: 0,
        inCover: 0,
        dragging: null,
        draggedBy: null
      };
    });

    function inCombat(op) {
      return op.status === 'ok' && op.hp > 0 && op.entered && !op.outside;
    }

    function whiteKnightInCombat() {
      for (var i = 0; i < operators.length; i++) {
        var op = operators[i];
        if (op.eliteId === 'whiteKnight' && inCombat(op)) return op;
      }
      return null;
    }

    function sacrificeRecipient(target) {
      if (!inCombat(target) || target.eliteId === 'whiteKnight') return null;
      return whiteKnightInCombat();
    }

    function logSacrifice(knight, targets, damage) {
      knight.sacrificeEvents += 1;
      ev('skillProc', {
        opId: knight.id,
        callsign: knight.callsign,
        name: '舍己',
        targetIds: targets.map(function (op) { return op.id; }),
        dmg: damage,
        text: '白骑士替 ' + targets.map(function (op) { return op.callsign; }).join('、') +
          ' 接下了 ' + damage + ' 点伤害。'
      });
    }

    // Keep the existing score units of the attack, even when HP moves between different scales.
    function transferredDamageScore(knight, original, damage) {
      knight.damageScoreAdjustment += damage / original.hpScale - damage / knight.hpScale;
      knight.sacrificeDamage += damage;
    }

    function opById(id) {
      for (var i = 0; i < operators.length; i++) if (operators[i].id === id) return operators[i];
      return null;
    }

    function totalRounds(o) {
      return o.roundsInMag + o.spareMags * o.magSize;
    }

    var suppressionOp = null;
    if (plan.suppression) {
      for (var si = 0; si < operators.length; si++) {
        if (operators[si].cls === 'gunner' || operators[si].role === '机枪手') {
          suppressionOp = operators[si];
          break;
        }
      }
      suppressionOp = suppressionOp || operators[0] || null;
    }

    /* ---------- 敌情：在情报区间内生成实际人数 ---------- */
        /* 血量模式下敌人必须多给一个：单次命中不再等于减员，
       靠人头把「越打越紧」的压迫感补回来 */
    var armedCount;
    if (MULTI) {
      /* 多层：生成器已按层配平（每层 2~5 + 深层加成），全量启用，不再截断/加成 */
      armedCount = mission.enemies.length;
    } else {
      armedCount = randInt(rng, mission.intel.armedMin, mission.intel.armedMax) + 1;
      /* 实时制战斗时长 5~8 倍于回合制，敌量同步加深（多层改由生成器按层配平） */
      if (RT_MODE) armedCount += 3;
    }
    var templates = mission.enemies.slice();
    var essential = templates.filter(function (e) {
      return e.behavior === 'guard' || e.behavior === 'escape' || e.pinned;
    });
    var optional = shuffle(rng, templates.filter(function (e) {
      return e.behavior !== 'guard' && e.behavior !== 'escape' && !e.pinned;
    }));
    var chosen = essential.concat(optional.slice(0, Math.max(0, armedCount - essential.length)));
    var enemies = chosen.map(function (e) {
      var traits = Array.isArray(e.traits) ? e.traits.slice() : [];
      return {
        id: e.id,
        label: e.label,
        short: e.short,
        depth: e.depth,
        floor: MULTI ? (e.floor || 0) : 0,
        x: e.x,
        y: e.y,
        cover: e.cover,
        weapon: e.weapon,
        alert: clamp((e.alert || 1) + runAlert, 1, 6),
        behavior: e.behavior,
        patrol: e.patrol || null,
        patrolIdx: 0,
        ambush: !!e.ambush,
        exposed: e.exposed,
        status: 'active',
        /* 敌人继续使用原有刻度，不随普通队员的百点生命放大。
           旧数据里的 1/2/3 是「几枪倒」，乘 4.5 换成点数。
           v3.8.2 修复：hp 曾是 ×4.5、hpMax 是 ×4，敌人一出生就是 9/8——
           血条长期溢出、所有 hp/hpMax 比例恒 >1。两处必须同系数。
           这里让上限追上实际值（而不是把 hp 压到 8）：击杀所需伤害不变，
           不牵动任何既有平衡读数。 */
        hp: Math.round((e.hp || 2) * 4.5),
        hpMax: Math.round((e.hp || 2) * 4.5),
        stun: 0,
        hesitated: false,
        traits: traits,
        armorHp: traits.indexOf('armor') >= 0 ? 3 : 0,
        hidden: traits.indexOf('lurker') >= 0,
        revealRound: 3,
        volatileDone: false,
        anomalyId: e.anomalyId || null,
        isBoss: !!e.isBoss,
        /* 空间状态 */
        facing: 0,
        homeX: e.x, homeY: e.y, homeFloor: MULTI ? (e.floor || 0) : 0,
        moved: false,
        suppressed: 0,
        patrolT: 0,
        reinforced: 0,
        routed: false,
        /* v3.8.3 交火节律：初始相位随机错开，否则同时破门的敌人会一起
           缩头、一起探头，画面变成整队齐射的脉冲（参考项目踩过这个坑）。 */
        peek: 'down',
        peekOn: false,
        peekT: peekRng() * (RTC.PEEK.UP + RTC.PEEK.DOWN),
        feint: false
      };
    });

    function activeEnemies() {
      return enemies.filter(function (e) { return e.status === 'active' && e.hp > 0; });
    }

    function targetableEnemies() {
      return activeEnemies().filter(function (e) { return !e.hidden; });
    }

    function downEnemy(target, opts2) {
      if (!target || target.status !== 'active') return;
      target.hp = 0;
      target.status = 'down';
      /* 无名之口：吃掉的东西不会死，只会忘记自己是谁——留一具还能封存的壳 */
      if (fx.breachBait && rng() < 0.3) {
        target.recoverable = true;
        addFlag((target.short || target.label) + ' 倒下了，但还有封存价值', 'info');
      }
      if (target.traits && target.traits.indexOf('volatile') >= 0 && !target.volatileDone) {
        target.volatileDone = true;
        /* 狙击远距引爆（silent）：自爆发生在楼外射界里，不波及队员 */
        if (opts2 && opts2.silent) {
          ev('volatile', {
            enemyId: target.id,
            label: target.label,
            short: target.short,
            opId: null,
            callsign: null,
            distant: true
          });
          addFlag(target.short + ' 在远处被引爆，冲击波未波及小队', 'info');
          return;
        }
        var candidates = operators.filter(function (o) {
          return o.status === 'ok' && o.entered && !o.outside;
        });
        var victim = candidates.length ? candidates[Math.floor(rng() * candidates.length)] : null;
        ev('volatile', {
          enemyId: target.id,
          label: target.label,
          short: target.short,
          opId: victim ? victim.id : null,
          callsign: victim ? victim.callsign : null
        });
        if (victim && rng() < 0.55) {
          var blastDmg = 6 * victim.hpScale;
          var guardian = sacrificeRecipient(victim);
          if (guardian) {
            logSacrifice(guardian, [victim], blastDmg);
            transferredDamageScore(guardian, victim, blastDmg);
            victim = guardian;
          }
          victim.hp -= blastDmg;
          victim.hpLost += blastDmg;
          victim.suppressed = Math.min(1, (victim.suppressed || 0) + 0.6);
          if (!guardian) faceTowardSource(victim, target.x, target.y); /* 自爆冲击的来向 */
          if (victim.hp <= 0) {
            victim.hp = 0;
            victim.status = 'downed';
            if (RT_MODE) rtCasualtyChanged = true;
            victim.bleedOut = bleedBudget();
            victim.reviving = false;
            victim.dragDone = false;
            /* v3.5.2 荣誉榜：倒地时记下来源。真正的死因只有「失血」一条链路，
               所以区分死因靠的是「怎么倒下的」——交火、自爆冲击，还是没救回来。 */
            victim.downBy = target.label || target.short || target.name || null;
            victim.downCause = 'blast';
            victim.downFloor = typeof victim.floor === 'number' ? victim.floor : 0;
            ev('downed', {
              opId: victim.id, callsign: victim.callsign, role: victim.role,
              source: target.label, sourceId: null, blast: true, bleedOut: bleedBudget()
            });
            addFlag(target.short + ' 自爆，' + victim.callsign + ' 被冲击波掀翻', 'bad');
          } else {
            ev('wound', {
              opId: victim.id, callsign: victim.callsign,
              dmg: blastDmg, hp: victim.hp, hpMax: victim.hpMax,
              source: target.label, sourceId: null, blast: true
            });
            addFlag(target.short + ' 自爆，' + victim.callsign + ' 被冲击波扫中', 'bad');
          }
        } else if (candidates.length) {
          addFlag(target.short + ' 自爆，冲击波扫过小队', 'warn');
        } else {
          addFlag(target.short + ' 在空房间内自爆', 'info');
        }
      }
    }

    function depthMatch(enemyDepth, targetDepth) {
      if (targetDepth === 'far') return enemyDepth === 'far';
      return enemyDepth === 'near' || enemyDepth === 'mid';
    }

    var hvt = mission.hvt ? {
      label: mission.hvt.label,
      name: mission.hvt.name,
      depth: mission.hvt.depth,
      floor: MULTI ? (mission.hvt.floor || 0) : 0,
      x: mission.hvt.x,
      y: mission.hvt.y,
      status: 'active',
      stun: 0,
      escaped: false,
      captured: false
    } : null;

    var hostage = mission.hostage ? {
      label: mission.hostage.label,
      name: mission.hostage.name,
      depth: mission.hostage.depth,
      floor: MULTI ? (mission.hostage.floor || 0) : 0,
      x: mission.hostage.x,
      y: mission.hostage.y,
      status: 'safe'
    } : null;

    var guard = null;
    for (var gi = 0; gi < enemies.length; gi++) {
      if (enemies[gi].behavior === 'guard') guard = enemies[gi];
    }
    var escapeCarrier = null;
    for (var ei = 0; ei < enemies.length; ei++) {
      if (enemies[ei].behavior === 'escape') escapeCarrier = enemies[ei];
    }

    /* ---------- 空间：位置、视线、战术移动 ---------- */
    var coverSpotCache = null;
    function coverSpots(ent) {
      var fi = MULTI ? (ent.floor || 0) : 0;
      if (!coverSpotCache) coverSpotCache = {};
      if (!coverSpotCache[fi]) coverSpotCache[fi] = spAt(fi).coverSpots();
      return coverSpotCache[fi];
    }

    function pathLength(from, path) {
      var len = 0, px = from.x, py = from.y;
      for (var i = 0; i < path.length; i++) {
        len += TAC.dist(px, py, path[i].x, path[i].y);
        px = path[i].x; py = path[i].y;
      }
      return len;
    }

    /* 所有位移都从这里出去，演出层只认 move/drag 两种事件 */
    /* 移动意图：演出层直接用这几个字标在单位头顶，玩家不必猜敌人在干什么 */
    var MOVE_INTENT = {
      advance: '推进', los: '找射界', contactLane: '找射界', rescue: '救援', join: '入室',
      charge: '压上', rout: '溃退', reinforce: '增援', reposition: '转移', pincer: '夹击',
      seek: '找射界', alert: '应敌', break: '脱离', drag: '拖救',
      stair: '换层', patrol: '巡逻', push: '突入', returnPost: '返回布防点',
      objectiveSearch: '搜索人质', objectiveEscort: '护送人质',
      takeCover: '暂避火力', safeRoute: '迂回推进', regroup: '回到安全位置',
      /* v3.5.3：撤退路线原先不在表里，头顶会退化成兜底的「移动」 */
      retreat: '撤离',
      /* v3.6.0：走向收容目标的路线 */
      contain: '收容',
      /* v3.7.0：正面已经有人顶住时从侧面绕 */
      flank: '包抄',
      /* v3.7.0：躲敌方投掷物 */
      dodge: '闪避'
    };

    function emitMove(entity, side, path, reason, speed, coverMove, acceptEnd) {
      if (!path || !path.length) return false;
      /* v3.5.0：这条线要擦过敌对单位时，带身体重算一次，改走绕行路线 */
      if (RT_MODE && reason !== 'objectiveSearch' && reason !== 'objectiveEscort' && reason !== 'contactLane') {
        path = rtAvoidBodies(entity, path);
        if (!path || !path.length) return false;
      }
      var len = pathLength(entity, path);
      if (len < 0.6) return false;
      var last = path[path.length - 1];
      if (RT_MODE) {
        /* 寻路吸附或绕开身体后，按实际落点复核移动收益。 */
        if (acceptEnd && !acceptEnd(last, path)) return false;
        if (coverMove && holdInsteadOfReturn(entity, coverMove.foe, last, len, spOf(entity))) {
          coverMove.held = true;
          return false;
        }
        if (side === 'op') {
          var emergency = reason === 'dodge' || reason === 'takeCover' || (reason === 'retreat' && rtCmd.retreat);
          if (!rtCoverCanLeave(entity, true) && !emergency) return false;
        }
        /* 实时制：位置是连续状态。决策拍只下发路径，tick 逐帧推进；
           dur 按实时速度换算，演出层直接可消费 */
        var rtSpd = rtSpeedOf(speed, side);
        var rtDur = Math.round(len / rtSpd * 1000);
        ev('move', {
          id: entity.id, side: side, path: path, dur: rtDur, reason: reason,
          intent: MOVE_INTENT[reason] || null,
          label: side === 'op' ? (entity.callsign || entity.id) : (entity.short || entity.label || entity.id),
          fromX: Math.round(entity.x * 10) / 10, fromY: Math.round(entity.y * 10) / 10,
          toX: Math.round(last.x * 10) / 10, toY: Math.round(last.y * 10) / 10
        });
        entity.route = path.slice();
        entity.routeIdx = 0;
        entity.routeSpeed = rtSpd;
        entity.moveT = 0;
        entity.moved = true;
        entity.routeReason = reason;  /* 撤离逻辑要区分「这条是不是撤退路线」 */
        if (side === 'op') entity.coverAdvance = coverMove ? {
          floor: entity.floor, foe: coverMove.foe.id,
          from: { x: entity.x, y: entity.y }, to: last, route: entity.route
        } : null;
        return true;
      }
      var dur = Math.max(220, Math.min(560, Math.round(len / (speed || 24) * 1000)));
      ev('move', {
        id: entity.id, side: side, path: path, dur: dur, reason: reason,
        intent: MOVE_INTENT[reason] || null,
        label: side === 'op' ? (entity.callsign || entity.id) : (entity.short || entity.label || entity.id),
        fromX: Math.round(entity.x * 10) / 10, fromY: Math.round(entity.y * 10) / 10,
        toX: Math.round(last.x * 10) / 10, toY: Math.round(last.y * 10) / 10
      });
      entity.x = last.x;
      entity.y = last.y;
      entity.moved = true;
      return true;
    }

    /* 实时移动速度（单位/秒）：旧 speed 参数（13~17，回合演出用）映射到真实秒速 */
    function rtSpeedOf(speed, side) {
      if (side === 'op') return opMoveSpeed;
      if (speed && speed >= 16) return RTC.EN_SPEED + 0.8;
      return RTC.EN_SPEED;
    }

    function resetPositions(inside) {
      var groups = {};
      operators.forEach(function (op) {
        if (op.status !== 'ok') return;
        var eid = op.entryId || (primary ? primary.id : null);
        if (!eid) return;
        op.floor = 0; /* 突入点全在首层 */
        if (!groups[eid]) groups[eid] = [];
        groups[eid].push(op);
      });
      Object.keys(groups).forEach(function (eid) {
        var entry = findEntry(mission, eid);
        if (!entry) return;
        var list = groups[eid];
        var v = TAC.inwardOf(entry);
        var ground = spAt(0);
        list.forEach(function (op, i) {
          var pos;
          if (inside && !op.outside) pos = TAC.placeInside(ground, entry, i, list.length);
          else pos = TAC.placeOutside(layout, entry, i, list.length);
          op.x = pos.x;
          op.y = pos.y;
          op.facing = Math.atan2(v.y, v.x);
        });
      });
    }

    /* 敌人开局朝最近的入口——他们知道有人会来。
       多层布局里非首层敌人朝本层楼梯井：跨层动静的方向感。 */
    enemies.forEach(function (en) {
      var best = null, bd = 1e9;
      if (MULTI && en.floor > 0) {
        spOf(en).stairs.forEach(function (s) {
          var d = TAC.dist(en.x, en.y, s.x + s.w / 2, s.y + s.h / 2);
          if (d < bd) { bd = d; best = { x: s.x + s.w / 2, y: s.y + s.h / 2 }; }
        });
      } else {
        [primary, secondary].forEach(function (e) {
          if (!e) return;
          var d = TAC.dist(en.x, en.y, e.x, e.y);
          if (d < bd) { bd = d; best = e; }
        });
      }
      if (best) en.facing = Math.atan2(best.y - en.y, best.x - en.x);
    });

    function nearestFoeOf(en) {
      var best = null, bd = 1e9;
      operators.forEach(function (o) {
        if (o.status !== 'ok' || !o.entered || o.outside) return;
        if (MULTI && o.floor !== en.floor) return; /* 跨层不可索敌 */
        var d = TAC.dist(en.x, en.y, o.x, o.y);
        if (d < bd) { bd = d; best = o; }
      });
      return best;
    }

    function nearestEnemyOf(op) {
      var best = null, bd = 1e9;
      targetableEnemies().forEach(function (e) {
        if (MULTI && e.floor !== op.floor) return;
        var d = TAC.dist(op.x, op.y, e.x, e.y);
        if (d < bd) { bd = d; best = e; }
      });
      return best;
    }

    /* ---------- 敌人感知（v3.1）----------
       旧口径「同层最近即索敌」等于全知：队员隔着两道墙，敌人也会直接
       朝他的精确位置包抄，破门前毫无隐蔽价值。
       近身 360° / 远处视锥 + 视线。各人只搜索自己看到或听到的点；
       同伴示警只能提高警觉。目击楼梯穿越才能沿这部楼梯追到下一层。 */
    var SENSE = {
      NEAR: 5.5,          /* 近身感知半径（不看朝向） */
      CONE: 1.34,         /* 视锥半角（≈77°） */
      ALERT_MUL: 1.5,     /* 警觉时的视锥放宽倍数（≈115°），不取消视锥 */
      LOSE_SEC: 14,       /* 最后已知位置的保鲜期（秒） */
      HEAR_R: 40,         /* 枪声传播半径（同层）：室内枪响半层都听得见 */
      SHOUT_R: 12,        /* 同伴示警半径 */
      REACT_MIN: 0.34,    /* 首次接敌的反应延迟（秒） */
      REACT_MAX: 0.72,
      STAIR_TTL: 12,
      SCAN_SEC: 2.2
    };

    /* 枪声提供有误差的短期位置。同伴示警经过延迟，只提高警觉。 */
    var REPORT = {
      DELAY: 0.55,        /* 看见 → 同伴收到的平均延迟 */
      DELAY_VAR: 0.20,    /* 延迟抖动上界 */
      ERR: 2.2,           /* 枪声的定位误差（世界单位） */
      NOISE: 0.12,        /* 枪声传播延迟 */
      NOISE_ERR: 3.4,     /* 只听到声音时的定位误差 */
      TTL: 6.0            /* 听觉坐标的有效时限 */
    };
    var reportQ = [];   /* 待投递的通报：{ en, at, x, y, err, exact } */

    /* v3.8.4 行为分档：难度表里的 ai 字段决定「这批守军是什么样」。
       没有 ai 字段时（旧调用、手写 diff 的测试）退回这里的中性值，
       这样任何不传难度的路径都还能跑，不会因为少一个字段变成全 0。 */
    var AI_DEF = { reactionMul: 1, report: 1.0, feintP: 0.50, flankGate: 0.55, alertMul: 1.50, peekDown: 1.0, pincer: false };
    var aiCfg = AI_DEF;
    /* 排查用的计数器：真机上不显示，探针读快照就能看出
       「配对逻辑有没有被调用」「调用了几次才成一次」。 */
    var aiDbg = { pairAim: 0, pairHit: 0, flankTry: 0, flankSend: 0, noFront: 0, frontFar: 0, noFree: 0, offSpot: 0, dEnBad: 0, noSight: 0, noPath: 0, prioHit: 0 };
    var rtEnemyTotal = 0;

    function buildAiCfg(d) {
      var a = (d && d.ai) || {};
      var id = d && d.id;
      return {
        reactionMul: id === 'containment' ? 0.62 : (id === 'high' ? 0.78 : (MULTI && id === 'standard' ? 1.65 : 1)),
        report: a.report == null ? AI_DEF.report : a.report,
        feintP: a.feintP == null ? AI_DEF.feintP : a.feintP,
        flankGate: a.flankGate == null ? AI_DEF.flankGate : a.flankGate,
        alertMul: a.alertMul == null ? AI_DEF.alertMul : a.alertMul,
        peekDown: a.peekDown == null ? AI_DEF.peekDown : a.peekDown,
        pincer: !!a.pincer
      };
    }

    /* 正在执行包抄的敌人不接收新情报。
       参考项目里这条叫「不打断执行者」：一句话就能把绕到一半的人拽回去，
       那包抄永远走不完。 */
    function isFlanking(en) {
      return !!en.route && en.routeReason === 'flank';
    }

    function senseInit(en) {
      if (!en.sense) en.sense = { known: null, at: -99, suspect: 0, seenId: null, react: 0 };
      return en.sense;
    }

    function knownContact(s, en) {
      if (!s.known || (s.known.floor != null && s.known.floor !== fIdxOf(en))) return null;
      return rtElapsed - s.at <= (s.fromReport ? REPORT.TTL : SENSE.LOSE_SEC) ? s.known : null;
    }

    /* 敌人此刻能否「知道」这名队员的存在 */
    function canSense(en, op) {
      if (!op || op.status !== 'ok' || !op.entered || op.outside) return false;
      /* 空腔：开局三秒内敌方对所有队员「让位」，看不见也锁不上 */
      if (fx.voidPocket && RT_MODE && rtElapsed < 3) return false;
      if (MULTI && (op.floor || 0) !== (en.floor || 0)) return false;
      var sp = spOf(en);
      var d = TAC.dist(en.x, en.y, op.x, op.y);
      if (d > visionBetween(sp, en, op)) return false;
      if (!sp.sight(en.x, en.y, op.x, op.y)) return false;
      if (d <= SENSE.NEAR) return true;
      var s = senseInit(en);
      /* v3.8.4：警觉 ≠ 360° 全知。旧口径只要被喊醒一次，之后背对着你、
         隔着半个房间也能锁定——「敌人像全知」八成来自这一行，而不是通报。
         现在警觉只是把视锥放宽（77°→115°），人还是得转过来才看得见。 */
      /* 人少的时候必须盯得更紧：三个守军没有轮换的余地，视锥再窄就形同虚设。
         这条同时守住小局平衡——感知削弱之后 belfry 这类 3 敌局的无狙击胜率
         从 59% 涨到 63%，带狙击的一路顶到 93%（超出「非无脑必胜」的 92% 线）。 */
      var alertMulNow = (RT_MODE && enemies.length <= 3 ? 1.5 : aiCfg.alertMul);
      var cone = s.suspect > 0 ? SENSE.CONE * alertMulNow : SENSE.CONE;
      var ang = Math.atan2(op.y - en.y, op.x - en.x);
      return Math.abs(TAC.normAngle(ang - (en.faceShow == null ? (en.facing || 0) : en.faceShow))) <= cone;
    }

    /* 枪声/爆炸：同层半径内的敌人「稍后」获得一个粗略坐标。
       v3.8.4：旧版当帧写入精确点，等于全队共享雷达。现在走通报队列，
       而且只听到声音的定位误差比亲眼看见大得多。 */
    function hearNoise(x, y, floor, radius, exact) {
      enemies.forEach(function (en) {
        if (en.status !== 'active' || en.hp <= 0 || en.hidden) return;
        if (MULTI && (en.floor || 0) !== (floor || 0)) return;
        if (TAC.dist(en.x, en.y, x, y) > radius) return;
        if (isFlanking(en)) return;
        reportQ.push({
          en: en, at: rtElapsed + REPORT.NOISE, observedAt: rtElapsed,
          floor: floor || 0, x: x, y: y, err: exact ? REPORT.ERR : REPORT.NOISE_ERR,
          exact: !!exact
        });
      });
    }

    /* 每拍结算一次感知：返回当前真正看得见的目标，并维护警觉/示警 */
    function senseBeat(en) {
      var s = senseInit(en);
      var seen = null, sd = 1e9;
      operators.forEach(function (op) {
        if (!canSense(en, op)) return;
        var d = TAC.dist(en.x, en.y, op.x, op.y);
        if (d < sd) { sd = d; seen = op; }
      });
      if (seen) {
        recordEnemySight(en, seen);
        return seen;
      }
      s.suspect = Math.max(0, s.suspect - RTC.BEAT);
      if (s.known && !knownContact(s, en)) s.known = null;
      s.seenId = null;
      return null;
    }

    function recordEnemySight(en, seen) {
      var s = senseInit(en);
      var fresh = s.seenId !== seen.id || rtElapsed - s.at > 4;
      s.known = { x: seen.x, y: seen.y, floor: fIdxOf(en) };
      s.at = rtElapsed;
      s.fromReport = false;
      s.suspect = 10;
      s.seenId = seen.id;
      s.stair = null;
      en.searchUntil = 0;
      en.returnToPost = true;
      if (!fresh) return;
      var reaction = (SENSE.REACT_MIN + rng() * (SENSE.REACT_MAX - SENSE.REACT_MIN)) * aiCfg.reactionMul;
      if (fx.slowClock && !s.reactedBefore) reaction += 1.2;
      s.reactedBefore = true;
      s.react = Math.max(s.react, reaction);
      enemies.forEach(function (mate) {
        if (mate === en || mate.status !== 'active' || mate.hp <= 0 || mate.hidden) return;
        if (MULTI && fIdxOf(mate) !== fIdxOf(en)) return;
        if (TAC.dist(en.x, en.y, mate.x, mate.y) > SENSE.SHOUT_R || isFlanking(mate)) return;
        reportQ.push({
          en: mate, from: en.id, floor: fIdxOf(en), observedAt: rtElapsed,
          at: rtElapsed + REPORT.DELAY * aiCfg.report * (enemies.length <= 3 ? 0 : 1) +
            repRng() * REPORT.DELAY_VAR
        });
      });
    }

    function applyReport(r) {
      var en = r.en;
      if (!en || en.status !== 'active' || en.hp <= 0 || en.hidden || isFlanking(en)) return;
      if (MULTI && fIdxOf(en) !== r.floor) return;
      var s = senseInit(en);
      if (r.from != null) {
        s.suspect = Math.max(s.suspect, 6);
        return;
      }
      if (s.at > r.observedAt || (s.at === r.observedAt && !s.fromReport)) return;
      if (s.stair && r.observedAt >= s.stair.at) s.stair = null;
      var a = repRng() * Math.PI * 2;
      var rad = r.err * (0.35 + repRng() * 0.65);
      s.known = { x: r.x + Math.cos(a) * rad, y: r.y + Math.sin(a) * rad, floor: r.floor };
      s.at = r.observedAt;
      s.fromReport = true;
      s.suspect = Math.max(s.suspect, r.exact ? 6 : 3.5);
      en.searchUntil = 0;
      if (!en.ambush) en.returnToPost = true;
    }

    function noteEnemyStairEvidence(op, stair, targetFloor) {
      if (!RT_MODE || !MULTI) return;
      enemies.forEach(function (en) {
        if (en.status !== 'active' || en.hp <= 0 || en.hidden || en.stun > 0 || en.hesitated) return;
        if ((en.stairT || 0) > 0 || isFlanking(en) || !canSense(en, op)) return;
        var s = senseInit(en);
        s.stair = { stair: stair, from: fIdxOf(op), to: targetFloor, at: rtElapsed };
        s.known = null;
        s.at = rtElapsed;
        s.fromReport = false;
        s.seenId = null;
        s.suspect = Math.max(s.suspect, 8);
        en.searchUntil = 0;
        en.returnToPost = true;
      });
    }

    /* 队列结算：每帧把到期的通报发出去 */
    function tickReports() {
      if (!reportQ.length) return;
      for (var i = reportQ.length - 1; i >= 0; i--) {
        var r = reportQ[i];
        if (rtElapsed < r.at) continue;
        reportQ.splice(i, 1);
        applyReport(r);
      }
      /* 二手情报过期：TTL 之后即使 suspect 还在，也不再咬住那个坐标 */
      if (reportQ.length > 400) reportQ.length = 0;
    }

    function livingMates(self) {
      return operators.filter(function (o) {
        return o !== self && o.status === 'ok' && o.entered && !o.outside;
      });
    }

    /* ---------- 队员职业姿态（v3.8.4）----------
       这之前四个职业的走位、选点、开火时机完全同一套逻辑（engine.js 里
       op.cls 出现 0 次），只有命中和血量数值不同——所以换谁上场都一样。
       这里只动「站哪」，不动「打多疼」：理想交战距离偏移 + 侧翼倾向。
       两个键都往宽里设，避免把职业写成硬约束（尖兵也不该拒绝掩体）。 */
    var CLASS_POSTURE = {
      scout:     { role: '尖兵',   bias: -1.0, flank: 1.30, label: '侧翼' },
      breacher:  { role: '破门手', bias: -3.0, flank: 0.80, label: '逼近' },
      assaulter: { role: '突击手', bias:  0.0, flank: 1.05, label: '推进' },
      gunner:    { role: '机枪手', bias:  2.5, flank: 0.70, label: '压制' }
    };
    var POSTURE_LIST = Object.keys(CLASS_POSTURE);

    /* DATA.SQUAD 里只有中文 role，真机角色带的是 cls id，两边都要认 */
    function postureOf(op) {
      if (!op) return CLASS_POSTURE.assaulter;
      if (op.cls && CLASS_POSTURE[op.cls]) return CLASS_POSTURE[op.cls];
      for (var i = 0; i < POSTURE_LIST.length; i++) {
        if (CLASS_POSTURE[POSTURE_LIST[i]].role === op.role) return CLASS_POSTURE[POSTURE_LIST[i]];
      }
      return CLASS_POSTURE.assaulter;
    }

    /* 交叉火力：候选点要打在目标朝向的侧后，而不是只看和队友的夹角。
       敌人 facing 指向他正在盯的人，绕到背后才有真正的包抄价值。 */
    function flankValue(spot, foe, self) {
      var toSpot = Math.atan2(spot.y - foe.y, spot.x - foe.x);
      var rel = Math.abs(TAC.normAngle(toSpot - (foe.facing || 0))) * 180 / Math.PI;
      var score = rel > 100 ? 0.95 : (rel > 55 ? 0.38 : 0);
      var mates = livingMates(self);
      if (!mates.length) return score;
      var maxDiff = 0;
      for (var i = 0; i < mates.length; i++) {
        var ma = Math.atan2(mates[i].y - foe.y, mates[i].x - foe.x);
        var diff = Math.abs(TAC.normAngle(toSpot - ma)) * 180 / Math.PI;
        if (diff > maxDiff) maxDiff = diff;
      }
      /* v3.2 交叉射角：与队友射角差越大越优先（两档）。
         旧版只有 >65° 一档 +0.45，选点仍会挤在同侧；现在
         >55° 就 +0.8、>100° 再 +0.35——两人打同一目标时天然分居两侧。 */
      if (maxDiff > 100) score += 1.15;
      else if (maxDiff > 55) score += 0.8;
      return score;
    }

    /* 队形密度：离队友太近会互相挡枪，也看不出战术展开。
       除了现在的位置，还要看队友正在走向哪——否则两个人会同时
       选中同一个掩体，走到一半才发现撞在一起。 */
    function crowdPenalty(self, spot, foe) {
      var pen = 0;
      operators.forEach(function (o) {
        if (o === self || o.status !== 'ok') return;
        if (MULTI && o.floor !== self.floor) return;
        var d = TAC.dist(o.x, o.y, spot.x, spot.y);
        if (o.route && o.route.length) {
          var end = o.route[o.route.length - 1];
          var dp = TAC.dist(end.x, end.y, spot.x, spot.y);
          if (dp < d) d = dp;
        }
        if (d < 4.2) pen -= 1.7;
        else if (d < 6.5) pen -= 0.6;
        /* 队友站在射击线上：这个点再好的掩体也没用，子弹先打自己人 */
        if (foe) {
          var dx = foe.x - spot.x, dy = foe.y - spot.y;
          var L = dx * dx + dy * dy || 1;
          var tt = ((o.x - spot.x) * dx + (o.y - spot.y) * dy) / L;
          tt = Math.max(0, Math.min(1, tt));
          var lx = spot.x + dx * tt, ly = spot.y + dy * tt;
          if (TAC.dist(o.x, o.y, lx, ly) < 1.4) pen -= 0.9;
        }
      });
      return pen;
    }

    function spotKeyOf(s) {
      return Math.round(s.x * 0.8) + ':' + Math.round(s.y * 0.8);
    }

    function coverPositionScore(op, foe, spot, pos, ideal, cover, foeDistance, travel) {
      var score = cover * 3.4 - Math.abs(foeDistance - ideal) * 0.045 - travel * 0.05;
      score += flankValue(spot, foe, op) * pos.flank + crowdPenalty(op, spot, foe);
      var claim = spotClaims[spotKeyOf(spot)];
      if (claim && claim !== op.id) score -= 2.8;
      if (cover < 0.04) score -= 1.1;
      return score;
    }

    /* 只比较确实走完上一段推进后的折返。用实际路径终点与当前射击位同拍评分；
       不加随机扰动，也不因原地等待几拍就放开同一轮往返。 */
    function holdInsteadOfReturn(op, foe, end, travel, sp) {
      var prev = op.coverAdvance;
      if (!prev || !prev.arrived || op.floor !== prev.floor || foe.id !== prev.foe) return false;
      if (TAC.dist(op.x, op.y, prev.to.x, prev.to.y) > 1.2 ||
          TAC.dist(end.x, end.y, prev.from.x, prev.from.y) > 1.2) return false;
      if (rtCmd.containId === foe.id || (op.roundsInMag <= 0 && op.spareMags <= 0)) return false;
      var endRange = TAC.dist(end.x, end.y, foe.x, foe.y);
      if (endRange > visionBetween(sp, op, foe, end) || !sp.sight(end.x, end.y, foe.x, foe.y)) return true;
      var pos = postureOf(op), ideal = 11 + pos.bias;
      var currentCover = sp.coverAt(op.x, op.y, foe.x, foe.y);
      var returnCover = sp.coverAt(end.x, end.y, foe.x, foe.y);
      var hold = coverPositionScore(op, foe, op, pos, ideal, currentCover,
        TAC.dist(op.x, op.y, foe.x, foe.y), 0);
      var back = coverPositionScore(op, foe, end, pos, ideal, returnCover, endRange, travel);
      return back <= hold + 0.45; /* 折返收益至少要超过原有选点扰动幅度。 */
    }

    function pickSpot(op, foe, opts) {
      opts = opts || {};
      var spots = coverSpots(op);
      var sp = spOf(op);
      var radius = opts.radius || 22;
      var pos = postureOf(op);
      /* 职业只调「理想距离」几格：破门手贴到 7、机枪手退到 13，
         同一个 candidate 列表，选出来的人自然散成两层。 */
      var ideal = (opts.ideal || 11) + pos.bias;
      var best = null, bestScore = -1e9;
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        var d = TAC.dist(op.x, op.y, s.x, s.y);
        if (d < 2.0 || d > radius) continue;
        var dFoe = TAC.dist(s.x, s.y, foe.x, foe.y);
        if (dFoe < 4.5 || dFoe > 34) continue;
        if (!sp.walkable(op.x, op.y, s.x, s.y)) continue;
        /* 挪过去必须还能打到人，否则就是在换一个看不见敌人的角落 */
        if (!sp.sight(s.x, s.y, foe.x, foe.y)) continue;
        var cover = sp.coverAt(s.x, s.y, foe.x, foe.y);
        var score = coverPositionScore(op, foe, s, pos, ideal, cover, dFoe, d);
        score += rng() * 0.45;
        if (score > bestScore) { bestScore = score; best = s; }
      }
      if (best) {
        var key = spotKeyOf(best);
        if (opts.coverMove) opts.coverMove.key = key;
        else spotClaims[key] = op.id;
      }
      return best;
    }

    /* 找不到有射界的掩体点时，直接朝目标方向推进——总比站着不动强 */
    function approachSpot(ent, foe) {
      var sp = spOf(ent);
      var d = TAC.dist(ent.x, ent.y, foe.x, foe.y);
      if (d < 1) return null;
      var steps = [15, 11, 8, 5.5];
      for (var i = 0; i < steps.length; i++) {
        if (steps[i] >= d) continue;
        var k = (d - steps[i]) / d;
        var px = ent.x + (foe.x - ent.x) * k;
        var py = ent.y + (foe.y - ent.y) * k;
        var f = sp.nearestFree(px, py);
        if (sp.sight(f.x, f.y, foe.x, foe.y) && sp.walkable(ent.x, ent.y, f.x, f.y)) return f;
        if (sp.walkable(ent.x, ent.y, f.x, f.y)) return f;
      }
      return null;
    }

    /* ---------- 倒地与救援 ----------
       倒地后有 BLEED_ROUNDS 个回合的窗口，救援分三步：
       靠过去 → 拖到掩体 → 止血起身。三步不能省，否则「救人」没有代价。 */
    function tickDowned(round) {
      operators.forEach(function (o) {
        if (o.status !== 'downed') return;
        if (o.reviving) return;
        o.bleedOut -= 1;
        if (o.bleedOut <= 0) {
          o.status = 'kia';
          ev('bleedout', { opId: o.id, callsign: o.callsign, round: round, x: o.x, y: o.y });
          addFlag(o.callsign + ' 失血过多，确认阵亡', 'bad');
        } else {
          ev('bleeding', { opId: o.id, callsign: o.callsign, left: o.bleedOut, round: round });
        }
      });
    }

    function nearestDowned(op) {
      var victim = null, vd = 1e9;
      operators.forEach(function (o) {
        if (o === op || o.status !== 'downed' || (RT_MODE && o.evacBy)) return;
        if (MULTI && o.floor !== op.floor) return; /* 跨层救援不现实 */
        if (o.treatBy && o.treatBy !== op.id) {
          /* 去救的人自己倒了，别把伤员锁死，换个人接手 */
          var by = opById(o.treatBy);
          if (by && by.status === 'ok' && (!RT_MODE || by.aidTarget === o.id ||
              (by.entered && !by.outside && by.floor === o.floor &&
               (by.rescueTarget === o.id || (by.route && by.routeReason === 'rescue' &&
                by.approachVictim === o.id))))) return;
          o.treatBy = null;
        }
        var d = TAC.dist(op.x, op.y, o.x, o.y);
        if (d < vd) { vd = d; victim = o; }
      });
      return victim ? { unit: victim, dist: vd } : null;
    }

    /* 队员移动/行动前的救援判定；返回 true 表示本回合已经用掉行动 */
    function rescueSeconds(op) {
      return RTC.RESCUE_SEC - (op.careerEffects.revive === true ? 1 : 0);
    }

    function rescueHazard(victim, sp) {
      var exposed = null;
      var danger = -1;
      enemies.forEach(function (foe) {
        if (foe.stun > 0 || (foe.suppressed || 0) >= (rtCmd.posture === 'cautious' ? 0.76 : 0.65) ||
            foe.status !== 'active' || foe.hp <= 0 || foe.hidden ||
            foe.floor !== victim.floor || !sp.sight(foe.x, foe.y, victim.x, victim.y) ||
            TAC.dist(foe.x, foe.y, victim.x, victim.y) > visionBetween(sp, foe, victim) ||
            sp.coverAt(victim.x, victim.y, foe.x, foe.y) >= 0.35) return;
        var score = (1 - (foe.suppressed || 0)) + 1 / Math.max(1, TAC.dist(foe.x, foe.y, victim.x, victim.y));
        if (score > danger) { exposed = foe; danger = score; }
      });
      return exposed;
    }

    function rtRescueCoverPlan(op, victim, sp, hazard) {
      var best = null;
      coverSpots(op).forEach(function (spot) {
        var distance = TAC.dist(op.x, op.y, spot.x, spot.y);
        if (distance < 2 || distance > 12 ||
            (sp.sight(hazard.x, hazard.y, spot.x, spot.y) && sp.coverAt(spot.x, spot.y, hazard.x, hazard.y) < 0.35)) return;
        var path = sp.findPath(op.x, op.y, spot.x, spot.y);
        var casualtyPath = sp.findPath(victim.x, victim.y, spot.x + 1, spot.y + 0.8);
        var end = casualtyPath && casualtyPath[casualtyPath.length - 1];
        var workerEnd = path && path[path.length - 1];
        if (!workerEnd || !end || TAC.dist(workerEnd.x, workerEnd.y, spot.x, spot.y) > 0.8 ||
            TAC.dist(workerEnd.x, workerEnd.y, end.x, end.y) > RESCUE_REACH ||
            !sp.walkable(workerEnd.x, workerEnd.y, end.x, end.y) ||
            rescueHazard({ x: end.x, y: end.y, floor: victim.floor }, sp)) return;
        var length = pathLength(op, path);
        if (!best || length < best.length) best = { spot: workerEnd, path: path, casualtyPath: casualtyPath, length: length };
      });
      return best;
    }

    function rescueStep(op, assigned) {
      var found = assigned ? { unit: assigned, dist: TAC.dist(op.x, op.y, assigned.x, assigned.y) } : nearestDowned(op);
      if (!found) return false;
      var victim = found.unit;
      var vd = found.dist;
      var sp = spOf(op);
      if (!RT_MODE) rescueWatch = { victimId: victim.id, x: victim.x, y: victim.y, byId: op.id };
      var hazard = RT_MODE ? rescueHazard(victim, sp) : null;
      if (RT_MODE && (!rtCoverCanLeave(op, false) || (hazard && rtCmd.posture === 'assault'))) return false;
      var rescueCover = hazard && rtCmd.posture === 'balanced' ? readyCoverMate(op, hazard, sp) : null;

      if (vd > RESCUE_REACH || (RT_MODE && !sp.walkable(op.x, op.y, victim.x, victim.y))) {
        var toVictim = RT_MODE ? rtPickupPath(op, victim, sp) : sp.findPath(op.x, op.y, victim.x, victim.y);
        if (!toVictim) return false;
        if (RT_MODE) {
          var end = toVictim[toVictim.length - 1];
          if (!end || TAC.dist(end.x, end.y, victim.x, victim.y) > 2.4 ||
              rtTravelSeconds(pathLength(op, toVictim), opMoveSpeed) + rescueSeconds(op) >= rtCasualtyWindow(victim)) return false;
          if (hazard && !rescueCover) return false;
          if (!emitMove(op, 'op', toVictim, 'rescue', 17, null, function (at, path) {
            return TAC.dist(at.x, at.y, victim.x, victim.y) <= RESCUE_REACH &&
              sp.walkable(at.x, at.y, victim.x, victim.y) &&
              rtTravelSeconds(pathLength(op, path), opMoveSpeed) + rescueSeconds(op) < rtCasualtyWindow(victim);
          })) return false;
          if (hazard) reserveCover(op, rescueCover, hazard);
          op.approachVictim = victim.id;
          victim.treatBy = op.id;
          return true;
        }
        victim.treatBy = op.id;
        return emitMove(op, 'op', toVictim, 'rescue', 17);
      }

      if (RT_MODE && rtCasualtyWindow(victim) <= rescueSeconds(op)) return false;
      var foe = RT_MODE ? null : nearestEnemyOf(op);

      /* 只有伤员所在点安全时才能包扎；否则先拖到真正挡住火力的位置。 */
      if (hazard) {
        if (victim.dragDone || (!rescueCover && rtCmd.posture !== 'balanced')) return false;
        var coverPlan = rtRescueCoverPlan(op, victim, sp, hazard);
        if (!coverPlan || rtTravelSeconds(coverPlan.length, RTC.DRAG_SPEED) + rescueSeconds(op) >= rtCasualtyWindow(victim) ||
            !rtCoverCanLeave(op, true)) return false;
        var dragPath = coverPlan.path, casualtyPath = coverPlan.casualtyPath;
        op.route = dragPath.slice();
        op.routeReason = 'rescue';
        op.routeIdx = 0;
        op.moveT = 0;
        op.routeSpeed = RTC.DRAG_SPEED;
        op.coverAdvance = null;
        op.dragging = victim.id;
        op.rescueDrag = {
          route: op.route, end: dragPath[dragPath.length - 1], length: coverPlan.length,
          victimStart: { x: victim.x, y: victim.y }, path: casualtyPath,
          victimLength: pathLength(victim, casualtyPath)
        };
        op.moved = true;
        op.busy = 'rescue';
        op.rescueTarget = victim.id;
        victim.treatBy = op.id;
        if (rescueCover) reserveCover(op, rescueCover, hazard);
        var last = casualtyPath[casualtyPath.length - 1];
        ev('drag', {
          id: op.id, victimId: victim.id, phase: 'drag', path: dragPath, victimPath: casualtyPath,
          dur: Math.round(coverPlan.length / RTC.DRAG_SPEED * 1000),
          fromX: op.x, fromY: op.y, toX: coverPlan.spot.x, toY: coverPlan.spot.y,
          victimFromX: victim.x, victimFromY: victim.y, victimToX: last.x, victimToY: last.y
        });
        return true;
      }
      if (!RT_MODE && !victim.dragDone) {
        var spot = foe ? pickSpot(op, foe, { radius: 12, ideal: 10 }) : null;
        var path = spot ? sp.findPath(op.x, op.y, spot.x, spot.y) : null;
        var vPath = spot
          ? (sp.findPath(victim.x, victim.y, spot.x + 1.0, spot.y + 0.8) || [{ x: spot.x + 1.0, y: spot.y + 0.8 }])
          : null;
        if (path && vPath) {
          var len = pathLength(op, path);
          var dur = Math.max(560, Math.round(len / 9 * 1000));
          /* 门牌：挂着「此处有门」，处理事情会快一些 */
          if (fx.containGear) dur = Math.round(dur * 0.6);
          var vEnd = vPath[vPath.length - 1];
          ev('drag', {
            id: op.id, victimId: victim.id, phase: 'drag',
            path: path, victimPath: vPath, dur: dur,
            fromX: op.x, fromY: op.y, toX: spot.x, toY: spot.y,
            victimFromX: victim.x, victimFromY: victim.y,
            victimToX: vEnd.x, victimToY: vEnd.y
          });
          op.x = spot.x; op.y = spot.y;
          op.moved = true;
          victim.x = vEnd.x; victim.y = vEnd.y;
        } else {
          ev('drag', { id: op.id, victimId: victim.id, phase: 'drag', dur: 520, path: [], victimPath: [] });
        }
        victim.dragDone = true;
        victim.treatBy = op.id;
        op.dragging = victim.id;
        op.busy = 'rescue';
        return true;
      }

      /* 第三步：止血，回到战斗。
         实时制下止血是 6 秒的包扎过程（rtRescue 到时调 finishRescue），
         回合制下仍是回合行动，立即生效。 */
      if (RT_MODE) {
        if (!rtCoverCanLeave(op, true)) return false;
        victim.treatBy = op.id;
        op.busy = 'rescue';
        op.rescueT = rescueSeconds(op);
        op.rescueTarget = victim.id;
        return true;
      }
      finishRescue(op, victim);
      return true;
    }

    /* 止血完成：伤员归队。回合制由 rescueStep 直调，实时制由 rtRescue 延迟调用 */
    function finishRescue(op, victim) {
      victim.reviving = true;
      victim.hp = Math.min(victim.hpMax, REVIVE_HP * victim.hpScale);
      victim.bleedOut = 0;
      victim.status = 'ok';
      victim.treated = true;
      victim.treatBy = null;
      if (RT_MODE) victim.lastCasualtyResponder = null;
      victim.dragDone = false;
      /* 救回来就清掉死因标记：下次再倒地会重新记录，不能拿旧账算新账 */
      victim.downBy = null;
      victim.downCause = null;
      op.dragging = null;
      ev('revive', {
        opId: op.id, callsign: op.callsign,
        victimId: victim.id, victimCallsign: victim.callsign,
        hp: victim.hp, hpMax: victim.hpMax,
        x: victim.x, y: victim.y
      });
      addFlag(op.callsign + ' 把 ' + victim.callsign + ' 救了回来（' + victim.hp + '/' + victim.hpMax + '）', 'good');
      op.moved = true;
      op.busy = 'rescue';
    }

    /* 多层：队员的本层目标耗尽时，下一个该去的层（逐层推进） */
    function crossFloorOf(op) {
      if (!MULTI) return null;
      if (op.stairTarget != null) return op.stairTarget;
      var kind = missionKind(mission);
      /* 任务层仍有战斗时优先前往。该层已清空后按原有清剿规则继续推进，
         否则剩余守军留在本层就会让小队长期停在任务层。 */
      if (kind === 'rescue' && hostage && hostage.status === 'safe' &&
          (!RT_MODE || !clearedFloors[hostage.floor])) return hostage.floor;
      if (kind === 'capture' && hvt && hvt.status === 'active' &&
          (!RT_MODE || !clearedFloors[hvt.floor])) return hvt.floor;
      /* 其余目标：还有敌信号的最近层 */
      for (var i = 0; i < spaces.length; i++) {
        var any = enemies.some(function (e) {
          return e.status === 'active' && e.hp > 0 && e.floor === i;
        });
        if (any && i !== op.floor) return i;
      }
      return null;
    }

    /* 本层通往 targetFloor 的楼梯（相邻跳） */
    function stairToward(op, targetFloor) {
      var sp = spOf(op);
      var next = targetFloor > op.floor ? op.floor + 1 : op.floor - 1;
      var stairs = sp.stairs || [];
      for (var i = 0; i < stairs.length; i++) {
        if (stairs[i].toFloors.indexOf(next) >= 0) return stairs[i];
      }
      return null;
    }

    /* 主动撤离（宏观指令）：向本层最近的**可达**入口脱离，撤出后不再重新入场。
       v3.5.1：入口坐标（窗户/隔墙）常常落在墙体内，单位只走到 nearestFree 推出的
       门边点，与原始坐标差 2 单位以上，旧版 bestD<=2.2 永远判不出来 —— 队员走到
       窗边站死、route 反复重算失败，行动永不结算。现在统一按门边点算距离，
       并按距离逐个尝试、跳过算不出路径的入口。 */
    function retreatEntries(floor) {
      return (MULTI && mission.floors && mission.floors[floor]) ? mission.floors[floor].entries : mission.entries;
    }

    function rtRetreatMove(op) {
      if (op.outside) return;
      if (RT_MODE && op.evacTarget) { rtEvacMove(op); return; }
      var list = retreatEntries(op.floor);
      var sp = spOf(op);
      if (!list || !list.length) {
        if (!MULTI || op.floor <= 0 || op.route) return;
        /* 上层没有出口时，沿现有楼梯逐层退回首层。 */
        var nextHop = op.floor - 1;
        var stair = stairToward(op, nextHop);
        if (!stair) return;
        if (inStairCell(sp, op, nextHop)) {
          op.stairTarget = nextHop;
          return;
        }
        var stairPath = sp.findPath(op.x, op.y, stair.x + stair.w / 2, stair.y + stair.h / 2);
        if (stairPath && emitMove(op, 'op', stairPath, 'retreat', 17)) op.stairTarget = nextHop;
        return;
      }
      var cands = list.map(function (e) {
        var spot = sp.nearestFree(e.x, e.y);
        return { entry: e, spot: spot, d: TAC.dist(op.x, op.y, spot.x, spot.y) };
      }).sort(function (a, b) { return a.d - b.d; });

      var pick = null, path = null, i;
      for (i = 0; i < cands.length; i++) {
        var c = cands[i];
        if (c.d <= RETREAT_EXIT_D) { pick = c; path = null; break; }
        /* 撤离路线同样绕开敌对身体，避免「撞上就停、停下重算、算出来还是同一条」 */
        var pth = sp.findPath(op.x, op.y, c.spot.x, c.spot.y, {
          blockers: rtHostilesOf(op), bodyR: RTC.BODY_R, gap: RTC.BODY_AVOID
        });
        if (pth && pth.length) { pick = c; path = pth; break; }
      }
      if (!pick) return;

      if (pick.d <= RETREAT_EXIT_D) {
        op.outside = true;
        op.entered = false;
        op.withdrawn = true;
        op.route = null;
        op.routeReason = null;
        op.stairTarget = null;
        ev('radio', { speaker: op.callsign, key: 'retreatOut', opId: op.id });
        return;
      }
      /* 撤离优先于一切：手上不是撤离路线就先丢掉，别把推进路线走完 */
      if (op.route && op.routeReason !== 'retreat') {
        op.route = null;
        op.routeIdx = 0;
        op.moveT = 0;
        op.bodyT = 0;
      }
      if (op.route) return;
      if (path && path.length) emitMove(op, 'op', path, 'retreat', 17);
    }

    /* 队员移动：交替跃进，一人动一人压 */
    /* 推进点错位：追同一个目标时，四个人的 A* 路径会切出同一个端点，
       落点完全重合，画面上像只剩一个人。按组内序号给横向偏置。 */
    function spreadAim(op, idx, aim, sp) {
      var dx = aim.x - op.x, dy = aim.y - op.y;
      var L = Math.sqrt(dx * dx + dy * dy) || 1;
      var off = ((((idx % 4) + 4) % 4) - 1.5) * 1.9;
      var px = aim.x - dy / L * off;
      var py = aim.y + dx / L * off;
      var f = sp.nearestFree(px, py);
      if (TAC.dist(f.x, f.y, px, py) <= 2.2 && sp.walkable(op.x, op.y, f.x, f.y)) return f;
      return aim;
    }

    /* 实时接敌：移动与掩护使用同一名可射击目标。 */
    function rtCoverAvailable(op) {
      return op.status === 'ok' && op.entered && !op.outside && !op.route && !op.busy &&
        !op.aidTarget && !op.evacTarget && op.stairTarget == null && !(op.stairT > 0) &&
        !(op.stun > 0) && !(op.reloadT > 0) && op.roundsInMag > 0;
    }

    function rtCoverReady(op, foe, sp, soon) {
      if (!rtCoverAvailable(op) || !visibleFireTarget(op, foe, sp) || !opFireLaneClear(op, foe)) return false;
      var chance = opFireChance(op, foe, sp, round, false, true, false);
      return chance >= 0.20 || (totalRounds(op) > op.magSize &&
        (!soon || rtElapsed + 0.6 >= (op.nextSupportShotAt || 0)));
    }

    function readyCoverMate(mover, foe, sp, ready, exclude) {
      for (var i = 0; i < operators.length; i++) {
        var mate = operators[i];
        if (mate === mover || mate === exclude || mate.floor !== mover.floor ||
            (mate.suppressed || 0) > 0.74 || mate.fireCd > 1 ||
            !rtCoverReady(mate, foe, sp, true) || (ready && !ready(mate))) continue;
        return mate;
      }
      return null;
    }

    function rtCoverWork(mover) {
      if (!mover.boundCoverId || !mover.route || mover.status !== 'ok' || mover.outside ||
          (mover.routeReason !== 'advance' && mover.routeReason !== 'safeRoute' &&
           mover.routeReason !== 'regroup' && mover.routeReason !== 'rescue' && mover.routeReason !== 'retreat')) return null;
      for (var i = 0; i < enemies.length; i++) {
        var foe = enemies[i];
        if (foe.id === mover.boundFoeId && foe.floor === mover.floor && foe.status === 'active' &&
            foe.hp > 0 && !foe.hidden && foe.id !== rtCmd.containId) return foe;
      }
      return null;
    }

    /* 一次交接必须接住该队员的全部掩护任务。试探能否离开时不改指派。 */
    function rtCoverCanLeave(op, commit) {
      var handoffs = [];
      for (var i = 0; i < operators.length; i++) {
        var mover = operators[i];
        if (mover.boundCoverId !== op.id || mover.floor !== op.floor) continue;
        var foe = rtCoverWork(mover);
        if (!foe) continue;
        var sp = spOf(op);
        var replacement = readyCoverMate(mover, foe, sp, null, op);
        if (!replacement) {
          // A blocked lane can reopen on the next step. Keep the position while the contact is in sight.
          if (visibleFireTarget(op, foe, sp)) return false;
          continue;
        }
        handoffs.push({ mover: mover, cover: replacement, foe: foe });
      }
      if (commit) {
        handoffs.forEach(function (item) { reserveCover(item.mover, item.cover, item.foe); });
        op.boundRole = null;
      }
      return true;
    }

    function rtRefreshCover() {
      operators.forEach(function (op) { op.boundRole = null; });
      operators.forEach(function (mover) {
        var foe = rtCoverWork(mover);
        if (!foe) {
          mover.boundCoverId = null;
          mover.boundFoeId = null;
          return;
        }
        var sp = spOf(mover), cover = opById(mover.boundCoverId);
        if (cover && mover.floor === cover.floor && rtCoverReady(cover, foe, sp)) {
          cover.boundRole = 'cover';
          return;
        }
        var replacement = readyCoverMate(mover, foe, sp, null, cover);
        if (replacement) reserveCover(mover, replacement, foe);
        else if (cover && mover.floor === cover.floor && rtCoverAvailable(cover) && visibleFireTarget(cover, foe, sp)) {
          cover.boundRole = 'cover';
        }
      });
    }

    function reserveCover(mover, cover, foe) {
      if (!cover) return;
      var previous = mover.boundCoverId;
      mover.boundCoverId = cover.id;
      mover.boundFoeId = foe.id;
      cover.boundRole = 'cover';
      cover.moved = false;
      tacStats.cover += 1;
      if (previous && previous !== cover.id) {
        ev('coverHandoff', { opId: cover.id, fromId: previous, moverId: mover.id, targetId: foe.id, reason: mover.routeReason });
      } else if (!previous) {
        ev('coverAssigned', { opId: cover.id, moverId: mover.id, targetId: foe.id, reason: mover.routeReason });
      }
    }

    function safeCombatSpot(op, foe, sp, maxTravel, allowCorner, defensive) {
      var spots = coverSpots(op);
      var candidates = [];
      var range = TAC.dist(op.x, op.y, foe.x, foe.y);
      var currentCover = sp.coverAt(op.x, op.y, foe.x, foe.y);
      for (var i = 0; i < spots.length; i++) {
        var point = spots[i];
        var travel = TAC.dist(op.x, op.y, point.x, point.y);
        if (travel < 1.7 || travel > maxTravel ||
            (spotClaims[spotKeyOf(point)] && spotClaims[spotKeyOf(point)] !== op.id)) continue;
        var endRange = TAC.dist(point.x, point.y, foe.x, foe.y);
        if (endRange < 4.5 || (defensive && endRange + 0.75 < range)) continue;
        var masked = !sp.sight(foe.x, foe.y, point.x, point.y);
        var cover = masked ? 1 : sp.coverAt(point.x, point.y, foe.x, foe.y);
        if (cover < (defensive ? 0.35 : 0.31) || (!allowCorner && masked) ||
            (defensive && cover < currentCover + 0.2)) continue;
        var sideGain = Math.abs(TAC.normAngle(Math.atan2(point.y - foe.y, point.x - foe.x) -
          Math.atan2(op.y - foe.y, op.x - foe.x)));
        if (!defensive && !masked && (endRange > visionBetween(sp, op, foe, point) ||
            (range - endRange < 1.5 && sideGain < 0.3 && cover < currentCover + 0.15))) continue;
        candidates.push({ point: point, score: cover * 3.0 - travel * 0.16 +
          (defensive ? Math.min(4, endRange - range) * 0.2 : (range - endRange) * 0.14 + sideGain * 1.2) });
      }
      candidates.sort(function (a, b) { return b.score - a.score; });
      return candidates;
    }

    function tryCoveredMove(op, foe, sp, options) {
      var candidates = safeCombatSpot(op, foe, sp, options.maxTravel, options.corner, options.defensive);
      var radius = options.maxTravel;
      for (var i = 0; i < Math.min(6, candidates.length); i++) {
        var spot = candidates[i].point;
        var reason = options.defensive ? 'takeCover' :
          (sp.sight(spot.x, spot.y, foe.x, foe.y) ? 'advance' : 'safeRoute');
        var path = sp.findPath(op.x, op.y, spot.x, spot.y);
        var coverMove = options.defensive ? null : { foe: foe };
        if (path && emitMove(op, 'op', path, reason, 15, coverMove, function (end, actualPath) {
          if (TAC.dist(end.x, end.y, spot.x, spot.y) > 0.8 || pathLength(op, actualPath) > radius * 1.5) return false;
          return combatRouteExposure(op, foe, sp, actualPath) <= (options.cover ? 9 : options.exposure);
        })) {
          spotClaims[spotKeyOf(spot)] = op.id;
          if (!options.defensive) {
            reserveCover(op, options.cover, foe);
            op.boundRole = 'move';
          }
          return true;
        }
      }
      return false;
    }

    function combatRouteExposure(op, foe, sp, path) {
      var prev = op, exposed = 0;
      for (var i = 0; i < path.length; i++) {
        var point = path[i];
        var length = TAC.dist(prev.x, prev.y, point.x, point.y);
        var count = Math.max(1, Math.ceil(length / 1.5));
        for (var j = 1; j <= count; j++) {
          var ratio = j / count;
          var x = prev.x + (point.x - prev.x) * ratio;
          var y = prev.y + (point.y - prev.y) * ratio;
          if (sp.sight(foe.x, foe.y, x, y) && sp.coverAt(x, y, foe.x, foe.y) < 0.35) exposed += length / count;
        }
        prev = point;
      }
      return exposed;
    }

    function findClearLane(op, foe, sp, closeContact) {
      var distance = TAC.dist(op.x, op.y, foe.x, foe.y);
      if (distance < 0.02 || (!closeContact && (distance < 2.5 || op.contactId)) ||
          (op.suppressed || 0) >= 0.45 || rtElapsed < (op.laneRetryAt || 0)) return false;
      op.laneRetryAt = rtElapsed + 2;
      var dx = (foe.x - op.x) / distance;
      var dy = (foe.y - op.y) / distance;
      var cover = sp.coverAt(op.x, op.y, foe.x, foe.y);
      var back = closeContact ? 1.2 : 0.6;
      var bodies = closeContact ? rtHostilesOf(op) : null;
      for (var size = 1.6; size <= 3.4; size += 0.9) {
        for (var sign = -1; sign <= 1; sign += 2) {
          var x = op.x - dx * back + dy * sign * size;
          var y = op.y - dy * back - dx * sign * size;
          if (!sp.walkable(op.x, op.y, x, y)) continue;
          var point = { x: x, y: y };
          if (closeContact && (sp.blocked(x, y) || bodies.some(function (body) {
            return !rtClearContactStep(op, point, body);
          }))) continue;
          if (emitMove(op, 'op', [point], closeContact ? 'contactLane' : 'los', 15, null, function (end, path) {
            return pathLength(op, path) <= 4.2 &&
              sp.coverAt(end.x, end.y, foe.x, foe.y) >= cover - 0.08 &&
              sp.sight(end.x, end.y, foe.x, foe.y) && opFireLaneClear(op, foe, end);
          })) {
            if (closeContact) {
              op.contactId = null;
              op.bodyT = 0;
            }
            return true;
          }
        }
      }
      return false;
    }

    function rtRecoverContactLane(op, sp) {
      if (!op.contactId || op.bodyT < RTC.BODY_SIDE_SEC || op.stun > 0 || op.stairT > 0 ||
          (op.roundsInMag <= 0 && op.spareMags <= 0) || currentFireTarget(op, sp, true)) return false;
      var foe = enemies.find(function (e) { return e.id === op.contactId; });
      return visibleFireTarget(op, foe, sp) && findClearLane(op, foe, sp, true);
    }

    function takeEmergencyCover(op, foe, sp) {
      if (!foe || foe.search || (op.suppressed || 0) < 0.55 ||
          rtElapsed < (op.coverRetryAt || 0) || sp.coverAt(op.x, op.y, foe.x, foe.y) >= 0.35) return false;
      if (!tryCoveredMove(op, foe, sp, { maxTravel: 8, corner: true, defensive: true, exposure: 6 })) return false;
      op.coverRetryAt = rtElapsed + 5;
      op.stairTarget = null;
      op.stairT = 0;
      return true;
    }

    var GOOD_OP_SHOT = 0.35;
    var DOOR_STALL_SEC = 2.4, DOOR_RETRY_SEC = 2;

    /* 地图中的门是墙段之间的缺口。沿接敌方向找受墙体挤压的通道。 */
    function guardedGap(op, foe, sp) {
      if (!sp.walls.length || foe.stun > 0 || (foe.suppressed || 0) >= 0.75 ||
          !sp.sight(foe.x, foe.y, op.x, op.y)) return null;
      var distance = TAC.dist(op.x, op.y, foe.x, foe.y);
      if (distance < 4.5) return null;
      var dx = (foe.x - op.x) / distance, dy = (foe.y - op.y) / distance;
      function wallAt(x, y) {
        return sp.walls.some(function (wall) { return TAC.pointRectDist(x, y, wall) < 1.15; });
      }
      var gap = null;
      for (var d = 0; d <= Math.min(8, distance - 2.5); d += 1) {
        var x = op.x + dx * d, y = op.y + dy * d;
        var left = 0, right = 0;
        if (!sp.blocked(x, y)) {
          for (var width = 2; width <= 8 && (!left || !right); width += 1) {
            if (!left && wallAt(x - dy * width, y + dx * width)) left = width;
            if (!right && wallAt(x + dy * width, y - dx * width)) right = width;
          }
        }
        if (!left || !right || left + right > 15) {
          if (gap) break;
          continue;
        }
        var offset = (left - right) / 2;
        if (!gap || left + right < gap.width) {
          gap = { x: x - dy * offset, y: y + dx * offset, dx: dx, dy: dy,
            width: left + right, radius: (left + right) / 2 + 0.8 };
        }
      }
      return gap;
    }

    function doorwayPathAvoids(path, from, gap) {
      for (var i = 0; i < path.length; i++) {
        var to = path[i];
        var dx = to.x - from.x, dy = to.y - from.y;
        var len2 = dx * dx + dy * dy;
        var t = len2 ? clamp(((gap.x - from.x) * dx + (gap.y - from.y) * dy) / len2, 0, 1) : 0;
        var atX = from.x + t * dx, atY = from.y + t * dy;
        var forward = (atX - gap.x) * gap.dx + (atY - gap.y) * gap.dy;
        var lateral = (atY - gap.y) * gap.dx - (atX - gap.x) * gap.dy;
        if (Math.abs(forward) < 2.7 && Math.abs(lateral) < gap.radius) return false;
        from = to;
      }
      return true;
    }

    function doorwayPoints(op, foe, sp, state, action) {
      var gap = state.gap, points = coverSpots(op).slice(), regroup = action === 'regroup';
      /* 墙角也能遮挡视线，地图预设掩体点只包含单独放置的物件。 */
      for (var side = -1; side <= 1; side += 2) {
        for (var depth = 3; depth <= 7; depth += 4) {
          var forward = regroup ? -depth : depth;
          var lateral = Math.max(6, gap.radius + 1);
          var offset = lateral * side;
          points.push({ x: gap.x + gap.dx * forward - gap.dy * offset,
            y: gap.y + gap.dy * forward + gap.dx * offset });
        }
      }
      var currentRange = TAC.dist(op.x, op.y, foe.x, foe.y);
      var currentCover = sp.coverAt(op.x, op.y, foe.x, foe.y);
      var candidates = [];
      points.forEach(function (point) {
        var travel = TAC.dist(op.x, op.y, point.x, point.y);
        if (travel < 1.7 || travel > 14 || sp.blocked(point.x, point.y) ||
            (spotClaims[spotKeyOf(point)] && spotClaims[spotKeyOf(point)] !== op.id)) return;
        var forward = (point.x - gap.x) * gap.dx + (point.y - gap.y) * gap.dy;
        var range = TAC.dist(point.x, point.y, foe.x, foe.y);
        var masked = !sp.sight(foe.x, foe.y, point.x, point.y);
        var cover = masked ? 1 : sp.coverAt(point.x, point.y, foe.x, foe.y);
        if (cover < 0.35 || range < 4.5) return;
        if (regroup) {
          if (forward > -1.5 || range < currentRange + 0.6 || (!masked && cover < currentCover + 0.15)) return;
        } else if (forward < 1.5 || range > currentRange + 3) return;
        candidates.push({ point: point, score: cover * 3 - travel * 0.24 });
      });
      return candidates.sort(function (a, b) { return b.score - a.score; });
    }

    function tryDoorwayMove(op, foe, sp, state, action, cover) {
      var candidates = doorwayPoints(op, foe, sp, state, action);
      var alternate = action === 'alternate';
      var reason = alternate ? 'safeRoute' : action;
      for (var i = 0; i < Math.min(6, candidates.length); i++) {
        var point = candidates[i].point;
        var path = sp.findPath(op.x, op.y, point.x, point.y);
        if (!path || !emitMove(op, 'op', path, reason, 15, action === 'regroup' ? null : { foe: foe }, function (end, actualPath) {
          if (TAC.dist(end.x, end.y, point.x, point.y) > 0.75 || pathLength(op, actualPath) > (alternate ? 22 : 16)) return false;
          if (alternate && !doorwayPathAvoids(actualPath, op, state.gap)) return false;
          if (sp.sight(foe.x, foe.y, end.x, end.y) && sp.coverAt(end.x, end.y, foe.x, foe.y) < 0.35) return false;
          return combatRouteExposure(op, foe, sp, actualPath) <= (cover ? 9.5 : 3.2);
        })) continue;
        spotClaims[spotKeyOf(point)] = op.id;
        reserveCover(op, cover, foe);
        op.boundRole = 'move';
        if (action === 'regroup') state.regrouped = true;
        state.next = rtElapsed + DOOR_RETRY_SEC;
        ev('doorwayRecovery', { opId: op.id, targetId: foe.id, action: action, coverId: cover && cover.id });
        return true;
      }
      return false;
    }

    function recoverDoorway(op, foe, sp, round) {
      var state = op.doorway;
      if (state && (state.floor !== op.floor || state.foe.floor !== op.floor || state.foe.status !== 'active' || state.foe.hp <= 0 ||
          state.foe.hidden || state.foe.id === rtCmd.containId || state.foe.stun > 0 || (state.foe.suppressed || 0) >= 0.75 ||
          (foe && (foe !== state.foe || TAC.dist(foe.x, foe.y, state.seen.x, state.seen.y) > 4)))) {
        state = op.doorway = null;
      }
      var gap = foe && guardedGap(op, foe, sp);
      if (!gap && !(state && state.regrouped)) {
        op.doorway = null;
        return false;
      }
      if (!state) {
        if (!opFireLaneClear(op, foe) && findClearLane(op, foe, sp)) return true;
        state = op.doorway = { floor: op.floor, foe: foe, gap: gap, next: rtElapsed + DOOR_STALL_SEC };
      }
      if (foe) {
        if (state.seen && (foe.hp < state.seen.hp || foe.armorHp < state.seen.armorHp)) {
          state.next = rtElapsed + DOOR_STALL_SEC;
        }
        state.seen = { id: foe.id, x: foe.x, y: foe.y, floor: op.floor, hp: foe.hp, armorHp: foe.armorHp };
      }
      if (rtElapsed < state.next) return true;
      /* 已有队员在穿越时，其余队员保留射界。 */
      if (operators.some(function (mate) {
        return mate !== op && mate.entered && !mate.outside && mate.status === 'ok' && mate.floor === op.floor &&
          mate.route && mate.doorway && mate.doorway.foe === state.foe &&
          (mate.routeReason === 'advance' || mate.routeReason === 'safeRoute');
      })) return true;
      state.next = rtElapsed + DOOR_RETRY_SEC;
      var cover = readyCoverMate(op, state.foe, sp, function (mate) {
        return mate.fireCd <= 1 && (opFireChance(mate, state.foe, sp, round, false, true, false) >= 0.20 ||
          (totalRounds(mate) > mate.magSize && rtElapsed >= (mate.nextSupportShotAt || 0)));
      });
      var known = foe || state.seen;
      if ((cover && (tryDoorwayMove(op, known, sp, state, 'alternate', cover) ||
          tryDoorwayMove(op, known, sp, state, 'advance', cover))) ||
          (!state.regrouped && tryDoorwayMove(op, known, sp, state, 'regroup', null))) return true;
      ev('doorwayRecovery', { opId: op.id, targetId: known.id, action: 'wait' });
      return true;
    }

    function opMove(op, round) {
      /* 封存、拖救与包扎期间保持当前行动。 */
      if (op.busy === 'contain' || (RT_MODE && op.busy === 'rescue')) return;
      /* 换弹中不发起新位移：1.1 秒里站着补弹，已经发出的路线仍然走完
         （强行打断会让队员停在开阔地） */
      if (op.reloadT > 0) return;
      /* v3.5.1：撤退优先于「还在走当前路径」。旧版这里直接 return，
         队员挂在一��被敌人顶住、永远走不完的推进路线上时，撤退指令
         根本进不去（route 非空 → 每拍 return），行动永远不结算。 */
      if (RT_MODE && op.route) {
        if (!op.dragging && op.entered && op.status === 'ok' && !op.outside &&
            (op.routeReason === 'advance' || op.routeReason === 'safeRoute' ||
             op.routeReason === 'retreat' || op.routeReason === 'los' || op.routeReason === 'push' ||
             op.routeReason === 'objectiveSearch')) {
          var routeSpace = spOf(op);
          if (takeEmergencyCover(op, currentFireTarget(op, routeSpace), routeSpace)) return;
          /* 已经有可用射界就继续接敌。否则只替换普通战斗路线，保留任务路线。 */
          if (!rtCmd.retreat && rtOpCanPauseRoute(op) && rtRecoverContactLane(op, routeSpace)) return;
        }
        if (op.routeReason === 'objectiveSearch' && op.contactId && op.bodyT > 2) rtClearRetreatRoute(op);
        /* 拖着伤员时不能为了撤退把拖救路线丢掉，否则两个人都卡在原地 */
        if (op.dragging) return;
        if (rtCmd.retreat && op.routeReason !== 'retreat' && op.routeReason !== 'takeCover') {
          op.route = null;
          op.routeIdx = 0;
          op.moveT = 0;
          op.bodyT = 0;
          op.stuckT = 0;
        } else if (op.route) {
          return;
        }
      }
      if (op.status !== 'ok' || !op.entered || op.outside) return;
      var sp = spOf(op);
      var foe = RT_MODE ? currentFireTarget(op, sp) : nearestEnemyOf(op);
      if (RT_MODE) {
        op.boundCoverId = null;
        op.boundFoeId = null;
        if (takeEmergencyCover(op, foe, sp)) return;
      }
      if (rtCmd.retreat) { rtRetreatMove(op); return; }
      if (RT_MODE && !rtCoverCanLeave(op, false)) return;
      if (RT_MODE && !guardUrgent() && !(taskDeadline(foe) && rtEscapeSec !== null && rtEscapeSec <= 10)) {
        if (recoverDoorway(op, foe, sp, round)) {
          op.stairTarget = null;
          if (!op.route) op.moved = false;
          return;
        }
      }
      if (RESCUE_OBJECTIVE) {
        if (!foe || foe.stun > 0) { rescueObjectiveMove(op); return; }
      } else if (RT_MODE && !foe) foe = searchContact(op);
      if (!foe) op.coverAdvance = null;

      /* 多层跨层：本层无索敌目标且任务指向其他层 → 走楼梯逐层推进。
         stairTarget 必须是相邻层（下一跳）：楼梯竖井只连通相邻层，
         写隔层目标会被 rtTickStairs 校验作废，导致永远卡在楼梯格。 */
      if (!foe && MULTI) {
        var tf = crossFloorOf(op);
        if (tf !== null && tf !== op.floor) {
          var stair = stairToward(op, tf);
          if (stair) {
            var nextHop = tf > op.floor ? op.floor + 1 : op.floor - 1;
            if (inStairCell(sp, op, nextHop)) {
              if (rtCoverCanLeave(op, true)) op.stairTarget = nextHop; /* 已在正确楼梯格内：等待穿越计时 */
              return;
            }
            var scx = stair.x + stair.w / 2, scy = stair.y + stair.h / 2;
            if (TAC.dist(op.x, op.y, scx, scy) > 1.4) {
              var spath = sp.findPath(op.x, op.y, scx, scy);
              if (spath && emitMove(op, 'op', spath, 'stair', 15)) {
                op.stairTarget = nextHop;
                return;
              }
              return; /* 楼梯不可达：本拍待机 */
            }
            if (rtCoverCanLeave(op, true)) op.stairTarget = nextHop; /* 贴着楼梯边缘：下一拍进格后穿越 */
            return;
          }
        }
        /* 本层无敌且无跨层目标：保持警戒（不动） */
        return;
      }
      if (!foe) return;
      op.stairTarget = null; /* 重新接敌：放弃当前跨层意图 */

      var opGroup = operators.filter(function (o) {
        return o.entryId === op.entryId && o.status === 'ok' && o.entered && !o.outside;
      });
      var opIdx = opGroup.indexOf(op);
      if (opIdx < 0) opIdx = 0;

      if (!RT_MODE && rescueStep(op)) return;

      if (RT_MODE && !foe.search && !guardUrgent() &&
          !(taskDeadline(foe) && rtEscapeSec !== null && rtEscapeSec <= 10) &&
          foe.stun <= 0 && (foe.suppressed || 0) < 0.75) {
        var coverMate = readyCoverMate(op, foe, sp);
        var opCovered = sp.coverAt(op.x, op.y, foe.x, foe.y) >= 0.35;
        var opCanFire = !!currentFireTarget(op, sp, true);
        if (!opCanFire && findClearLane(op, foe, sp)) return;
        var shot = op.roundsInMag > 0 && currentFireTarget(op, sp, true, function (e) {
          var chance = opFireChance(op, e, sp, round, false, false, false);
          return (rtOpInFiringCover(op, e, sp) && chance >= GOOD_OP_SHOT) ||
            (chance >= 0.85 && op.fireCd <= 0.2 && (op.suppressed || 0) < 0.35);
        });
        if (shot) {
          op.moved = false;
          return;
        }
        if (rtCmd.posture === 'cautious' && opCovered && opCanFire && (op.suppressed || 0) >= 0.35) return;
        /* 开火中的人守住射击位。另一个人有下一个落脚点时才换位。 */
        if (coverMate && (!opCovered || !opCanFire || (op.suppressed || 0) < 0.4) &&
            tryCoveredMove(op, foe, sp, { maxTravel: 12, corner: false, cover: coverMate })) return;
        /* 没有掩护时只考虑短距离、受遮挡的迂回或就近自保。 */
        var weakShot = op.roundsInMag > 0 && opFireChance(op, foe, sp, round, false, false, false) < 0.20;
        if ((!opCanFire || weakShot) &&
            tryCoveredMove(op, foe, sp, { maxTravel: 11, corner: true, exposure: 3.2 })) return;
        op.moved = false;
        return;
      }

      /* 收尾追猎（步骤 6）：残敌 ≤3 或时间过半时直接压向最近的活跃残敌，
         不再挑掩体点。残敌躲进角落/掩体后时，原来的「选点—推进」会在
         5~6 单位外反复挑同一个点，把对局拖到超时（占全部超时局六成）。 */
      var huntMode = (rtElapsed > rtTimeLimit * 0.55) || activeEnemies().length <= 3;
      if (!RESCUE_OBJECTIVE && huntMode && foe) {
        var aim = spreadAim(op, opIdx, foe, sp);
        var hpath = sp.findPath(op.x, op.y, aim.x, aim.y);
        if (hpath && hpath.length) {
          var hcut = (aim === foe && hpath.length > 2)
            ? hpath.slice(0, hpath.length - 1) : hpath;
          if (emitMove(op, 'op', hcut, 'push', 16)) {
            op.facing = Math.atan2(foe.y - op.y, foe.x - op.x);
            op.inCover = sp.coverAt(op.x, op.y, foe.x, foe.y);
            tacStats.hunt = (tacStats.hunt || 0) + 1;
            return;
          }
        }
      }

      var group = operators.filter(function (o) {
        return o.entryId === op.entryId && o.status === 'ok' && o.entered && !o.outside;
      });
      var idx = group.indexOf(op);
      /* 「能接敌」口径与开火口径一致：几何视线 + 视野带内。
         否则会出现 op 站在 24+ 距离「看得见但打不着」的对峙僵局。 */
      var hasLos = !foe.search && canSeeTarget(op, foe, sp);
      if (op.coverAdvance && (!hasLos || op.coverAdvance.foe !== foe.id ||
          op.coverAdvance.floor !== op.floor ||
          TAC.dist(op.x, op.y, op.coverAdvance.to.x, op.coverAdvance.to.y) > 1.2)) op.coverAdvance = null;
      var slot = idx < 0 ? 0 : idx;

      /* 谨慎姿态：已经有射界就守住掩体，不主动换位（没射界时仍会推进）。
         仅实时制生效——回合制回归（tactics-test）仍按原交替跃进口径跑。 */
      if (RT_MODE && rtCmd.posture === 'cautious' && hasLos) return;

      /* 已经趴在好掩体后、还打得到人：这一拍别换点。
         旧版每拍在几个同分点之间反复挑，画面上就是原地蹭来蹭去。 */
      if (RT_MODE && hasLos && rtCmd.posture !== 'assault') {
        var coverNow = sp.coverAt(op.x, op.y, foe.x, foe.y);
        op.inCover = coverNow;
        if (coverNow >= 0.45 && TAC.dist(op.x, op.y, foe.x, foe.y) > 5 && rng() < 0.6) {
          op.moved = false;
          return;
        }
      }

      /* 真交替跃进：一组移动，另一组原地掩护并提供压制。
         移动组全体失去射界时，掩护组必须接手，否则全队会一起僵住。
         残敌只剩一两个时全员压上，不再留人看侧翼。 */
      var mopUp = activeEnemies().length <= 2 || (RT_MODE && rtCmd.posture === 'assault');
      /* 人质看护倒计时紧迫时全员压上，交替跃进只会让看护多活一回合 */
      var guardRush = guardUrgent();
      if (!mopUp && !guardRush) {
        var moveParity = (RT_MODE ? rtBeat : round) % 2;
        if (slot % 2 !== moveParity) {
          var matesCanSee = false;
          var moversAdvancing = false;
          for (var gi = 0; gi < group.length; gi++) {
            if (RT_MODE ? gi % 2 !== moveParity : gi % 2 === moveParity) continue;
            if (MULTI && group[gi].floor !== foe.floor) continue;
            if (RT_MODE) {
              var mover = group[gi];
              if (!mover.route || mover.busy || mover.reloadT > 0 || mover.contactId ||
                  !canSeeTarget(mover, foe, sp)) continue;
            } else if (!sp.sight(group[gi].x, group[gi].y, foe.x, foe.y)) continue;
            matesCanSee = true;
            /* 移动组已经贴到近处就不必再压枪，否则全队会白待一回合 */
            if (TAC.dist(group[gi].x, group[gi].y, foe.x, foe.y) > 9) moversAdvancing = true;
          }
          if (matesCanSee && moversAdvancing && hasLos && (!RT_MODE || op.roundsInMag > 0)) {
            op.boundRole = 'cover';
            op.moved = false;
            tacStats.cover += 1;
            return;
          }
        }
        op.boundRole = 'move';
      } else {
        op.boundRole = 'move';
      }

      /* 没有射界时先朝目标推进到能看见的距离，别在原地挑掩体点。
         多层大房间不冲脸：推进到视野带内（VISION−8）再找掩体位，
         否则孤身突进会被同层守军围殴。 */
      if (!hasLos) {
        var gap = TAC.dist(op.x, op.y, foe.x, foe.y);
        if (gap > 2.4) {
          /* 沿「到目标的真实可走路径」推进，而不是朝目标做直线插值：
             插值点经常正好落在掩体/隔断里，nearestFree 把它吸附回脚下，
             路径长度 <0.6 被 emitMove 判无效——四人就停在 6 单位外
             与掩体后的残敌永久对峙（实测占超时局三成）。
             每拍最多推进 9 单位，接近到 2.2 单位内，逼出近距射界。
             v3.2：目标点按组内序号横向错位——四人不再沿同一条路径
             鱼贯推进（旧版全队 A* 终点重合，后三人身体与前人重叠）。 */
          var aimLos = spreadAim(op, opIdx, foe, sp);
          var full = sp.findPath(op.x, op.y, aimLos.x, aimLos.y);
          if (full && full.length) {
            var want = Math.min(gap - 2.2, RTC.VISION - 8, 9);
            if (want < 2.0) want = 2.0;
            var acc = 0, cut = [{ x: op.x, y: op.y }];
            for (var pi = 0; pi < full.length; pi++) {
              acc += TAC.dist(cut[cut.length - 1].x, cut[cut.length - 1].y, full[pi].x, full[pi].y);
              cut.push(full[pi]);
              if (acc >= want) break;
            }
            if (cut.length > 1 && emitMove(op, 'op', cut.slice(1), 'los', 15)) {
              op.facing = Math.atan2(foe.y - op.y, foe.x - op.x);
              op.inCover = sp.coverAt(op.x, op.y, foe.x, foe.y);
              tacStats.flank = (tacStats.flank || 0) + 1;
              return;
            }
          }
        }
      }

      var coverMove = RT_MODE && hasLos && !guardRush ? { foe: foe } : null;
      var spot = pickSpot(op, foe, hasLos ? { radius: 24, ideal: 11, coverMove: coverMove } : { radius: 30, ideal: 9 });
      if (!spot) spot = approachSpot(op, foe);
      if (!spot) return;
      var d = TAC.dist(op.x, op.y, spot.x, spot.y);
      if (hasLos && d < 2.4) {
        if (coverMove && coverMove.key) spotClaims[coverMove.key] = op.id;
        op.moved = false;
        return;
      }
      /* 目标点几乎在脚下：不要发 0.6 的碎步，否则每拍复选同一点形成原地挪动 */
      if (!hasLos && d < 1.2) { op.moved = false; return; }

      var path = sp.findPath(op.x, op.y, spot.x, spot.y);
      var moved = path && emitMove(op, 'op', path, hasLos ? 'advance' : 'los', 15, coverMove);
      /* 仅真正否决的折返不占用候选掩体；其余情况保留旧版占点语义。 */
      if (coverMove && coverMove.key && !coverMove.held) spotClaims[coverMove.key] = op.id;
      if (!path) return;
      if (moved) {
        tacStats.move += 1;
        op.facing = Math.atan2(foe.y - op.y, foe.x - op.x);
        op.inCover = sp.coverAt(op.x, op.y, foe.x, foe.y);
      }
    }

    /* 实时撤步以决策时看见的威胁为基准，允许短暂断开射界的只有溃退。 */
    function retreatGain(en, foe, minGain) {
      var sp = spOf(en);
      var distance = TAC.dist(en.x, en.y, foe.x, foe.y);
      var cover = sp.coverAt(en.x, en.y, foe.x, foe.y);
      return function (end) {
        return TAC.dist(end.x, end.y, foe.x, foe.y) >= distance + minGain &&
          sp.coverAt(end.x, end.y, foe.x, foe.y) >= cover - 0.1;
      };
    }

    /* 敌人移动按紧迫程度处理，残敌压上留在常规决策之后。 */
    function routSpot(en, foe, useful) {
      var best = null, bestScore = -1e9;
      var spots = coverSpots(en);
      var sp = spOf(en);
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        var dFoe = TAC.dist(s.x, s.y, foe.x, foe.y);
        if (dFoe < 14 || dFoe > 40) continue;
        if (TAC.dist(en.x, en.y, s.x, s.y) > 14) continue;
        if (useful && !useful(s)) continue;
        if (!sp.walkable(en.x, en.y, s.x, s.y)) continue;
        var cover = sp.coverAt(s.x, s.y, foe.x, foe.y);
        var score = cover * 2.6 + dFoe * 0.09 + rng() * 0.6;
        if (score > bestScore) { bestScore = score; best = s; }
      }
      return best;
    }

    function rallySpot(en, foe) {
      var best = null, bestScore = -1e9;
      var spots = coverSpots(en);
      var sp = spOf(en);
      var cx = foe.x, cy = foe.y;
      var startDist = RT_MODE ? TAC.dist(en.x, en.y, cx, cy) : 0;
      if (!RT_MODE) {
        var foes = operators.filter(function (o) {
          return o.status === 'ok' && o.entered && !o.outside && (!MULTI || o.floor === en.floor);
        });
        if (!foes.length) return null;
        cx = 0; cy = 0;
        foes.forEach(function (o) { cx += o.x; cy += o.y; });
        cx /= foes.length; cy /= foes.length;
      }
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        var dCenter = TAC.dist(s.x, s.y, cx, cy);
        if (dCenter < 7 || dCenter > 20) continue;
        if (TAC.dist(en.x, en.y, s.x, s.y) > 20) continue;
        if (!sp.walkable(en.x, en.y, s.x, s.y)) continue;
        if (RT_MODE && (dCenter > startDist - 2 || !sp.sight(s.x, s.y, cx, cy))) continue;
        var cover = sp.coverAt(s.x, s.y, cx, cy);
        var score = cover * 2.2 - Math.abs(dCenter - 12) * 0.16 + rng() * 0.5;
        if (RT_MODE) score += enemyCrowd(en, s);
        if (score > bestScore) { bestScore = score; best = s; }
      }
      return best;
    }

    /* 敌人之间也会抢掩体：挤在一起等于给对面送一串 */
    function enemyCrowd(en, spot) {
      var pen = 0;
      enemies.forEach(function (o) {
        if (o === en || o.status !== 'active' || o.hp <= 0) return;
        if (MULTI && o.floor !== en.floor) return;
        var d = TAC.dist(o.x, o.y, spot.x, spot.y);
        if (d < 3.6) pen -= 1.4;
        else if (d < 5.6) pen -= 0.5;
      });
      return pen;
    }

    /* One mover per floor, supported by a stationary enemy that recently fired at
       this same contact. Keep the covering lane clear along the accepted route. */
    function enemyCovering(mate, foe) {
      return mate.status === 'active' && mate.hp > 0 && !mate.hidden && !mate.stun && !mate.hesitated &&
        !mate.route && mate.stairTarget == null && (mate.suppressed || 0) <= 0.6 &&
        mate.coverShotId === foe.id && mate.coverShotFloor === fIdxOf(mate) &&
        rtElapsed - mate.coverShotAt <= 3.4 && canSense(mate, foe);
    }

    function enemyFlankPath(en, foe, front, path) {
      var sp = spOf(en);
      var end = path[path.length - 1];
      var frontAngle = Math.atan2(front.y - foe.y, front.x - foe.x);
      var startAngle = Math.atan2(en.y - foe.y, en.x - foe.x);
      var endAngle = Math.atan2(end.y - foe.y, end.x - foe.x);
      var endGap = Math.abs(TAC.normAngle(endAngle - frontAngle));
      if (endGap < 1.13 || endGap < Math.abs(TAC.normAngle(startAngle - frontAngle)) + 0.45 ||
          TAC.dist(end.x, end.y, foe.x, foe.y) < 3 || !sp.sight(end.x, end.y, foe.x, foe.y)) return false;
      var len = pathLength(en, path);
      if (len > 19 || len < 3) return false;
      var sx = en.x, sy = en.y, travelled = 0;
      for (var i = 0; i < path.length; i++) {
        var dx = path[i].x - sx, dy = path[i].y - sy;
        var span = TAC.dist(sx, sy, path[i].x, path[i].y);
        var samples = Math.max(1, Math.ceil(span / 0.8));
        for (var j = 1; j <= samples; j++) {
          var k = j / samples, x = sx + dx * k, y = sy + dy * k;
          if (TAC.dist(x, y, foe.x, foe.y) < 2.8 || TAC.dist(x, y, front.x, front.y) < 2.5) return false;
          if (travelled + span * k < 2.8) continue;
          var rx = x - foe.x, ry = y - foe.y;
          var along = rx * Math.cos(frontAngle) + ry * Math.sin(frontAngle);
          var across = Math.abs(ry * Math.cos(frontAngle) - rx * Math.sin(frontAngle));
          if (along > 0 && across < 2.4) return false;
        }
        travelled += span;
        sx = path[i].x; sy = path[i].y;
      }
      return true;
    }

    function enemyTryFlank(en, foe) {
      aiDbg.flankTry++;
      var front = null, frontD = 13;
      for (var i = 0; i < enemies.length; i++) {
        var mate = enemies[i];
        if (mate === en || fIdxOf(mate) !== fIdxOf(en)) continue;
        if (isFlanking(mate) && mate.status === 'active' && mate.hp > 0) return false;
        if (!enemyCovering(mate, foe)) continue;
        var d = TAC.dist(mate.x, mate.y, foe.x, foe.y);
        if (d < frontD) { front = mate; frontD = d; }
      }
      if (!front) { aiDbg.noFront++; return false; }
      var scaleGate = rtEnemyTotal <= 3 ? 0.5 : 1;
      if (rng() >= aiCfg.flankGate * scaleGate) return false;
      var base = Math.atan2(front.y - foe.y, front.x - foe.x);
      var side = enemies.indexOf(en) % 2 ? 1 : -1;
      var angle = 1.2 + rng() * 0.32;
      var angles = [base + side * angle, base - side * angle];
      var radius = 5 + rng() * 1.8;
      var sp = spOf(en);
      for (var j = 0; j < angles.length; j++) {
        var x = foe.x + Math.cos(angles[j]) * radius;
        var y = foe.y + Math.sin(angles[j]) * radius;
        var spot = sp.nearestFree(x, y);
        if (!spot) { aiDbg.noFree++; continue; }
        if (TAC.dist(spot.x, spot.y, x, y) > 3) { aiDbg.offSpot++; continue; }
        var path = sp.findPath(en.x, en.y, spot.x, spot.y);
        if (!path || !path.length) { aiDbg.noPath++; continue; }
        if (!emitMove(en, 'enemy', path, 'flank', 14, null, function (_end, accepted) {
          return enemyFlankPath(en, foe, front, accepted);
        })) continue;
        aiDbg.flankSend++;
        en.flankAt = rtElapsed;
        en.flankTarget = foe.id;
        en.flankSupport = front.id;
        en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
        say('flank', {
          x: foe.x, y: foe.y, floor: foe.floor,
          still: function () { return en.status === 'active' && en.hp > 0 && isFlanking(en); }
        });
        return true;
      }
      return false;
    }

    function enemyCheckFlank(en) {
      if (!isFlanking(en)) return;
      var front = enemies.find(function (e) { return e.id === en.flankSupport; });
      var foe = operators.find(function (o) { return o.id === en.flankTarget; });
      if (front && foe && fIdxOf(en) === fIdxOf(front) && enemyCovering(front, foe)) return;
      en.route = null;
      en.routeIdx = 0;
      en.moveT = 0;
    }

    /* v3.7.0 后撤点：远程兵种被贴脸时往后退，而不是站着挨打。
       先找「更远、有视线、有掩体」的现成点；找不到就沿远离方向退一步。 */
    function backingSpot(en, foe, want, useful) {
      var sp = spOf(en);
      var cur = TAC.dist(en.x, en.y, foe.x, foe.y);
      var spots = coverSpots(en);
      var best = null, bestScore = -1e9;
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        if (TAC.dist(en.x, en.y, s.x, s.y) > 8) continue;
        var dFoe = TAC.dist(s.x, s.y, foe.x, foe.y);
        if (dFoe <= cur + 1 || dFoe > want + 6) continue;
        if (!sp.walkable(en.x, en.y, s.x, s.y)) continue;
        if (!sp.sight(s.x, s.y, foe.x, foe.y)) continue;
        if (useful && !useful(s)) continue;
        var score = sp.coverAt(s.x, s.y, foe.x, foe.y) * 2.2 + dFoe * 0.12 + rng() * 0.4;
        if (score > bestScore) { bestScore = score; best = s; }
      }
      if (best) return best;
      var dx = en.x - foe.x, dy = en.y - foe.y;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var tx = en.x + (dx / d) * 3.2;
      var ty = en.y + (dy / d) * 3.2;
      var free = sp.nearestFree ? sp.nearestFree(tx, ty) : null;
      if (free && TAC.dist(free.x, free.y, foe.x, foe.y) > cur + 0.8 && (!useful || useful(free))) return free;
      return null;
    }

    function enemyPositionGain(en, foe, coverOnly) {
      var sp = spOf(en);
      var pref = roleProfile(en).pref;
      var fit = Math.abs(TAC.dist(en.x, en.y, foe.x, foe.y) - pref);
      var cover = sp.coverAt(en.x, en.y, foe.x, foe.y);
      return function (end) {
        if (!sp.sight(end.x, end.y, foe.x, foe.y)) return false;
        var deltaCover = sp.coverAt(end.x, end.y, foe.x, foe.y) - cover;
        if (coverOnly) return deltaCover >= 0.08;
        var fitGain = fit - Math.abs(TAC.dist(end.x, end.y, foe.x, foe.y) - pref);
        return deltaCover >= -0.05 && deltaCover * 2.8 + fitGain * 0.05 >= 0.12;
      };
    }

    function enemySpot(en, foe, useful) {
      var best = null, bestScore = -1e9;
      var spots = coverSpots(en);
      var sp = spOf(en);
      var prof = roleProfile(en);
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        var d = TAC.dist(en.x, en.y, s.x, s.y);
        if (d < 1.8 || d > 9) continue;
        var dFoe = TAC.dist(s.x, s.y, foe.x, foe.y);
        /* 偏好距离随兵种变：冲锋手敢站到 3.5，压制手要拉到 14。
           以前所有兵种共用 5.5~26，于是全挤在同一个距离上排队对射。 */
        if (dFoe < Math.max(3.5, prof.pref - prof.band - 3) || dFoe > 26) continue;
        if (!sp.walkable(en.x, en.y, s.x, s.y)) continue;
        if (!sp.sight(s.x, s.y, foe.x, foe.y)) continue;
        var cover = sp.coverAt(s.x, s.y, foe.x, foe.y);
        if (useful && !useful(s)) continue;
        var score = cover * 2.8 - Math.abs(dFoe - prof.pref) * 0.05 + enemyCrowd(en, s) + rng() * 0.7;
        if (score > bestScore) { bestScore = score; best = s; }
      }
      return best;
    }

    /* 压上不是冲脸：找下一个「更近、但仍有掩体」的射击位 */
    function advanceSpot(en, foe) {
      var best = null, bestScore = -1e9;
      var spots = coverSpots(en);
      var sp = spOf(en);
      var cur = TAC.dist(en.x, en.y, foe.x, foe.y);
      var want = roleProfile(en).pref;
      var floorD = Math.max(3, want - 4);
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        var d = TAC.dist(en.x, en.y, s.x, s.y);
        if (d < 2 || d > 13) continue;
        var dFoe = TAC.dist(s.x, s.y, foe.x, foe.y);
        if (dFoe >= cur || dFoe < floorD) continue;
        if (!sp.walkable(en.x, en.y, s.x, s.y)) continue;
        if (!sp.sight(s.x, s.y, foe.x, foe.y)) continue;
        var cover = sp.coverAt(s.x, s.y, foe.x, foe.y);
        var score = cover * 2.4 - Math.abs(dFoe - want) * 0.12 + enemyCrowd(en, s) + rng() * 0.5;
        if (score > bestScore) { bestScore = score; best = s; }
      }
      if (best) return best;
      if (cur <= Math.max(3.5, want + 1.5)) return null;
      var k = (cur - 6.5) / cur;
      if (k < 0.3) k = 0.3;
      return sp.nearestFree(en.x + (foe.x - en.x) * k, en.y + (foe.y - en.y) * k);
    }

    function enemyInStair(stair, point) {
      var pad = 1.6;
      return point.x > stair.x - pad && point.x < stair.x + stair.w + pad &&
        point.y > stair.y - pad && point.y < stair.y + stair.h + pad;
    }

    function enemyUseStair(en, stair, to, reason) {
      var sp = spOf(en);
      if (sp.stairs.indexOf(stair) < 0 || stair.toFloors.indexOf(to) < 0) return false;
      if (!enemyInStair(stair, en)) {
        var path = sp.findPath(en.x, en.y, stair.x + stair.w / 2, stair.y + stair.h / 2);
        if (!emitMove(en, 'enemy', path, reason, 14, null, function (end) {
          return enemyInStair(stair, end);
        })) return false;
      }
      en.stairTarget = to;
      en.stairOrder = { stair: stair, from: fIdxOf(en), reason: reason };
      return true;
    }

    function enemyTickStairs(en, dt) {
      var order = en.stairOrder;
      if (!order) return;
      if (en.status !== 'active' || en.hp <= 0 || en.stun > 0 || en.hesitated) return;
      var evidence = en.sense && en.sense.stair;
      if (en.stairTarget == null || (order.reason === 'stair' &&
          (!evidence || evidence.stair !== order.stair || rtElapsed - evidence.at > SENSE.STAIR_TTL))) {
        if (en.route && en.routeReason === order.reason) en.route = null;
        en.stairTarget = null;
        en.stairT = 0;
        en.stairOrder = null;
        return;
      }
      if (en.route) return;
      if (!enemyInStair(order.stair, en)) {
        en.stairTarget = null;
        en.stairT = 0;
        en.stairOrder = null;
        return;
      }
      rtTickStairs(en, dt, order.stair);
      if (en.stairTarget != null) return;
      en.stairOrder = null;
      if (fIdxOf(en) === order.from) return;
      var trail = en.stairTrail || (en.stairTrail = []);
      var last = trail[trail.length - 1];
      if (last && last.from === fIdxOf(en) && last.to === order.from) trail.pop();
      else trail.push({ from: order.from, to: fIdxOf(en), stair: order.stair });
      if (order.reason === 'stair') {
        en.sense.stair = null;
        en.sense.known = null;
        en.searchUntil = rtElapsed + SENSE.SCAN_SEC;
      }
    }

    function enemySearchOrReturn(en, sp) {
      var s = senseInit(en);
      if (s.stair && en.behavior !== 'guard') {
        var clue = s.stair;
        if (clue.from === fIdxOf(en) && rtElapsed - clue.at <= SENSE.STAIR_TTL &&
            enemyUseStair(en, clue.stair, clue.to, 'stair')) return true;
        s.stair = null;
      }
      var known = en.behavior === 'guard' ? null : knownContact(s, en);
      if (known) {
        if (TAC.dist(en.x, en.y, known.x, known.y) > 2.4) {
          var path = sp.findPath(en.x, en.y, known.x, known.y);
          if (emitMove(en, 'enemy', path, 'alert', 14, null, function (end) {
            return TAC.dist(end.x, end.y, known.x, known.y) <= 2.4;
          })) {
            en.searchRoute = en.route;
            return true;
          }
        }
        s.known = null;
        en.searchUntil = rtElapsed + SENSE.SCAN_SEC;
      }
      if (en.searchUntil > rtElapsed) {
        en.facing = (en.faceShow == null ? en.facing : en.faceShow) + Math.PI * 0.65;
        return true;
      }
      if (!en.returnToPost) return false;
      if (en.homeFloor !== fIdxOf(en)) {
        var trail = en.stairTrail || [];
        var back = trail[trail.length - 1];
        var stairs = (sp.stairs || []).filter(function (stair) {
          return back && back.to === fIdxOf(en) && stair.toFloors.indexOf(back.from) >= 0 &&
            (back.stair.linkId != null ? stair.linkId === back.stair.linkId :
              stair.x === back.stair.x && stair.y === back.stair.y);
        });
        if (stairs.length) enemyUseStair(en, stairs[0], back.from, 'returnPost');
        return true;
      }
      var home = sp.nearestFree(en.homeX, en.homeY);
      if (!home || TAC.dist(en.x, en.y, home.x, home.y) <= 2.4) {
        en.returnToPost = false;
        return false;
      }
      var route = sp.findPath(en.x, en.y, home.x, home.y);
      emitMove(en, 'enemy', route, 'returnPost', 13, null, function (end) {
        return TAC.dist(end.x, end.y, home.x, home.y) <= 2.4;
      });
      return true;
    }

    function enemyStep(en, round) {
      if (en.status !== 'active' || en.hp <= 0 || en.stun > 0 || en.hesitated || (RT_MODE && en.hidden)) return;
      if (RT_MODE && en.stairT > 0) return;
      var foe = RT_MODE ? senseBeat(en) : nearestFoeOf(en);
      var sp = spOf(en);
      if (RT_MODE) {
        if (foe && en.route && (en.searchRoute === en.route || en.routeReason === 'stair' ||
            en.routeReason === 'returnPost' || en.routeReason === 'patrol')) {
          en.route = null;
          en.stairTarget = null;
          en.stairOrder = null;
        }
        if (en.route || en.stairTarget != null) return;
        if (!foe && (!en.ambush || en.returnToPost) && enemySearchOrReturn(en, sp)) return;
        if (!foe && (en.ambush || en.behavior === 'guard')) return;
      }

      /* 多层布防「巡逻」：本层无目标时沿路径点循环（RT 专用） */
      if (RT_MODE && MULTI && !foe && en.patrol && en.patrol.length && en.behavior !== 'guard') {
        var tgt = en.patrol[en.patrolIdx % en.patrol.length];
        var pd = TAC.dist(en.x, en.y, tgt.x, tgt.y);
        if (pd < 1.5) {
          en.patrolIdx = (en.patrolIdx + 1) % en.patrol.length;
        } else {
          var pPath = sp.findPath(en.x, en.y, tgt.x, tgt.y);
          if (pPath && emitMove(en, 'enemy', pPath, 'patrol', 13)) return;
        }
        return;
      }

      if (round === 1) {
        /* 破门瞬间：先转向，人被声音钉在原地——但会本能地往最近掩体缩。
           看护不挪：他的任务是盯住人质，离开半步就是失职。 */
        if (!foe) return;
        en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
        if (en.behavior !== 'guard' && rng() < 0.55) {
          var openingGain = RT_MODE ? enemyPositionGain(en, foe, false) : null;
          var a0 = enemySpot(en, foe, openingGain);
          if (!a0) {
            a0 = advanceSpot(en, foe);
            openingGain = null;
          }
          if (a0) {
            var p0 = sp.findPath(en.x, en.y, a0.x, a0.y);
            if (p0 && emitMove(en, 'enemy', p0, 'alert', 14, null, openingGain)) return;
          }
        }
        return;
      }
      /* 看护只在还有同伴时钉在人质旁；只剩他一个就会提枪迎上来 */
      if (en.behavior === 'guard' && activeEnemies().length > 1) return;
      if (!foe) return;

      var fanatic = en.traits && (en.traits.indexOf('fanatic') >= 0 || en.traits.indexOf('armor') >= 0);
      var hpRatio = en.hp / (en.hpMax || en.hp || 1);
      var distFoe = TAC.dist(en.x, en.y, foe.x, foe.y);
      var coverNow = sp.coverAt(en.x, en.y, foe.x, foe.y);
      var bomber = RT_MODE && roleOf(en) === 'bomber';

      /* 1. 溃退：按血量比例，不是绝对血量。血量模式下敌人有 9–14 点，
         旧条件 hp <= 1 永远不会成立，溃退等于没写。
         阈值取 0.38：一枪 3–4 点，从 40% 血再挨一枪就会跳过溃退窗口。 */
      /* 收容失效档的守军略更不肯走（溃散概率 ×0.75）。
         试过「绝不溃退」，收容档胜率直接掉到 32%，太硬——那是数值蛮力，
         不是「更成建制」。真正拉开档位的是双人包抄的几何，不是不让跑。 */
      var routP = 0.55 * (aiCfg.pincer ? 0.88 : 1);
      if (!fanatic && !bomber && hpRatio <= 0.38 && (en.routs || 0) < 2 && rng() < routP) {
        var routGain = RT_MODE ? retreatGain(en, foe, 2) : null;
        var back = routSpot(en, foe, routGain);
        if (back) {
          var rp = sp.findPath(en.x, en.y, back.x, back.y);
          if (rp && emitMove(en, 'enemy', rp, 'rout', 17, null, routGain)) {
            en.routed = true;
            en.routs = (en.routs || 0) + 1;
            en.facing = Math.atan2(en.y - foe.y, en.x - foe.x);
            return;
          }
        }
      }

      /* 暴露且受到压制时，先尝试能继续交火的掩体。回合制保留原顺序。 */
      var underFire = (en.suppressed || 0) > 0.6 && coverNow < 0.08;
      if (RT_MODE && underFire && !bomber) {
        var breakGain = enemyPositionGain(en, foe, true);
        var safer = enemySpot(en, foe, breakGain);
        if (safer) {
          var saferPath = sp.findPath(en.x, en.y, safer.x, safer.y);
          if (saferPath && emitMove(en, 'enemy', saferPath, 'break', 15, null, breakGain)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      /* Stay in the covering position while a teammate uses the flank. */
      if (RT_MODE) {
        var flanker = enemies.find(function (mate) {
          return isFlanking(mate) && mate.status === 'active' && mate.hp > 0 && mate.flankSupport === en.id;
        });
        var coverFoe = flanker && operators.find(function (o) { return o.id === flanker.flankTarget; });
        if (coverFoe && enemyCovering(en, coverFoe)) {
          en.facing = Math.atan2(coverFoe.y - en.y, coverFoe.x - en.x);
          return;
        }
      }

      /* 2. 增援：按实际距离判定。生成时的 depth 带不会随移动更新，
         用它当条件会把「已经压到近处的人」误判成后排。
         概率与放宽回合数按难度取（步骤 6）：高压/收容失效的敌人更早合围。 */
      var reinChance = diff.reinforce == null ? 0.7 : diff.reinforce;
      var reinRound = diff.reinforceRound || 5;
      if ((!RT_MODE || (!underFire && roleProfile(en).pref > 6)) &&
          distFoe > 15 && (en.reinforced || 0) < 2 && round <= reinRound && rng() < reinChance) {
        var rally = rallySpot(en, foe);
        if (rally) {
          var rp2 = sp.findPath(en.x, en.y, rally.x, rally.y);
          var rallyGain = RT_MODE ? function (end) {
            var d = TAC.dist(end.x, end.y, foe.x, foe.y);
            return d >= 7 && d <= Math.min(20, distFoe - 2) && sp.sight(end.x, end.y, foe.x, foe.y);
          } : null;
          if (rp2 && emitMove(en, 'enemy', rp2, 'reinforce', 14, null, rallyGain)) {
            en.reinforced = (en.reinforced || 0) + 1;
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      /* 3. 脱离压制：趴在坏掩体后面会被打死，先换个能抬头的地方 */
      if (!RT_MODE && underFire && rng() < 0.6) {
        var brk = enemySpot(en, foe);
        if (brk) {
          var bp = sp.findPath(en.x, en.y, brk.x, brk.y);
          if (bp && emitMove(en, 'enemy', bp, 'break', 15)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      /* v3.7.0 兵种站位：远程兵被贴脸要退，冲锋兵够不着要进。
         没有这两条，四种兵最终都会被队员压到 4~8 距离挤成一团，
         偏好距离写在表里也看不出来。 */
      var profStep = roleProfile(en);
      if (profStep.pref >= 10 && distFoe < profStep.pref - profStep.band &&
          (!RT_MODE || (!fanatic && (en.backsteps || 0) < 2)) && rng() < 0.62) {
        var moreRoom = RT_MODE ? retreatGain(en, foe, 1) : null;
        var backGain = moreRoom ? function (end) {
          return moreRoom(end) && sp.sight(end.x, end.y, foe.x, foe.y);
        } : null;
        var bk = backingSpot(en, foe, profStep.pref, backGain);
        if (bk) {
          var bkp = sp.findPath(en.x, en.y, bk.x, bk.y);
          if (bkp && emitMove(en, 'enemy', bkp, 'reposition', 15, null, backGain)) {
            if (RT_MODE) en.backsteps = (en.backsteps || 0) + 1;
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }
      if (profStep.pref <= 6 && distFoe > profStep.pref + 4 && rng() < 0.5) {
        var cl = advanceSpot(en, foe);
        if (cl) {
          var clp = sp.findPath(en.x, en.y, cl.x, cl.y);
          if (clp && emitMove(en, 'enemy', clp, 'advance', 16)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      /* v3.8.4 换弹诱敌（仅收容失效档）：目标正在换弹，这一秒半打不出子弹。
         与其绕侧翼慢慢走，不如直接压到脸上——这是「敌人会读你的硬状态」，
         不是读心：换弹在画面上是看得见的。 */
      if (aiCfg.pincer && foe.reloadT > 0 && distFoe > 4.5 && rng() < 0.58) {
        var rush = advanceSpot(en, foe);
        if (rush) {
          var rushP = sp.findPath(en.x, en.y, rush.x, rush.y);
          if (rushP && emitMove(en, 'enemy', rushP, 'charge', 17)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      if (RT_MODE && !bomber && (en.suppressed || 0) < 0.5 && enemyTryFlank(en, foe)) return;

      /* 4. 常规转移：完全暴露时更急，有掩体时只是微调 */
      var moveP = coverNow < 0.05 ? 0.72 : 0.26;
      if (rng() < moveP) {
        var positionGain = RT_MODE ? enemyPositionGain(en, foe, false) : null;
        var spot = enemySpot(en, foe, positionGain);
        if (spot) {
          var mv = sp.findPath(en.x, en.y, spot.x, spot.y);
          if (mv && emitMove(en, 'enemy', mv, 'reposition', 13, null, positionGain)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      /* 5. 被掩体挡死或超视野看不见人时，敌人也会挪出去找射界 */
      if (!sp.sight(en.x, en.y, foe.x, foe.y) ||
          distFoe > (MULTI ? visionBetween(sp, en, foe) : 1e9)) {
        var ap = approachSpot(en, foe);
        if (ap) {
          var app = sp.findPath(en.x, en.y, ap.x, ap.y);
          if (app && emitMove(en, 'enemy', app, 'seek', 13)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }

      /* 6. 压上：只在真正收尾时。原条件 activeEnemies <= 3 在 3–6 人的
         任务里等于「破门两回合后全员冲锋」，把前面五步全废了。 */
      if ((round >= maxRounds - 2 || activeEnemies().length <= 1) && !fanatic) {
        var push = advanceSpot(en, foe);
        if (push) {
          var pp = sp.findPath(en.x, en.y, push.x, push.y);
          if (pp && emitMove(en, 'enemy', pp, 'charge', 15)) {
            en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
            return;
          }
        }
      }
      en.facing = Math.atan2(foe.y - en.y, foe.x - en.x);
    }

    function movePhase(round) {
      spotClaims = {};
      operators.forEach(function (op) {
        op.moved = false;
        op.boundRole = null;
      });
      enemies.forEach(function (en) { en.moved = false; });
      /* 敌人先动：他们被枪声惊起，位置变化会影响队员的选点 */
      enemies.forEach(function (en) { enemyStep(en, round); });
      operators.forEach(function (op) { opMove(op, round); });
      /* 掩护组每回合报一次，演出层据此标出「谁在压枪、谁在动」 */
      var coverIds = [];
      operators.forEach(function (op) {
        if (op.boundRole === 'cover') coverIds.push(op.id);
      });
      ev('bound', { round: round, cover: coverIds });
    }

    /* ---------- 专属技能 ---------- */
    function skillTargets(limit) {
      var zones = {};
      (primary.zones || []).forEach(function (d) { zones[d] = true; });
      if (secondary) (secondary.zones || []).forEach(function (d) { zones[d] = true; });
      var list = targetableEnemies().filter(function (e) {
        if (MULTI && e.floor !== 0) return false; /* 入口区技能只波及首层 */
        return zones[e.depth];
      });
      list.sort(function (a, b) { return a.cover - b.cover; });
      return list.slice(0, limit || 2);
    }

    function castSkill(op, phase) {
      if (!op || !op.skill || op.status !== 'ok') return;
      var s = op.skill;
      if (s.timing !== phase) return;
      if (phase === 'combat' && (!op.chargeMax || op.charge < op.chargeMax)) return;

      var p = s.power || 0;
      var dur = Math.max(1, s.duration || 1);
      if (RT_MODE) dur *= 4;
      var text = '';
      var tone = 'good';
      var downIds = [];
      var stunIds = [];

      if (s.effect === 'teamAcc') {
        skillFx.teamAcc = Math.max(skillFx.teamAcc, p);
        skillFx.teamAccRounds = Math.max(skillFx.teamAccRounds, dur);
        text = '全队命中提升 ' + Math.round(p * 100) + '%，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'enemyAccDown') {
        skillFx.enemyAcc = Math.max(skillFx.enemyAcc, p);
        skillFx.enemyAccRounds = Math.max(skillFx.enemyAccRounds, dur);
        text = '敌方命中下降 ' + Math.round(p * 100) + '%，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'suppression') {
        skillFx.enemyAcc = Math.max(skillFx.enemyAcc, p);
        skillFx.enemyAccRounds = Math.max(skillFx.enemyAccRounds, dur);
        text = '压制扇面建立，敌方命中下降 ' + Math.round(p * 100) + '%，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'selfAcc') {
        op.accBuff = Math.max(op.accBuff || 0, p);
        op.accBuffRounds = Math.max(op.accBuffRounds || 0, dur);
        text = op.callsign + ' 自身命中提升 ' + Math.round(p * 100) + '%，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'selfExposureDown') {
        op.exposureBuff = Math.max(op.exposureBuff || 0, p);
        op.exposureBuffRounds = Math.max(op.exposureBuffRounds || 0, dur);
        text = op.callsign + ' 降低暴露，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'extraBurst') {
        op.extraBurst = Math.max(op.extraBurst || 0, p);
        op.extraBurstRounds = Math.max(op.extraBurstRounds || 0, dur);
        text = op.callsign + ' 每次射击追加 ' + Math.round(p) + ' 发，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'followUp') {
        op.followUp = Math.max(op.followUp || 0, p);
        op.followUpRounds = Math.max(op.followUpRounds || 0, dur);
        text = op.callsign + ' 命中后有 ' + Math.round(p * 100) + '% 概率追加伤害，持续 ' + dur + ' 回合。';
      } else if (s.effect === 'woundSave') {
        if (op.woundSaveUsed) {
          op.charge = 0;
          op.chargeMax = 0;
          return;
        }
        op.woundSave = true;
        text = op.callsign + ' 本场首次致死伤害会保留 ' + op.hpScale + ' 点血。';
      } else if (s.effect === 'surge') {
        op.accBuff = Math.max(op.accBuff || 0, p);
        op.accBuffRounds = Math.max(op.accBuffRounds || 0, dur);
        op.advanced = true;
        text = op.callsign + ' 向前压进一个掩体，自身命中提升 ' + Math.round(p * 100) + '%。';
      } else if (s.effect === 'breachQuiet') {
        skillBreachQuiet += p;
        skillAlertReduce = Math.max(skillAlertReduce, 1);
        text = '破门噪音降低 ' + Math.round(p) + '，警戒上升减少。';
      } else if (s.effect === 'entrySurprise') {
        skillSurprise += p;
        text = '突入先手 +' + Math.round(p * 10) / 10 + '。';
      } else if (s.effect === 'breachDamage') {
        var targets = skillTargets(2);
        targets.forEach(function (t) {
          t.hp -= Math.max(1, Math.round(p));
          if (t.hp <= 0) {
            downIds.push(t.id);
            downEnemy(t);
          }
        });
        text = targets.length
          ? '入口附近 ' + targets.length + ' 个收容体受到冲击' + (downIds.length ? '，' + downIds.length + ' 个失去行动能力' : '') + '。'
          : '入口附近没有可波及的收容体。';
      } else if (s.effect === 'breachStun') {
        var stunTargets = skillTargets(2);
        stunTargets.forEach(function (t) {
          t.stun = Math.max(t.stun, Math.max(1, Math.round(p)) * (RT_MODE ? RTC.STUN_MULT : 1));
          stunIds.push(t.id);
        });
        text = stunTargets.length
          ? '入口附近 ' + stunTargets.length + ' 个收容体短暂失能。'
          : '入口附近没有可压制的收容体。';
      }

      op.charge = 0;
      op.skillCasts += 1;
      if (phase === 'breach') op.chargeMax = 0;
      skillCasts.push({
        t: Math.round(time), opId: op.id, callsign: op.callsign,
        name: s.name, quality: s.quality, effect: s.effect
      });
      ev('skill', {
        opId: op.id, callsign: op.callsign, name: s.name, effect: s.effect,
        quality: s.quality, timing: phase, text: text, downIds: downIds, stunIds: stunIds
      });
      addFlag(op.callsign + ' 释放「' + s.name + '」：' + text, tone);
    }

    function castCombatSkills() {
      operators.forEach(function (op) {
        if (!RT_MODE || (!op.evacTarget && !op.withdrawn)) castSkill(op, 'combat');
      });
    }

    function tickSkillFx() {
      if (skillFx.teamAccRounds > 0) {
        skillFx.teamAccRounds -= 1;
        if (!skillFx.teamAccRounds) skillFx.teamAcc = 0;
      }
      if (skillFx.enemyAccRounds > 0) {
        skillFx.enemyAccRounds -= 1;
        if (!skillFx.enemyAccRounds) skillFx.enemyAcc = 0;
      }
      operators.forEach(function (op) {
        if (op.accBuffRounds > 0) {
          op.accBuffRounds -= 1;
          if (!op.accBuffRounds) op.accBuff = 0;
        }
        if (op.exposureBuffRounds > 0) {
          op.exposureBuffRounds -= 1;
          if (!op.exposureBuffRounds) op.exposureBuff = 0;
        }
        if (op.extraBurstRounds > 0) {
          op.extraBurstRounds -= 1;
          if (!op.extraBurstRounds) op.extraBurst = 0;
        }
        if (op.followUpRounds > 0) {
          op.followUpRounds -= 1;
          if (!op.followUpRounds) op.followUp = 0;
        }
      });
    }

    function gainSkillCharge() {
      var anyCharge = false;
      operators.forEach(function (op) {
        if (op.status !== 'ok' || !op.chargeMax) {
          op.hitThisRound = false;
          return;
        }
        anyCharge = true;
        var gain = RT_MODE
          ? RTC.CHARGE_GAIN + (op.hitThisRound ? RTC.CHARGE_GAIN * 0.5 : 0)
          : 2 + (op.hitThisRound ? 1 : 0);
        op.charge = Math.min(op.chargeMax, op.charge + gain);
        op.hitThisRound = false;
      });
      if (!anyCharge) return;
      if (RT_MODE && rtBeat % 5 !== 0) return; /* 实时制事件节流：每 5 拍一次 */
      ev('charge', {
        charges: operators.map(function (op) {
          return { opId: op.id, charge: op.charge, chargeMax: op.chargeMax };
        })
      });
    }

    /* ---------- 1. 接敌与准备 ---------- */
    ev('start', { op: mission.op, codename: mission.codename, location: mission.location });
    time = 5;
    ev('radio', {
      speaker: 'OVERWATCH',
      key: 'checkin'
    });
    time = 8;
    ev('prose', { key: 'approach' });

    var noise = 0;
    var stealthBonus = 0;

    if (timing.id === 'wait') {
      time += 15;
      stealthBonus = 1.5;
      ev('radio', {
        speaker: '指挥',
        key: 'wait'
      });
      ev('prose', { key: 'wait' });
    }

    /* ---------- 2. 狙击掩护（旧战术选项，兼容路径） ----------
       4+1 槽位狙击手只提供战斗内充能支援，不做突入前狙击：
       两者叠加会让 belfry 级任务胜率冲到 100%（实测 +48pp）。 */
    var sniperHit = false;
    if (plan.sniper && mission.overwatch && mission.overwatch.available) {
      time += 3;
      var exposedTargets = targetableEnemies().filter(function (e) { return e.exposed; });
      if (!exposedTargets.length) {
        ev('sniper', { result: 'no-target' });
      } else {
        var target = exposedTargets[0];
        var p = 0.72;
        if (mission.night && !gear.nvg) p -= gear.thermal ? 0.11 : 0.22;
        if (loadout.gear && loadout.gear.suppressor) p += 0.02;
        if (timing.id === 'wait') p += 0.05;
        p -= target.cover * 0.5;
        p = clamp(p, 0.2, 0.95);
        if (rng() < p) {
          if (target.armorHp > 0) {
            target.armorHp -= 1;
            ev('sniper', { result: 'armor', target: target.label, targetShort: target.short, targetId: target.id });
            ev('armorBreak', { targetId: target.id, targetShort: target.short });
            addFlag('观察手击碎 ' + target.short + ' 的甲壳', 'good');
          } else {
            sniperHit = true;
            ev('sniper', { result: 'hit', target: target.label, targetShort: target.short, targetId: target.id });
            downEnemy(target);
            addFlag('观察手首发命中，压制了暴露目标', 'good');
          }
        } else {
          target.alert += 1;
          target.cover = Math.min(0.5, target.cover + 0.12);
          ev('sniper', { result: 'miss', target: target.label, targetShort: target.short, targetId: target.id });
          addFlag('观察手首发未中，暴露目标缩进掩体', 'bad');
        }
      }
    }

    /* ---------- 3. 破门 ---------- */
    time += primary.type === 'window' ? 2 : tool.seconds;
    var breachNoise = tool.noise;
    var method = tool.id;
    if (primary.type === 'window') {
      breachNoise = 1.5;
      method = 'window';
    }
    if (secondary) {
      if (secondary.type === 'window') breachNoise += 0.5;
      else breachNoise += tool.noise * 0.5;
    }
    if (plan.suppression) breachNoise += 2;
    operators.forEach(function (op) { castSkill(op, 'breach'); });
    breachNoise = Math.max(0, breachNoise - skillBreachQuiet);
    /* v3.6.0：维持成本改为每场固定扣一次。
       旧版只在「效果触发时」扣，双生镜这类被动效果永远不产生代价，
       等于白嫖；而等级的意义正是「维持它要付多少」。 */
    Object.keys(fx).forEach(function (k) {
      var e = fx[k];
      if (!e || !e.opId) return;
      if (e.pollution) addPollution(e.opId, e.pollution);
      if (e.injury) addInjury(e.opId, e.injury);
      if (e.backlash) addBacklash(e.backlash);
    });

    if (fx.echoEar) {
      breachNoise = Math.max(0, breachNoise - 1);
      specialUsed('echoEar', fx.echoEar.name, '破门与搜索噪音降低一级，收容体反应变慢。');
    }
    noise = Math.round(breachNoise * 10) / 10;

    enemies.forEach(function (e) {
      var gain = noise >= 4 ? 2 : (noise >= 2 ? 1 : 0);
      if (fx.foldEntry) gain = Math.max(0, gain - 1);
      gain = Math.max(0, gain - skillAlertReduce);
      e.alert += gain;
    });
    if (fx.foldEntry) {
      specialUsed('foldEntry', fx.foldEntry.name, '门框被折叠，进入时的警戒惩罚被忽略。');
    }

    ev('breach', {
      entry: primary.label,
      entryId: primary.id,
      entryType: primary.type,
      door: primary.door,
      method: method,
      tool: tool.name,
      noise: noise,
      secondary: secondary ? secondary.label : null,
      secondaryId: secondary ? secondary.id : null
    });
    if (noise >= 4) addFlag('破门声过大，整栋建筑被惊动', 'bad');
    else if (noise === 0) addFlag('无声破门，隐蔽接敌成功', 'good');

    /* 定向爆破的附带风险：只有从薄墙破入、且爆点与保护对象足够近时才会波及。
       此前只判定抓捕目标，人质任务即使写了风险提示也永远不会触发。 */
    var blastVictim = null;
    if (mission.blastRisk && method === 'explosive' &&
        (primary.id === 'breach' || (secondary && secondary.id === 'breach'))) {
      var wallEntry = primary.id === 'breach' ? primary : secondary;
      var candidates = [];
      if (hostage) candidates.push({ unit: hostage, kind: 'hostage', label: '人质' });
      if (hvt) candidates.push({ unit: hvt, kind: 'hvt', label: '抓捕目标' });
      for (var bv = 0; bv < candidates.length; bv++) {
        var c = candidates[bv];
        var dx = c.unit.x - wallEntry.x;
        var dy = c.unit.y - wallEntry.y;
        if (Math.sqrt(dx * dx + dy * dy) <= 32) { blastVictim = c; break; }
      }
    }
    if (blastVictim) {
      if (rng() < 0.32) {
        blastVictim.unit.status = blastVictim.kind === 'hostage' ? 'dead' : 'killed';
        ev(blastVictim.kind === 'hostage' ? 'hostageDown' : 'hvtDown', { cause: 'blast' });
        end(false, blastVictim.label + '被定向爆破的冲击波波及，当场死亡。');
        return finalize(false, blastVictim.kind === 'hostage' ? '人质死亡' : '目标死亡');
      }
      addFlag('爆破冲击波掀开了薄墙，' + blastVictim.label + '仍有呼吸', 'bad');
    }

    if (plan.suppression && suppressionOp) {
      ev('radio', { speaker: suppressionOp.callsign, key: 'suppress', opId: suppressionOp.id });
      suppressionOp.outside = true;
      suppressionOp.roundsInMag = Math.max(0, suppressionOp.roundsInMag - 20);
      if (suppressionOp.roundsInMag === 0 && suppressionOp.spareMags > 0) {
        suppressionOp.spareMags -= 1;
        suppressionOp.roundsInMag = 30;
      }
      suppressionOp.shots += 20;
    }

    /* ---------- 4. 投掷物（突入前） ---------- */
    var flashRounds = 0;
    var smokeRounds = 0;
    var gasRounds = 0;
    var throwableUsed = null;

    function resolveThrowable(stage) {
      if (!plan.throwable || !plan.throwable.type) return;
      if (stage !== plan.throwable.timing) return;
      var type = plan.throwable.type;
      var count = plan.throwable.count || 1;
      var depth = plan.throwable.depth || 'near';
      var item = getThrowable(type);
      var stunned = 0;
      var killed = 0;
      var stunnedIds = [];
      var killedIds = [];

      var RTD = RT_MODE ? RTC.SMOKE_MULT : 1; /* 回合 → 秒 */
      /* 投掷物从突入点（首层）掷入：多层时只波及首层目标 */
      function throwHit(e) {
        if (!depthMatch(e.depth, depth)) return false;
        if (MULTI && e.floor !== 0) return false;
        return true;
      }
      if (type === 'flash') {
        flashRounds = (2 + (count >= 2 ? 1 : 0) + (stage === 'pre' ? 1 : 0)) * RTD;
        enemies.forEach(function (e) {
          if (e.status === 'active' && throwHit(e)) {
            e.stun = Math.max(e.stun, flashRounds);
            stunned++;
            stunnedIds.push(e.id);
          }
        });
        if (hvt && throwHit(hvt)) {
          hvt.stun = Math.max(hvt.stun, flashRounds);
          stunned++;
          stunnedIds.push('HVT');
        }
        noise += count;
        addFlag('闪光弹在' + (depth === 'far' ? '房间深处' : '门口区域') + '炸开，压制 ' + stunned + ' 个目标', 'good');
      } else if (type === 'smoke') {
        smokeRounds = (3 + (count >= 2 ? 1 : 0)) * RTD;
        noise += 1;
        addFlag('烟雾遮蔽战场，夜视条件下我方占优', 'info');
      } else if (type === 'teargas') {
        gasRounds = (3 + (count >= 2 ? 1 : 0)) * RTD;
        noise += 1;
        addFlag('催泪瓦斯在目标区扩散', 'info');
      } else if (type === 'emp') {
        var empRounds = (2 + (count >= 2 ? 1 : 0)) * RTD;
        enemies.forEach(function (e) {
          if (e.status === 'active' && throwHit(e)) {
            e.stun = Math.max(e.stun, empRounds);
            stunned++;
            stunnedIds.push(e.id);
          }
        });
        if (hvt && throwHit(hvt)) {
          hvt.stun = Math.max(hvt.stun, empRounds);
          stunned++;
          stunnedIds.push('HVT');
        }
        noise += 2;
        addFlag('电磁脉冲覆盖目标区，' + stunned + ' 个信号短时瘫痪', stunned > 0 ? 'good' : 'info');
      } else if (type === 'frag') {
        var fragKilled = 0;
        enemies.forEach(function (e) {
          if (e.status === 'active' && throwHit(e) && rng() < 0.82) {
            fragKilled++;
            killed++;
            killedIds.push(e.id);
            downEnemy(e);
          }
        });
        noise += 4;
        ev('frag', { depth: depth, count: count, killed: fragKilled, killedIds: killedIds, item: item.name });
        if (hostage && throwHit(hostage) && rng() < 0.55) {
          hostage.status = 'dead';
          ev('hostageDown', { cause: 'frag' });
          return { fail: true, reason: 'hostage' };
        }
        if (hvt && throwHit(hvt) && rng() < 0.55) {
          hvt.status = 'killed';
          ev('hvtDown', { cause: 'frag' });
          return { fail: true, reason: 'hvt' };
        }
        addFlag('破片手雷清除了 ' + fragKilled + ' 名目标', fragKilled > 0 ? 'good' : 'bad');
      }

      enemies.forEach(function (e) {
        if (e.status === 'active') e.alert += type === 'frag' ? 2 : 1;
      });
      throwableUsed = { type: type, count: count, depth: depth, stunned: stunned, killed: killed, timing: stage };
      ev('throwable', {
        type: type, item: item ? item.name : type, count: count, depth: depth,
        timing: stage, stunned: stunned, killed: killed,
        stunnedIds: stunnedIds, killedIds: killedIds,
        delayed: type === 'emp' && !!mission.escape,
        masked: !!(loadout.gear && loadout.gear.gasMask)
      });
      return null;
    }

    var preThrow = resolveThrowable('pre');
    if (preThrow && preThrow.fail) {
      if (preThrow.reason === 'hostage') {
        end(false, '人质在破片手雷中死亡。');
      } else {
        end(false, '抓捕目标在破片手雷中死亡。');
      }
      return finalize(false, '人质或目标死亡');
    }

    /* ---------- 5. 突入 ---------- */
    time += 2;
    var entering = operators.filter(function (o) { return o.status === 'ok'; });
    var primaryTeam;
    var secondaryTeam = [];
    if (secondary && entering.length > 1) {
      var split = Math.ceil(entering.length / 2);
      primaryTeam = entering.slice(0, split);
      secondaryTeam = entering.slice(split);
      secondaryTeam.forEach(function (o) { o.entryId = secondary.id; });
    } else {
      primaryTeam = entering;
    }
    primaryTeam.forEach(function (o) { o.entryId = primary.id; });

    operators.forEach(function (o) {
      if (plan.suppression && suppressionOp && o.id === suppressionOp.id) {
        o.outside = true;
        o.entered = false;
      } else {
        o.entered = o.status === 'ok';
      }
    });

    /* 破门前先贴到各自入口外侧，位置与演出层同源 */
    resetPositions(false);

    ev('entry', {
      entry: primary.label,
      entryId: primary.id,
      entryCode: primary.code,
      secondary: secondary ? secondary.label : null,
      secondaryId: secondary ? secondary.id : null,
      secondaryCode: secondary ? secondary.code : null,
      formation: formation.name,
      timing: timing.name,
      operators: primaryTeam.concat(secondaryTeam).map(function (o) { return o.callsign; }),
      primaryTeam: primaryTeam.map(function (o) { return o.callsign; }),
      secondaryTeam: secondaryTeam.map(function (o) { return o.callsign; }),
      exposed: primary.type === 'window' || !!(secondary && secondary.type === 'window'),
      suppression: !!(plan.suppression && suppressionOp),
      suppressionOpId: suppressionOp ? suppressionOp.id : null
    });
    resetPositions(true);
    time += 1;
    ev('prose', { key: 'room' });

    var actualArmed = enemies.length;
    ev('intelActual', {
      armedCount: actualArmed,
      armedMin: mission.intel.armedMin,
      armedMax: mission.intel.armedMax
    });

    /* 投掷物在突入瞬间 */
    var entryThrow = resolveThrowable('entry');
    if (entryThrow && entryThrow.fail) {
      if (entryThrow.reason === 'hostage') {
        end(false, '人质在破片手雷中死亡。');
      } else {
        end(false, '抓捕目标在破片手雷中死亡。');
      }
      return finalize(false, '人质或目标死亡');
    }

    /* ---------- 6. 交火 ---------- */
    var surprise = 4;
    if (timing.id === 'wait') surprise += stealthBonus;
    if (noise === 0) surprise += 2;
    if (fx.riftEye) {
      surprise += 1.5;
      specialUsed('riftEye', fx.riftEye.name, '敌情透视图形成，小队先手优势提升。');
    }
    if (fx.slowClock) {
      specialUsed('slowClock', fx.slowClock.name, '迟滞场展开，敌方首轮反击延迟。');
    }
    if (throwableUsed && throwableUsed.type === 'flash') {
      surprise += 2.5 + (throwableUsed.count >= 2 ? 0.8 : 0) + (throwableUsed.timing === 'pre' ? 0.5 : 0);
    }
    if (plan.suppression) surprise += 1;
    if (sniperHit) surprise += 1;
    if (timing.id === 'diversion') surprise += 1.2;
    surprise += skillSurprise;
    var avgAlert = enemies.reduce(function (s, e) { return s + e.alert; }, 0) / Math.max(1, enemies.length);
    surprise -= avgAlert * 0.7;
    surprise = clamp(surprise, 0, 10);

    var guardTimer = guard && guard.status === 'active' ? 5 : null;
    var guardWarned = false;
    var escapeTimer = null;
    var escapeBlocked = false;
    var escapeBlockReason = '';
    var escapeWarned = false;
    var hvtEscaped = false;

    /* 撤离配置可能缺失（旧任务模板或自定义任务），统一判空后再读取 */
    var escCfg = mission.escape || null;
    var escEntryLabel = '退路';
    if (escCfg) {
      var escEntryDef = findEntry(mission, escCfg.entryId);
      escEntryLabel = escEntryDef ? escEntryDef.label : (escCfg.label || '退路');
    }

    function escapeRouteBlocked() {
      if (!escCfg) return false;
      var bySecondary = !!(secondary && (secondary.id === escCfg.entryId ||
        (escCfg.altEntryId && secondary.id === escCfg.altEntryId)));
      var byPrimary = primary.id === escCfg.entryId ||
        (escCfg.altEntryId && primary.id === escCfg.altEntryId);
      return bySecondary || byPrimary;
    }

    if (escapeCarrier && escapeCarrier.status === 'active' && escCfg) {
      escapeTimer = escCfg.timer;
      escapeBlocked = escapeRouteBlocked();
      if (escapeBlocked) {
        escapeBlockReason = (secondary && secondary.id === escCfg.entryId) ||
          primary.id === escCfg.entryId ? '撤离通道已被占领' : '目标退路已被切断';
        addFlag(escapeBlockReason, 'good');
        ev('escapeBlocked', { how: escapeBlockReason });
      }
    }

    if (hvt && escCfg) {
      escapeTimer = escCfg.timer || 3;
      escapeBlocked = escapeRouteBlocked();
      if (plan.sniper && mission.overwatch && mission.overwatch.available &&
          (!mission.night || (loadout.gear && loadout.gear.nvg))) {
        escapeBlocked = true;
        escapeBlockReason = escEntryLabel + '被观察手封锁';
        addFlag(escapeBlockReason, 'good');
        ev('escapeBlocked', { how: escapeBlockReason });
      } else if (escapeBlocked) {
        escapeBlockReason = '目标退路已被切断';
        addFlag(escapeBlockReason, 'good');
        ev('escapeBlocked', { how: escapeBlockReason });
      }
    }

    if (fx.backdoor && escapeTimer !== null) {
      escapeTimer += 1;
      specialUsed('backdoor', fx.backdoor.name, '门后的门把撤离通道多折了一次，敌方撤离计时 +1。', 'warn');
    }

    if (throwableUsed && throwableUsed.type === 'emp' && escapeTimer !== null) {
      escapeTimer += 1;
    }

    var firstRound = true;
    var round = 0;
    var maxRounds = 15;
    var failed = false;
    var failReason = '';
    var totalFired = 0;
    var totalHits = 0;
    var medkitUsed = false;
    var symbioteUsed = false;
    var pressured = {};
    /* 同回合目标分工：已经有人瞄着的目标降权，避免全队打同一个残血 */
    var focus = {};
    /* 有人在拖伤员时，队友要优先清除威胁救援路线的敌人 */
    var rescueWatch = null;
    /* 战术行为计数，只用于回归测试与审计，不进界面 */
    var tacStats = { cover: 0, move: 0, focusShare: 0, rescueCover: 0 };

    if (fx.vine) {
      var vineTargets = targetableEnemies().slice().sort(function (a, b) {
        var pa = (a.behavior === 'guard' || a.behavior === 'escape') ? 10 : 0;
        var pb = (b.behavior === 'guard' || b.behavior === 'escape') ? 10 : 0;
        return (pb + (b.alert || 0)) - (pa + (a.alert || 0));
      });
      if (vineTargets.length) {
        vineTargets[0].stun = Math.max(vineTargets[0].stun, 1);
        specialUsed('vine', fx.vine.name, '藤蔓缠住 ' + vineTargets[0].short + '，其首次行动被跳过。', 'warn');
      }
    }

    /* 看护紧迫：回合制剩 3 回合，实时制按当前能否危及人质判断。 */
    function guardUrgent() {
      if (RT_MODE) return taskDeadline(guard) && rtGuardSec <= RTC.GUARD_URGENT_SEC;
      return guardTimer !== null && guardTimer <= 3;
    }

    function taskDeadline(e) {
      if (!e || e.status !== 'active' || e.hp <= 0 || e.stun > 0) return false;
      if (e === guard) return !!((!RESCUE_OBJECTIVE || hostageFound) && hostage && hostage.status === 'safe' && rtGuardSec !== null);
      return e === escapeCarrier && !hvt && !escapeBlocked && rtEscapeSec !== null;
    }

    /* 只用于已通过本队员视线检查的候选。手动焦点优先，其次是仍有期限的任务。 */
    function targetPriority(e) {
      if (rtCmd.focusId === e.id) return 3;
      if ((e === guard && guardUrgent()) || (e === escapeCarrier && taskDeadline(e) && rtEscapeSec <= 10)) return 2;
      return PLAN.priority === 'task' && (e === guard || e === escapeCarrier) ? 1 : 0;
    }

    function canSeeTarget(op, e, sp) {
      return (!MULTI || e.floor === op.floor) &&
        TAC.dist(op.x, op.y, e.x, e.y) <= visionBetween(sp, op, e) &&
        sp.sight(op.x, op.y, e.x, e.y);
    }

    function visibleFireTarget(op, e, sp) {
      return e && e.status === 'active' && e.hp > 0 && !e.hidden &&
        e.id !== rtCmd.containId && canSeeTarget(op, e, sp);
    }

    /* 只有同层、已入场的存活队友会挡住这一发的射线。 */
    function opFireLaneClear(op, target, origin) {
      origin = origin || op;
      var dx = target.x - origin.x, dy = target.y - origin.y;
      var lengthSq = dx * dx + dy * dy;
      if (!lengthSq) return true;
      /* 射线只检测角色的中心区域，不沿用给寻路留余量的身体半径。 */
      var laneRadius = 0.62;
      return !operators.some(function (mate) {
        if (mate === op || !mate.entered || mate.outside || mate.floor !== op.floor ||
            (mate.status !== 'ok' && mate.status !== 'downed')) return false;
        var mx = mate.x - origin.x, my = mate.y - origin.y;
        var along = (mx * dx + my * dy) / lengthSq;
        var cross = mx * dy - my * dx;
        return along > 0 && along < 1 && cross * cross < laneRadius * laneRadius * lengthSq;
      });
    }

    function rtOpInFiringCover(op, target, sp) {
      return sp.coverAt(op.x, op.y, target.x, target.y) >= 0.35;
    }

    function rtOpRetreatCover(op, target, sp) {
      if (!rtOpInFiringCover(op, target, sp) || target.stun > 0) return false;
      return operators.some(function (mate) {
        return mate !== op && mate.entered && !mate.outside && mate.status === 'ok' && mate.floor === op.floor &&
          mate.route && mate.routeReason === 'retreat' && canSeeTarget(target, mate, sp) &&
          !rtOpInFiringCover(mate, target, sp);
      });
    }

    function rtOpBoundCover(op, target) {
      return operators.some(function (mate) {
        return mate !== op && mate.entered && !mate.outside && mate.status === 'ok' && mate.floor === op.floor &&
          mate.route &&
          mate.boundCoverId === op.id && mate.boundFoeId === target.id;
      });
    }

    function rtOpCanPauseRoute(op) {
      return op.route && (op.routeReason === 'advance' || op.routeReason === 'los' || op.routeReason === 'push' ||
        op.routeReason === 'safeRoute' || op.routeReason === 'takeCover');
    }

    function rtOpFirePause(op, dt) {
      if (!op.entered || op.outside || op.busy || rtCmd.retreat || !rtOpCanPauseRoute(op)) return false;
      if (op.firePauseRoute === op.route && rtElapsed < op.firePauseUntil) return true;
      op.firePauseRoute = null;
      /* 到开火帧先留在当前掩体，路线和已走过的路段都保留。 */
      if (op.stun > dt || op.reloadT > dt || op.fireCd > dt || (op.roundsInMag <= 0 && op.spareMags <= 0)) return false;
      var sp = spOf(op);
      return !!currentFireTarget(op, sp, true, function (e) {
        return rtOpInFiringCover(op, e, sp) && opFireChance(op, e, sp, round, false, false, false) >= 0.20;
      });
    }

    function recentShotTarget(op, e) {
      return e.id === op.lastShotTarget && op.floor === op.lastShotFloor && rtElapsed - op.lastShotAt <= 2;
    }

    /* 未接敌时只沿开局布防参考点搜索，不追踪视野外的实时位置。 */
    function searchContact(op) {
      var best = null, distance = Infinity;
      var fallback = null, fallbackDistance = Infinity;
      /* 多层残敌移开后，先轮查布防点，再巡查关卡预设的巡逻点。 */
      var rotate = MULTI && (activeEnemies().length <= 3 || rtElapsed > rtTimeLimit * 0.55);
      var checked = rotate ? (op.checkedAnchors || (op.checkedAnchors = {})) : null;
      var patrolCandidates = [];
      function consider(point, key) {
        var d = TAC.dist(op.x, op.y, point.x, point.y);
        if (checked) {
          if (d < 4.5) checked[key] = rtElapsed + 18;
          if (checked[key] > rtElapsed) return;
        }
        if (d < distance) {
          best = point;
          distance = d;
        }
      }
      targetableEnemies().forEach(function (e) {
        if (e.id === rtCmd.containId || (MULTI && e.floor !== op.floor)) return;
        var home = { id: e.id, floor: op.floor, x: e.homeX, y: e.homeY, search: true };
        var d = TAC.dist(op.x, op.y, home.x, home.y);
        if (d < fallbackDistance) {
          fallback = home;
          fallbackDistance = d;
        }
        consider(home, e.id);
        if (checked && e.patrol) patrolCandidates.push(e);
      });
      if (!best) patrolCandidates.forEach(function (e) {
        e.patrol.forEach(function (p, i) {
          consider({ id: e.id, floor: op.floor, x: p.x, y: p.y, search: true }, e.id + ':' + i);
        });
      });
      return best || fallback;
    }

    function currentFireTarget(op, sp, shootable, accept) {
      var best = null, priority = -1, distance = Infinity;
      enemies.forEach(function (e) {
        if (!visibleFireTarget(op, e, sp) || (shootable && !opFireLaneClear(op, e)) || (accept && !accept(e))) return;
        var p = targetPriority(e);
        var d = recentShotTarget(op, e) ? -1 : TAC.dist(op.x, op.y, e.x, e.y);
        if (p > priority || (p === priority && d < distance)) {
          best = e;
          priority = p;
          distance = d;
        }
      });
      return best;
    }

    /* 倒地失血窗口：回合制 4 回合；实时制 90 秒 */
    function bleedBudget() {
      var base = RT_MODE ? RTC.BLEED_SEC : BLEED_ROUNDS;
      /* 逆生藤：缠上伤口，血会流得慢一些 */
      if (fx.bloodHold) base += RT_MODE ? 30 : 1;
      return base;
    }

    function threatScore(e, op) {
      var cover = spOf(op).coverAt(e.x, e.y, op.x, op.y);
      var d = TAC.dist(op.x, op.y, e.x, e.y);
      var s = 1 - cover * 1.8 + Math.max(0, 14 - d) * 0.04;
      /* 看护带计时器：倒计时紧迫时全队必须优先集火，否则人质必死 */
      if (e.behavior === 'guard') {
        if (guardUrgent()) s += 1.2;
        else if (!RT_MODE) s -= 0.5; /* 实时制敌血高、时长长，看护不能降权否则人质必死 */
      }
      if (e.behavior === 'escape') s -= 0.3;
      if (e.stun > 0) s += 0.5;
      if (e.hp <= 1) s += 0.35;
      var toE = Math.atan2(op.y - e.y, op.x - e.x);
      var rel = Math.abs(TAC.normAngle(toE - e.facing)) * 180 / Math.PI;
      if (rel > 100) s += 0.4;
      /* v3.8.3 击杀效率：一轮点射期望约 4.5 点，换算「还要几轮才能倒」。
         能一轮解决的目标优先——以前四人在同一个 4 血目标上轮流补枪，
         谁都没死，火力全打在水里；伤而不死的目标也不该抢在残血目标前面。 */
      var bulk = (Math.max(0, e.hp) + (e.armorHp || 0)) / 4.5;
      if (bulk <= 1.15) s += 0.32;
      else if (bulk >= 2.6) s -= 0.22;

      /* v3.10.0 计划里的目标优先级。偏置量必须压过 cover(1.8) 与距离(0.56/14 单位)
         的自然落差，否则玩家在战前点了「先打看护」，小队还是按老样子挑最近的打，
         这个开关就等于没接线。
         'task' 是任务目标（看护 / 携体），两者不会同时出现在一个任务里。 */
      if (PLAN.priority === 'task') {
        if (e.behavior === 'guard' || e.behavior === 'escape') { s += 1.7; aiDbg.prioHit++; }
      } else if (PLAN.priority === 'armor') {
        if (e.armorHp > 0 || (e.traits && e.traits.indexOf('armor') >= 0)) { s += 1.7; aiDbg.prioHit++; }
      } else if (PLAN.priority === 'volatile') {
        if (e.traits && e.traits.indexOf('volatile') >= 0) { s += 1.7; aiDbg.prioHit++; }
      } else if (PLAN.priority === 'weak') {
        if (e.hp <= 1) { s += 1.7; aiDbg.prioHit++; }
      }

      /* 清扫顺序：先左后右 / 先上后下。用坐标做弱偏置而不是硬排序——
         硬排序会让小队跨过身边的敌人去打远处的，看起来像 AI 瞎了。 */
      if (PLAN.sweep === 'lr') s += (100 - e.x) * 0.006;
      else if (PLAN.sweep === 'tb') s += (60 - e.y) * 0.008;
      else if (PLAN.sweep === 'near') s -= d * 0.05;

      return s;
    }

    /* 压制战术窗口：回合制前 2 回合；实时制破门后 8 秒 */
    function suppressionWindow(roundIndex) {
      return RT_MODE ? rtElapsed < 8 : roundIndex <= 2;
    }

    function opShotChance(op, target, opSp, roundIndex, advancedNow, amods, covering) {
      var p = op.acc + 0.18;
      /* v3.13.0：「每次射击 +N 发」在单发口径下没有弹数可加。
         按旧口径的等效火力折算成命中加成：+2 发在 4 发点射里约 +50%，
         折算 +0.10/点，再被 clamp 上限兜住，不至于把命中顶满。 */
      if (RT_MODE && op.extraBurst) p += op.extraBurst * 0.10;
      p += firstRound ? surprise * 0.012 : 0;
      p += skillFx.teamAcc;
      p += op.accBuff || 0;
      if (fx.metronome && firstRound) p += 0.08;
      p += suppressionWindow(roundIndex) ? 0.04 : 0;
      if (smokeRounds > 0 && !gear.thermal) p -= gear.nvg ? 0.03 : 0.06;
      if (gasRounds > 0 && !(loadout.gear && loadout.gear.gasMask)) p -= 0.03;
      if (mission.night && !gear.nvg) p -= gear.thermal ? 0.05 : 0.10;
      /* 位置修正：距离 / 掩体 / 侧翼 / 压制 / 移动中射击 */
      p += amods.total;
      /* 暗区惩罚：射手或目标任一方处于暗区，命中 −15%（仅多层布局有暗区） */
      if (MULTI && !gear.nvg && !fx.darkAim &&
          (inDarkZone(opSp, op.x, op.y) || inDarkZone(opSp, target.x, target.y))) {
        p -= RTC.DARK_ACC;
      }
      if (covering) p += 0.035;
      if (target.stun > 0) p += 0.10;
      if (target.hp === 1) p += 0.04;
      if (advancedNow) p -= 0.05;
      if (loadout.gear && loadout.gear.redDot) p += 0.03;
      if (weaponKind(op.weapon) === 'smg') p += 0.02;
      if (weaponKind(op.weapon) === 'mg') p -= 0.03;
      if (secondary && op.entryId === secondary.id) {
        p += 0.05;
        p += target.cover * 0.35;
      }
      if (loadout.gear && loadout.gear.suppressor) p -= 0.01;
      /* v3.8.3 交火节律：敌人探头那一下才是能打中的窗口，缩着头只能打在掩体上。
         这不是纯惩罚——旧版敌人站定对射，队员命中恒定；现在命中率跟着
         「他露没露」起伏，玩家看到的射击节奏第一次和敌人的动作对上。
         交叉火力：两名队员从 ≥70° 夹角压同一目标时，第二人更准。 */
      if (RT_MODE && RTC.PEEK.ON && target.peekOn) {
        p += target.peek === 'up' ? RTC.PEEK.HIT_UP : RTC.PEEK.HIT_DOWN;
        p += opCrossBonus(op, target);
      }
      p *= formation.accuracy;
      if (secondary && timing.id === 'sync') p += 0.03;
      return clamp(p, 0.08, 0.93);
    }

    /* 决策和开火共用命中估算，估算本身不耗弹、不掷随机数。 */
    function opFireChance(op, target, sp, roundIndex, advancedNow, covering, moving) {
      return opShotChance(op, target, sp, roundIndex, advancedNow, opAttackMods(op, target, sp, moving), covering);
    }

    function opAttackMods(op, target, sp, moving) {
      return TAC.attackMods(sp, moving === op.moved ? op : { x: op.x, y: op.y, moved: moving }, target);
    }

    var NO_FIRE_DELAY = 1.4;
    var NO_FIRE_CONTACT_MEMORY = 3.5;

    function rtSetNoFire(op, reason) {
      if (op.noFirePending !== reason) {
        op.noFirePending = reason;
        op.noFireSince = rtElapsed;
      }
    }

    function rtRecordLostContact(op) {
      var recent = op.lastSeenFloor === op.floor && rtElapsed - op.lastSeenAt <= NO_FIRE_CONTACT_MEMORY;
      rtSetNoFire(op, recent ? 'noLineOfSight' : null);
    }

    function rtOpNoFireReason(op) {
      if (op.status !== 'ok' || !op.entered || op.outside || op.withdrawn || op.evacTarget ||
          op.busy || rtCmd.retreat || !op.noFirePending || rtElapsed - op.noFireSince < NO_FIRE_DELAY ||
          op.lastSeenFloor !== op.floor || rtElapsed - op.lastSeenAt > NO_FIRE_CONTACT_MEMORY) return null;
      return op.noFirePending;
    }

    function opShoot(op, roundIndex) {
      if (op.status !== 'ok') return false;
      /* 全队撤离时，只准已有掩体的队员短暂掩护暴露中的撤离队友。 */
      var opSp = spOf(op);
      if (rtCmd.retreat && (!RT_MODE || !currentFireTarget(op, opSp, true, function (e) {
        return rtOpRetreatCover(op, e, opSp);
      }))) return false;
      /* 这一回合在拖人或包扎，腾不出手开枪 */
      if (op.busy === 'rescue' || op.busy === 'contain') return false;
      if (op.outside && !rtCmd.retreat && (RT_MODE ? rtElapsed >= RTC.JOIN_SEC : roundIndex === 3)) {
        op.outside = false;
        op.entered = true;
        var joinEntry = findEntry(mission, op.entryId || (primary && primary.id));
        if (joinEntry) {
          var opSp = spOf(op);
          var joinPos = TAC.placeInside(opSp, joinEntry, 0, 1);
          var joinPath = opSp.findPath(op.x, op.y, joinPos.x, joinPos.y) ||
            [{ x: joinPos.x, y: joinPos.y }];
          op.facing = Math.atan2(joinPos.y - op.y, joinPos.x - op.x);
          emitMove(op, 'op', joinPath, 'join', 16);
        }
        ev('radio', { speaker: op.callsign, key: 'join', opId: op.id });
      }
      if (op.outside || !op.entered) return false;
      if (op.reloadT > 0 || (RT_MODE && (op.stun > 0 || op.stairT > 0))) return false;

      /* 火力间隙补弹（v3.8.3）：以前打空才换、且瞬间补满，等于没有换弹这回事。
         现在弹匣掉到 35% 以下、且最近的敌人在 12 单位外（或根本看不见），
         才蹲下换弹 1.1 秒。这样「趁对方换弹压上」第一次成立，
         队员也不会在接敌最紧的一刻空仓。 */
      if (RT_MODE && op.reloadT <= 0 && op.spareMags > 0 &&
          op.roundsInMag <= op.magSize * PLAN.reloadAt &&
          (op.roundsInMag <= 0 || rtCoverCanLeave(op, false))) {
        /* 威胁口径用「能不能看见我」，不是「离我多远」：躲在掩体后、
           敌人根本瞄不到的时候正是补弹窗口。最早用纯距离判断，
           实测 6 局只触发 2 次，等于这条逻辑没写。 */
        var rlSp = spOf(op);
        var threatNow = false;
        for (var fi = 0; fi < enemies.length; fi++) {
          var fe = enemies[fi];
          if (fe.status !== 'active' || fe.hp <= 0 || fe.hidden) continue;
          if (MULTI && fe.floor !== op.floor) continue;
          if (TAC.dist(op.x, op.y, fe.x, fe.y) > RTC.RELOAD_SAFE_D) continue;
          if (rlSp.sight(fe.x, fe.y, op.x, op.y)) { threatNow = true; break; }
        }
        if (!threatNow) {
          rtCoverCanLeave(op, true);
          op.reloadT = RTC.RELOAD_SEC;
          ev('reload', { opId: op.id, callsign: op.callsign, ammoLeft: totalRounds(op) });
          return false;
        }
      }

      if (!targetableEnemies().length) {
        if (RT_MODE) rtRecordLostContact(op);
        return false;
      }

      /* 只打同层、看得见、且在视野内的目标：跨层/超视距/掩体后的目标都要先挪位置 */
      var pool = targetableEnemies().filter(function (e) {
        /* 正在收容的目标全队停火：不排除的话，残血目标会被队友顺手打死 */
        if (rtCmd.containId && e.id === rtCmd.containId) return false;
        if (MULTI && e.floor !== op.floor) return false;
        return canSeeTarget(op, e, opSp);
      });
      if (!pool.length) {
        if (RT_MODE) rtRecordLostContact(op);
        return;
      }
      if (RT_MODE) {
        op.lastSeenAt = rtElapsed;
        op.lastSeenFloor = op.floor;
        pool = pool.filter(function (e) {
          return opFireLaneClear(op, e) && (!rtCmd.retreat || rtOpRetreatCover(op, e, opSp));
        });
      }
      if (!pool.length) {
        if (RT_MODE) rtSetNoFire(op, 'blocked');
        return false;
      }
      var targets = pool.filter(function (e) {
        var z = opSp.zoneOf(e.x, e.y);
        return (RT_MODE && (targetPriority(e) > 0 || rtOpBoundCover(op, e))) || op.advanced || (op.entryId === primary.id && primary.zones.indexOf(z) >= 0) ||
          (secondary && op.entryId === secondary.id && secondary.zones.indexOf(z) >= 0);
      });
      var advancedNow = false;
      if (!targets.length) {
        op.advanced = true;
        advancedNow = true;
        targets = pool;
        ev('advance', { callsign: op.callsign, opId: op.id });
      }
      if (!targets.length) return false;

      /* 选目标：谁最没遮拦、谁离得近、谁背对着我。
         同回合内已被队友瞄过的目标降权，避免四个人排队打一个残血；
         有人在拖伤员时，威胁救援路线的敌人优先。 */
      if (RT_MODE && rtOpCanPauseRoute(op)) {
        var coveredTargets = targets.filter(function (e) {
          return rtOpInFiringCover(op, e, opSp) || rtOpBoundCover(op, e);
        });
        if (coveredTargets.length) targets = coveredTargets;
      }
      var rawBest = targets[0].id;
      var rawScore = threatScore(targets[0], op);
      /* 接触目标：贴到身上的敌人（停步互射的对手） */
      var contactE = null;
      if (op.contactId) {
        for (var ci = 0; ci < targets.length; ci++) {
          if (targets[ci].id === op.contactId) { contactE = targets[ci]; break; }
        }
        if (contactE && TAC.dist(op.x, op.y, contactE.x, contactE.y) > RTC.CONTACT_D * 1.6) contactE = null;
      }
      for (var ti = 1; ti < targets.length; ti++) {
        var ts = threatScore(targets[ti], op);
        if (ts > rawScore) { rawScore = ts; rawBest = targets[ti].id; }
      }
      targets.sort(function (a, b) {
        /* v3.2 集火：被指派的两人对集火目标加权；非指派的第三人不加入
           （集火目标已有 2 人时降权，避免四人全压一个残血目标）。
           旧版是纯反集火口径（有人瞄过就降权），四人各打各的。 */
        var inPairA = focusPair && a.id === focusPair.enemyId && (op.id === focusPair.a || op.id === focusPair.b);
        var inPairB = focusPair && b.id === focusPair.enemyId && (op.id === focusPair.a || op.id === focusPair.b);
        var sa = threatScore(a, op), sb = threatScore(b, op);
        /* v3.5.0：贴到身上的目标优先——停步互射时枪口对着脸，不该转头打远处 */
        if (contactE) {
          if (a.id === contactE.id) sa += 6;
          if (b.id === contactE.id) sb += 6;
        }
        if (inPairA) sa += 2.6;
        if (inPairB) sb += 2.6;
        if (!inPairA && (focus[a.id] || 0) >= 2 && a.hp <= 4) sa -= 1.6;
        if (!inPairB && (focus[b.id] || 0) >= 2 && b.hp <= 4) sb -= 1.6;
        if (RT_MODE) {
          var supportGap = Number(rtOpBoundCover(op, b)) - Number(rtOpBoundCover(op, a));
          if (supportGap) return supportGap;
          if (rtRescueThreat(op, a)) sa += 1.3;
          if (rtRescueThreat(op, b)) sb += 1.3;
        } else if (rescueWatch) {
          if (TAC.dist(a.x, a.y, rescueWatch.x, rescueWatch.y) < 11) sa += 1.3;
          if (TAC.dist(b.x, b.y, rescueWatch.x, rescueWatch.y) < 11) sb += 1.3;
        }
        /* 宏观指令：焦点目标优先集火（最高优先，可强制全员） */
        if (RT_MODE) {
          var priorityGap = targetPriority(b) - targetPriority(a);
          if (priorityGap) return priorityGap;
          /* 自己刚命中的目标转头时，暂时抵消因失去侧后角度而掉的 0.4 分。 */
          if (!contactE && !inPairA && !inPairB) {
            if (recentShotTarget(op, a) && a.lastOpHit === op.id && faceLocked(a)) sa += 0.4;
            if (recentShotTarget(op, b) && b.lastOpHit === op.id && faceLocked(b)) sb += 0.4;
          }
        } else if (rtCmd.focusId) {
          if (a.id === rtCmd.focusId) sa += 6;
          if (b.id === rtCmd.focusId) sb += 6;
        }
        return sb - sa;
      });
      var target = null, amods, rescueCover, retreatCover, covering, p, lowChance;
      for (var pick = 0; pick < targets.length; pick++) {
        var candidate = targets[pick];
        rescueCover = RT_MODE && rtRescueThreat(op, candidate);
        retreatCover = RT_MODE && rtOpRetreatCover(op, candidate, opSp);
        var boundCover = RT_MODE && rtOpBoundCover(op, candidate);
        covering = op.boundRole === 'cover' || rescueCover || retreatCover || boundCover;
        var moving = op.moved && !(RT_MODE && rtOpCanPauseRoute(op) && rtOpInFiringCover(op, candidate, opSp));
        amods = opAttackMods(op, candidate, opSp, moving);
        p = opShotChance(op, candidate, opSp, roundIndex, advancedNow, amods, covering);
        lowChance = RT_MODE && (p < 0.20 || rtCmd.retreat);
        /* 低命中率的掩护射击每 1.5 秒最多一次，且优先保留一匣等效弹量。
           只有队友正在暴露中撤离时可以动用这份留弹。 */
        if (lowChance && (op.roundsInMag > 0 || rtCmd.retreat) &&
            (!(rescueCover || retreatCover || boundCover) || rtElapsed < (op.nextSupportShotAt || 0) ||
             (candidate.suppressed || 0) >= 0.65 || (!retreatCover && totalRounds(op) <= op.magSize))) continue;
        /* 门口等待的人把中低把握的射击机会留给受命掩护的队友。 */
        if (RT_MODE && op.doorway && op.doorway.foe === candidate && !op.route && op.roundsInMag > 0 &&
            p < GOOD_OP_SHOT && !covering && !op.contactId && targetPriority(candidate) < 2) continue;
        target = candidate;
        break;
      }
      if (!target) {
        if (RT_MODE) rtSetNoFire(op, 'lowChance');
        return false;
      }
      if (RT_MODE && (op.roundsInMag > 0 || op.spareMags > 0)) rtSetNoFire(op, null);
      /* v3.10.0 诊断：统计实际选中的目标是否命中计划优先级。
         与 prioHit（加权命中次数）对照，能区分「没加权」和「加权了但没选上」。 */
      if (PLAN.priority === 'volatile' && target.traits && target.traits.indexOf('volatile') >= 0) {
        aiDbg.prioPick = (aiDbg.prioPick || 0) + 1;
      } else if (PLAN.priority === 'armor' && (target.armorHp > 0 || (target.traits && target.traits.indexOf('armor') >= 0))) {
        aiDbg.prioPick = (aiDbg.prioPick || 0) + 1;
      } else if (PLAN.priority === 'task' && (target.behavior === 'guard' || target.behavior === 'escape')) {
        aiDbg.prioPick = (aiDbg.prioPick || 0) + 1;
      } else if (PLAN.priority === 'weak' && target.hp <= 1) {
        aiDbg.prioPick = (aiDbg.prioPick || 0) + 1;
      }
      if (target.id !== rawBest) tacStats.focusShare += 1;
      if (!RT_MODE && rescueWatch && TAC.dist(target.x, target.y, rescueWatch.x, rescueWatch.y) < 11) {
        tacStats.rescueCover += 1;
      }
      focus[target.id] = (focus[target.id] || 0) + 1;
      pressured[target.id] = true;

      if (op.roundsInMag <= 0) {
        if (op.spareMags > 0) {
          if (RT_MODE) {
            /* rtTick 管理 1.1 秒装填，补满前禁止进入射击判定。 */
            op.reloadT = RTC.RELOAD_SEC;
            ev('reload', { opId: op.id, callsign: op.callsign, ammoLeft: totalRounds(op) });
            return false;
          }
          /* 回合制回归（tactics-test）没有秒制推进，保持原有的瞬补口径 */
          op.spareMags -= 1;
          op.roundsInMag = 30;
          ev('reload', { opId: op.id, callsign: op.callsign, ammoLeft: totalRounds(op) });
        } else {
          if (RT_MODE) rtSetNoFire(op, 'outOfAmmo');
          ev('engage', {
            opId: op.id, callsign: op.callsign, target: target.label, targetShort: target.short,
            targetId: target.id, result: 'dry', shots: 0, ammoLeft: 0, depth: target.depth
          });
          addFlag(op.callsign + ' 弹药耗尽', 'bad');
          return true;
        }
      }

      if (!op.jammed && rng() < 0.045) {
        op.jammed = true;
        ev('engage', {
          opId: op.id, callsign: op.callsign, target: target.label, targetShort: target.short,
          targetId: target.id, result: 'jam', shots: 0, ammoLeft: totalRounds(op), depth: target.depth
        });
        addFlag(op.callsign + ' 枪机卡壳，火力中断一回合', 'bad');
        return true;
      }

      var burst = weaponKind(op.weapon) === 'mg' ? randInt(rng, 6, 10)
        : (weaponKind(op.weapon) === 'smg' ? randInt(rng, 4, 7) : randInt(rng, 3, 6));
      burst += Math.round(op.extraBurst || 0);
      /* v3.13.0：实时制一次判定只打一个「单发」。开火频次是旧版 3 倍，
         若每发都扣一颗子弹，60 秒战斗要打 270 发，240 发备弹撑不到一半——
         实测弹药耗尽后队员整段哑火，胜率因此暴跌 49pp。
         这里按「三次判定折一颗」扣，与旧版一次点射 1~2 发的弹耗率对齐；
         战报里的发射数也按真实弹耗计，不虚报。 */
      var shots;
      if (RT_MODE) {
        shots = 1;
        op.ammoAcc = (op.ammoAcc || 0) + 1;
        if (op.ammoAcc >= 3) {
          op.ammoAcc -= 3;
          op.roundsInMag = Math.max(0, op.roundsInMag - 1);
          op.shots += 1;
          totalFired += 1;
        }
      } else {
        shots = Math.min(burst, op.roundsInMag);
        op.roundsInMag -= shots;
        op.shots += shots;
        totalFired += shots;
      }

      if (rescueCover) tacStats.rescueCover += 1;
      if (covering) {
        target.suppressed = Math.min(1, (target.suppressed || 0) +
          0.18 * (RT_MODE ? RTC.FIRE.SUPP_SCALE : 1));
      }
      if (lowChance) op.nextSupportShotAt = rtElapsed + 1.5;
      if (RT_MODE && rtOpCanPauseRoute(op) && rtOpInFiringCover(op, target, opSp)) {
        op.firePauseRoute = op.route;
        op.firePauseUntil = rtElapsed + 0.16;
        op.moved = false;
      }
      if (RT_MODE && !faceLocked(op) && (!op.route || !op.moved)) {
        op.facing = Math.atan2(target.y - op.y, target.x - op.x);
      }

      if (rng() < p) {
        var opKind = weaponKind(op.weapon);
        var opDmg = rtShotDmg(opKind);
        /* 亲眼看见枪手才获得与锁定精确方向，否则只走实际枪声的本地通报。 */
        var seesShooter = !RT_MODE || canSense(target, op);
        if (RT_MODE && seesShooter) {
          var tsense = senseInit(target);
          tsense.known = { x: op.x, y: op.y, floor: fIdxOf(target) };
          tsense.at = rtElapsed;
          tsense.fromReport = false;
          tsense.stair = null;
          target.searchUntil = 0;
          target.returnToPost = true;
          tsense.suspect = Math.max(tsense.suspect, 8);
          tsense.react = 0;
        }
        /* v3.15.0：命中数在护甲判定之前记。
           旧版「打中甲壳但没打穿」直接 return，不计数——
           战报命中率因此系统性偏低，甲壳敌越多偏得越厉害。 */
        if (RT_MODE) target.lastOpHit = op.id;
        op.hits += 1;
        totalHits += 1;
        /* 护甲改为吸收伤害，而不是「打中一次就碎」 */
        if (target.armorHp > 0) {
          var absorbed = Math.min(target.armorHp, opDmg);
          target.armorHp -= absorbed;
          opDmg -= absorbed;
          var armorBroke = target.armorHp <= 0;
          ev('armorHit', {
            targetId: target.id, targetShort: target.short,
            armorLeft: target.armorHp, absorbed: absorbed
          });
          if (armorBroke) {
            ev('armorBreak', { targetId: target.id, targetShort: target.short });
            addFlag(target.short + ' 的甲壳被打碎', 'good');
            say('armorBreak', { opId: op.id, still: function () { return target.status === 'active'; } });
          }
          if (opDmg <= 0) {
            if (seesShooter) faceTowardSource(target, op.x, op.y);
            ev('engage', {
              opId: op.id, callsign: op.callsign, target: target.label, targetShort: target.short,
              targetId: target.id, result: 'armor', shots: shots, ammoLeft: totalRounds(op), depth: target.depth,
              targetHp: Math.max(0, target.hp), targetHpMax: target.hpMax || 3
            });
            if (RT_MODE) recordOpShot(op, target);
            return 'armor';
          }
        }
        target.hp -= opDmg;
        target.hpLost = (target.hpLost || 0) + opDmg;
        op.hitThisRound = true;
        if (seesShooter) faceTowardSource(target, op.x, op.y);
        var followUp = false;
        if (op.followUp && rng() < op.followUp) {
          target.hp -= opDmg;
          followUp = true;
        }
        /* 绕到侧后打成串：位置优势要能换成实际战果，否则「包抄」只是好看 */
        var flankStrike = false;
        if (amods.flank > 0 && target.hp > 0 && rng() < 0.45) {
          target.hp -= opDmg;
          followUp = true;
          flankStrike = true;
        }
        if (target.hp <= 0) {
          ev('engage', {
            opId: op.id, callsign: op.callsign, target: target.label, targetShort: target.short,
            targetId: target.id, result: 'down', shots: shots, ammoLeft: totalRounds(op), depth: target.depth,
            followUp: followUp, flank: flankStrike,
            targetHp: 0, targetHpMax: target.hpMax || 3
          });
          downEnemy(target);
        } else {
          ev('engage', {
            opId: op.id, callsign: op.callsign, target: target.label, targetShort: target.short,
            targetId: target.id, result: 'hit', shots: shots, ammoLeft: totalRounds(op), depth: target.depth,
            followUp: followUp, flank: flankStrike,
            targetHp: Math.max(0, target.hp), targetHpMax: target.hpMax || 3
          });
        }
      } else {
        /* 弹着点会把人压住，下一轮他更难还手。
           v3.13.0：单发频次翻三倍后这里必须同比摊薄——仍按 0.34 递增
           会让敌人在 1 秒内被压满，全队陷入「缩头→不开枪」的静默，
           实测小队失去行动能力从 106 局掉到 20 局，敌人形同消失。 */
        target.suppressed = Math.min(1, (target.suppressed || 0) +
          0.34 * (RT_MODE ? RTC.FIRE.SUPP_SCALE : 1));
        ev('engage', {
          opId: op.id, callsign: op.callsign, target: target.label, targetShort: target.short,
          targetId: target.id, result: 'miss', shots: shots, ammoLeft: totalRounds(op), depth: target.depth,
          suppressed: target.suppressed > 0.55
        });
      }
      recordOpShot(op, target);
      return true;
    }

    function recordOpShot(op, target) {
      /* 枪声通知同层听得到的敌人，交叉火力记录本次射击的角度。 */
      var reportRadius = fx.quietStep ? 0.6 : (gear.suppressor ? 0.75 : 1);
      hearNoise(op.x, op.y, op.floor, SENSE.HEAR_R * reportRadius, true);
      noteOpCross(target, op);
      if (RT_MODE) {
        op.lastShotTarget = target.id;
        op.lastShotAt = rtElapsed;
        op.lastShotFloor = op.floor;
      }
    }

    /* v3.8.3 队员交叉火力：记下「谁在什么角度打的」，供下一发算夹角。
       与敌人的 noteCrossfire 是同一套思路，但敌人那侧只数人、不算角度——
       因为玩家看不到敌人在哪一侧，只有队员的站位是玩家摆出来的。 */
    function noteOpCross(target, op) {
      if (!RT_MODE) return;
      if (!target._ocf) target._ocf = [];
      target._ocf.push({
        id: op.id, t: rtElapsed,
        a: Math.atan2(op.y - target.y, op.x - target.x)
      });
      if (target._ocf.length > 6) target._ocf.shift();
    }

    function opCrossBonus(op, target) {
      if (!RT_MODE || !target._ocf) return 0;
      var myA = Math.atan2(op.y - target.y, op.x - target.x);
      for (var i = 0; i < target._ocf.length; i++) {
        var r = target._ocf[i];
        if (r.id === op.id) continue;
        if (rtElapsed - r.t > 2.4) continue;
        var d = Math.abs(TAC.normAngle(myA - r.a)) * 180 / Math.PI;
        if (d >= 70) return 0.055;
      }
      return 0;
    }

    /* 队员对敌人的威胁度：近、暴露、刚移动过的最招打 */
    function opThreat(o, enemy) {
      var cover = spOf(enemy).coverAt(o.x, o.y, enemy.x, enemy.y);
      var d = TAC.dist(enemy.x, enemy.y, o.x, o.y);
      var s = 1 - cover * 1.6 + Math.max(0, 16 - d) * 0.05;
      s += (o.exposure || 1) * 0.4;
      if (o.moved) s += 0.15;
      return s;
    }

    /* v3.7.0 交叉火力：2.2 秒内被另一名敌人射击过的目标，第二名射手更准。
     两人从不同角度压同一个位置，躲开一边就露另一边——这是「多人围攻」
     第一次在数值上成立，以前四个敌人各打各的，只是四份独立伤害。 */
  function crossfireBonus(target, enemy) {
    if (!RT_MODE) return 0;
    var w = (target._cf || []).filter(function (r) { return (rtElapsed - r.t) < 2.2; });
    target._cf = w;
    var others = 0;
    for (var i = 0; i < w.length; i++) {
      if (w[i].id !== enemy.id) others++;
    }
    if (!others) return 0;
    return Math.min(0.085, 0.045 + Math.max(0, others - 1) * 0.025);
  }

  function noteCrossfire(target, enemy) {
    if (!RT_MODE) return;
    if (!target._cf) target._cf = [];
    target._cf.push({ id: enemy.id, t: rtElapsed });
    if (target._cf.length > 6) target._cf.shift();
  }

  function enemyShoot(enemy, roundIndex, burst) {
      if (enemy.status !== 'active' || enemy.hp <= 0) return false;
      if (enemy.hidden || enemy.stun > 0) return false;
      if (enemy.hesitated || (RT_MODE && enemy.stairT > 0)) return false;
      /* 刚发现人：抬枪、确认、再扣扳机。反应延迟只在实时制生效，
         回合制回归（tactics-test）保持原时序。 */
      if (RT_MODE) {
        var es0 = senseInit(enemy);
        if (es0.react > 0) return false;
        /* 交火节律：缩头期不扣扳机；假动作只是虚晃一枪，也不开枪 */
        if (RTC.PEEK.ON && enemy.peekOn && (enemy.peek === 'down' || enemy.feint)) return false;
      }
      /* 被弹雨压住时会缩头，这一轮不开枪 */
      if ((enemy.suppressed || 0) > 0.6 && rng() < 0.45) {
        ev('pinned', { enemyId: enemy.id, label: enemy.label, short: enemy.short });
        return false;
      }
      var enSp = spOf(enemy);
      var candidates = operators.filter(function (o) {
        if (RT_MODE) return canSense(enemy, o);
        if (!(o.status === 'ok' && o.entered && !o.outside &&
          (!MULTI || o.floor === enemy.floor) &&
          TAC.dist(enemy.x, enemy.y, o.x, o.y) <= visionBetween(enSp, enemy, o) &&
          enSp.sight(enemy.x, enemy.y, o.x, o.y))) return false;
        return true;
      });
      if (!candidates.length) return false;

      candidates.sort(function (a, b) {
        var sa = opThreat(a, enemy), sb = opThreat(b, enemy);
        /* 贴到身上的那个先打：停步互射时别转头去追远处的人 */
        if (enemy.contactId) {
          if (a.id === enemy.contactId) sa += 6;
          if (b.id === enemy.contactId) sb += 6;
        }
        return sb - sa;
      });
      var target = candidates[0];
      if (RT_MODE) {
        /* Current sight is first-hand even when the contact falls between decision beats. */
        var seenNow = senseInit(enemy);
        seenNow.known = { x: target.x, y: target.y, floor: fIdxOf(enemy) };
        seenNow.at = rtElapsed;
        seenNow.fromReport = false;
        seenNow.stair = null;
        enemy.searchUntil = 0;
        enemy.returnToPost = true;
      }

      var p = 0.39 + enemy.alert * 0.016;
      var wkind = weaponKind(enemy.weapon);
      if (wkind === 'rifle') p += 0.05;
      else if (wkind === 'smg') p += 0.02;
      else if (wkind === 'pistol') p -= 0.04;
      p += diff.enemyAcc || 0;
      p -= skillFx.enemyAcc || 0;
      p -= (target.exposureBuff || 0) * 0.2;
      /* 兵种与距离的匹配度：冲锋枪贴脸更准、拉远就废；机枪反过来。
         这一项让「站在哪」变成玩家可以干扰的事——把人逼退，压制手就软了。 */
      var prof = roleProfile(enemy);
      var gapRole = TAC.dist(enemy.x, enemy.y, target.x, target.y);
      if (gapRole <= prof.pref) p += prof.near;
      else if (gapRole > prof.pref + prof.band) p += prof.far;
      /* 交叉火力：被第二个不同射手盯上时 +4.5%~8.5% */
      p += crossfireBonus(target, enemy);
      if (suppressionWindow(roundIndex)) p -= 0.06;
      if (pressured[enemy.id]) p -= 0.05;
      if (smokeRounds > 0) p -= 0.08;
      if (gasRounds > 0) p -= 0.05;
      if (firstRound) p -= surprise * 0.012;
      if (!RT_MODE && fx.slowClock && roundIndex === 1) p *= 0.5;
      p *= formation.exposure;
      if (secondary && timing.id === 'sync') p -= 0.04;
      if (secondary && target.entryId === secondary.id) p -= 0.04;
      /* 观察窗作为主入口或支援入口都应产生暴露惩罚，
         否则「观察窗可攀爬但暴露」只对主入口成立。 */
      var windowEntry = (primary.type === 'window' && target.entryId === primary.id) ||
        !!(secondary && secondary.type === 'window' && target.entryId === secondary.id);
      if (windowEntry && !(loadout.gear && loadout.gear.ladder) && !fx.foldEntry) p += 0.05;
      if (loadout.gear && loadout.gear.heavyArmor) p -= 0.02;
      if (loadout.gear && loadout.gear.breachShield && suppressionWindow(roundIndex)) p -= 0.05;
      /* 队员有没有掩体、有没有被绕到侧后，直接改敌人命中 */
      var dmods = TAC.defenseMods(enSp, target, enemy);
      p -= dmods.cover;
      p += dmods.flank;
      /* 暗区惩罚：射手或目标任一方处于暗区，命中 −15%（仅多层布局有暗区） */
      if (MULTI && (inDarkZone(enSp, enemy.x, enemy.y) || inDarkZone(enSp, target.x, target.y))) {
        p -= RTC.DARK_ACC;
      }
      /* 跃进中的队员有队友压着对面，暴露面更小 */
      if (target.boundRole === 'move') p -= 0.04;
      /* 自己被打得抬不起头时更准不了；反过来，被压住的敌人也打不准 */
      p -= (enemy.suppressed || 0) * 0.08;
      p += (target.suppressed || 0) * 0.05;
      /* 第二串是压着扳机扫的，精度不如第一串 */
      if (burst) p *= 0.72;
      /* 敌命中率倍率随敌量自适应：敌 4+ 时每敌命中率同步下调，
         与开火节奏 crowd 衰减一起构成「人多火力散」的承伤曲线 */
      if (RT_MODE) p *= (MULTI ? 0.37 : (enemies.length >= 4 ? 0.35 : RTC.EN_ACC_MULT));
      p = clamp(p, 0.04, 0.55);
      /* 难度命中乘算（步骤 6）：放在 clamp 之后才不会被上限吃掉 */
      if (diff.accMul && diff.accMul !== 1) p = clamp(p * diff.accMul, 0.04, 0.72);
      if (target.careerEffects.downed === true) p = Math.min(p + 0.03, diff.accMul && diff.accMul !== 1 ? 0.72 : 0.55);

      /* 记下这次开火，供其他敌人算交叉火力（无论中不中，子弹已经压过来了） */
      noteCrossfire(target, enemy);
      if (RT_MODE && !enemy.route) {
        enemy.coverShotId = target.id;
        enemy.coverShotAt = rtElapsed;
        enemy.coverShotFloor = fIdxOf(enemy);
      }

      if (rng() < p) {
        /* 命中不再掷「生/死」，只算这一发打掉多少血 */
        var foeKind = weaponKind(enemy.weapon);
        var dmg = rtShotDmg(foeKind, true);
        /* v3.13.0：单发口径下 ±1 修正不能再按整点加——那不是修正，
           是把伤害翻倍。按 1/3 概率落地，期望与旧版的三点制一致。 */
        var dfr = RT_MODE ? RTC.FIRE.DMG_FRAC : 1;
        /* 贴脸更疼：6 单位以内 +1，让「保持距离」在数值上有回报 */
        var gapE = TAC.dist(enemy.x, enemy.y, target.x, target.y);
        if (gapE < 10) dmg += rng() < dfr ? 1 : 0;
        if (loadout.gear && loadout.gear.heavyArmor) dmg -= rng() < dfr ? 1 : 0;
        if (loadout.gear && loadout.gear.breachShield && suppressionWindow(roundIndex)) {
          dmg -= rng() < dfr ? 1 : 0;
        }
        if (formation.id === 'bounding') dmg -= 0.5 * dfr;
        /* 难度直接加在这一发上：高压/收容失效的子弹更沉 */
        if (diff.dmgBonus && rng() < diff.dmgBonus) dmg += rng() < dfr ? 1 : 0;
        /* 难度伤害乘算（步骤 6）：先乘后取整，保证收容失效每发都更沉 */
        if (diff.dmgMul && diff.dmgMul !== 1) dmg = dmg * diff.dmgMul;
        dmg = stochasticRound(dmg) * target.hpScale;

        var originalTarget = target;
        var guardian = sacrificeRecipient(target);
        if (guardian) {
          logSacrifice(guardian, [target], dmg);
          target = guardian;
        }
        var savedBy = null;
        /* 专属技能：把这一发压成擦伤，留 1 点血 */
        if (target.hp - dmg <= 0 && target.woundSave) {
          target.woundSave = false;
          target.woundSaveUsed = true;
          dmg = Math.max(0, target.hp - target.hpScale);
          savedBy = 'skill';
          ev('skillProc', {
            opId: target.id,
            callsign: target.callsign,
            name: target.skill ? target.skill.name : '专属技能',
            text: target.callsign + ' 硬吃下这一发，把冲击卸到护具上。'
          });
        }
        /* 共生甲壳：同样只保到 1 点，但代价是旧伤 */
        if (target.hp - dmg <= 0 && fx.symbiote && !symbioteUsed && target.id === fx.symbiote.opId) {
          symbioteUsed = true;
          dmg = Math.max(0, target.hp - target.hpScale);
          savedBy = 'symbiote';
          specialUsed('symbiote', fx.symbiote.name, '甲壳吸收了致命冲击，' + target.callsign + ' 继续行动。', 'warn');
        }

        if (guardian) transferredDamageScore(guardian, originalTarget, dmg);
        target.hp -= dmg;
        target.hpLost += dmg;
        target.suppressed = Math.min(1, (target.suppressed || 0) +
          0.5 * (RT_MODE ? RTC.FIRE.EN_SUPP_SCALE : 1));
        if (!guardian) faceTowardSource(target, enemy.x, enemy.y); /* 中弹回头：下一帧就朝枪声来向 */

        if (target.hp <= 0) {
          target.hp = 0;
          target.status = 'downed';
          if (RT_MODE) rtCasualtyChanged = true;
          target.bleedOut = bleedBudget();
          /* 第二次倒地必须重新走完整流程，否则会跳过流血结算 */
          target.reviving = false;
          target.dragDone = false;
          /* v3.5.2 荣誉榜：每次倒地都覆盖来源，最终阵亡时记的是最后一次被打倒的人 */
          target.downBy = enemy.label || enemy.short || enemy.name || null;
          target.downCause = 'gunfire';
          target.downFloor = typeof target.floor === 'number' ? target.floor : 0;
          ev('downed', {
            opId: target.id,
            callsign: target.callsign,
            role: target.role,
            source: enemy.label,
            sourceId: enemy.id,
            protectedOpId: guardian ? originalTarget.id : undefined,
            bleedOut: bleedBudget()
          });
          addFlag(target.callsign + ' 倒地，' + (RT_MODE ? '90 秒' : BLEED_ROUNDS + ' 回合') + '内需救援', 'bad');
        } else {
          ev('wound', {
            opId: target.id,
            callsign: target.callsign,
            dmg: dmg,
            hp: target.hp,
            hpMax: target.hpMax,
            source: enemy.label,
            sourceId: enemy.id,
            protectedOpId: guardian ? originalTarget.id : undefined,
            saved: savedBy
          });
          if (savedBy === 'skill') addFlag(target.callsign + ' 以专属技能稳住身形', 'good');
          /* 急救包：血量掉到一半以下自动使用，只响一次 */
          if (loadout.gear && loadout.gear.medkit && !medkitUsed && target.hp <= target.hpMax * 0.5) {
            medkitUsed = true;
            var hpBefore = target.hp;
            target.hp = Math.min(target.hpMax, target.hp + MEDKIT_HEAL * target.hpScale);
            ev('medkit', {
              opId: target.id, callsign: target.callsign,
              heal: target.hp - hpBefore, hp: target.hp, hpMax: target.hpMax
            });
            addFlag('急救包为 ' + target.callsign + ' 止住了出血', 'good');
          }
        }
        return true;
      }
      /* 机枪压得更狠：压制手的意义是让对方抬不起头，不只是掉血 */
      var supAdd = (weaponKind(enemy.weapon) === 'mg' ? 0.34 : 0.2) *
        (RT_MODE ? RTC.FIRE.EN_SUPP_SCALE : 1);
      target.suppressed = Math.min(1, (target.suppressed || 0) + supAdd);
      /* v3.13.0：敌人打偏也要有「开过枪」的形迹。
         旧版只有命中才发事件，玩家看到的敌方火力不足实际射速的两成，
         中间大段静默——这是「像回合制」最重的一条。事件里不带宽高信息，
         渲染层按目标方位随机偏移画弹道，不透露精确落点。 */
      /* 不掷骰：每多发一次 rng() 都会推移整条随机序列，平衡读数就没法跨版本比较。
         实测敌方 miss 只有 0.6 次/秒，全画也远低于特效预算。 */
      if (RT_MODE) {
        ev('enemyShot', {
          shooterId: enemy.id,
          targetId: target.id,
          /* 这个字段不能叫 kind：ev() 会把 data 逐键覆盖到事件对象上，
             叫 kind 会把事件类型本身改成武器名，渲染层永远收不到。 */
          weapon: weaponKind(enemy.weapon),
          gap: Math.round(TAC.dist(enemy.x, enemy.y, target.x, target.y) * 10) / 10
        });
      }
      return false;
    }

    var allEnemiesDown = false;

    /* ================= v3.0 实时引擎驱动（步骤 1：纯逻辑层） =================
       与回合制共享全部结算函数（射击/命中/掩体/流血/技能/敌 AI），
       差异仅在驱动方式：2 秒决策拍 + 秒制连续结算 + 射击冷却。
       RNG 同源（mulberry32 + 固定步长），headless 快进结果确定可复现。
       步骤 3：hold 会话句柄——渲染层按帧 step/drain，引擎不再一次跑完。 */
    if (opts.realtime) {
      rtPrepare();
      if (opts.hold) return rtSession();
      while (!rtDone) rtStepOnce(RTC.STEP);
      return rtFinish();
    }

    var rtDone = false;
    var rtCasualtyChanged = false;
    var rtResult = null;
    var rtTimeLimit = RTC.TIME_LIMIT;
    var rtAcc = 0;
    var rtDrainIdx = 0;

    function rtPrepare() {
      rtStart = time;
      rtElapsed = 0;
      beatAcc = 0;
      rtBeat = 0;
      rtDone = false;
      rtResult = null;
      rtAcc = 0;
      rtDrainIdx = 0;
      reportQ.length = 0;
      aiCfg = buildAiCfg(diff);
      aiDbg.pairAim = 0; aiDbg.pairHit = 0;
      aiDbg.flankTry = 0; aiDbg.flankSend = 0;
      aiDbg.noFront = 0; aiDbg.frontFar = 0;
      aiDbg.noFree = 0; aiDbg.offSpot = 0; aiDbg.dEnBad = 0; aiDbg.noSight = 0; aiDbg.noPath = 0;
      aiDbg.gearThrows = 0; aiDbg.containCand = 0; aiDbg.containNoOp = 0;
      gearPrevActive = 0; gearStallAt = 0; gearNextAt = 0;
      /* 守军规模按「进场时的人数」算，不是按「现在还剩几个」：
         八个人的据点打成三个，不会突然变成拆不开阵的小队。
         注意：rtPrepare 时敌人可能还没建出来（enemies 为空），
         所以这里只做初值，真正的兜底在 rtTick 首帧。 */
      rtEnemyTotal = enemies.length;
      /* 秒制计时器（回合制计时变量保持原值，结算字段按模式读取）
         多层：目标在深层，撤离/追击窗口按层数放宽（跨层 3s/跳 + 逐层清剿） */
      /* 看护计时器必须以 hostage 存在为前提。
         此前只看 guardTimer，非救援任务里一旦出现 guard 行为的敌人，
         计时器仍会启动，归零时 rtTimers 直接写 hostage.status → null 崩溃。
         正常生成不会产生这种组合，但任何把 guard 当通用行为用的改动都会踩到。 */
      rtGuardSec = (hostage && guardTimer !== null)
        ? RTC.GUARD_BASE + enemies.length * RTC.GUARD_PER_ENEMY : null;
      rtEscapeSec = escapeTimer !== null ? escapeTimer * (RTC.ESCAPE_BASE + enemies.length * RTC.ESCAPE_PER_ENEMY) : null;
      if (MULTI && rtEscapeSec !== null) rtEscapeSec += 60 * mission.floors.length;
      /* 多层：时长上限随总敌量缩放（敌 28s/个口径），单层保持 RTC 值 */
      /* 难度时限乘算（步骤 6）：标准档略宽，高难度压缩搜剿窗口 */
      var tMul = diff.timeMul || 1;
      rtTimeLimit = MULTI
        ? clamp(Math.round(Math.min(780, 180 + enemies.length * 34) * tMul), 200, 780)
        : Math.round(RTC.TIME_LIMIT * tMul);
      /* 多层连续作战会累积损耗（≈2.5 场单层），敌血按层数深度降档，
         保持与单层基准同压力量级（精校准在步骤 6）。
         单层：敌血倍率随敌量自适应——团队火力输出近似恒定，
         敌量 4+ 时若仍按 ×6 会把总承伤量推到必败区（实测全灭率 63~100%）。
         以 belfry 基准（3.2 敌 × 6）恒定总血量：hpMult ≈ 19.2 / 敌量，
         上限保持原校准值 6，下限 2.5 防止低敌量局崩盘式缩血。 */
      var hpMult = MULTI ? 3 * (diff.hpMul || 1)
        : Math.min(RTC.EN_HP_MULT, Math.max(2.5, 19.2 / enemies.length)) * (diff.hpMul || 1);

      /* 冷却制下拉长战斗：敌血量/甲壳按倍率重校（突入前狙击已结算完毕） */
      enemies.forEach(function (e) {
        e.hp = Math.round(e.hp * hpMult);
        e.hpMax = Math.round((e.hpMax || 6) * hpMult);
        /* 装甲单独限幅 ×3：装甲的职能是「额外 N 次命中的吸收」，
           不随血量倍率放大——否则高倍率下甲壳敌成为无效输出黑洞
           （每次命中被甲吸干，实测双甲壳夜战局胜率 <15%） */
        /* v3.13.0：单发口径下护甲也要同比缩。6 点甲在 1 点/发的节奏里
           等于「前六发白打」，观感是打不动；减半后仍是明确的额外承伤。 */
        if (e.armorHp > 0) {
          e.armorHp = Math.max(1, Math.round(e.armorHp * Math.min(hpMult, 3) *
            (RT_MODE ? RTC.FIRE.ARMOR_SCALE : 1)));
        }
      });

      /* 战斗内道具库存 = 配发数。突入前投掷属于「门口那一手」，
         是额外携带，不占用战斗内可下达的库存，否则简报默认带 1 颗烟雾时
         战斗内道具面板会直接空仓、宏观指令失去一整条维度。 */
      rtGearLeft = {};
      Object.keys(loadout.throwables || {}).forEach(function (id) {
        var qty = loadout.throwables[id] || 0;
        if (qty > 0) rtGearLeft[id] = qty;
      });

      rtSnMag = sniperUnit ? sniperMagSize() : 0;
      if (sniperUnit) {
        ev('sniperReady', {
          callsign: sniperUnit.callsign || 'OW',
          name: sniperUnit.name || '',
          mag: rtSnMag,
          charge: sniperChargeSec()
        });
      }

      operators.forEach(function (o) {
        /* v3.13.0：首次开火等待从 1.4~2.6 秒压到 0.3~1.7 秒。
           下限定在 0.3 秒：破门后不该有两三秒完全没枪火；
           上限拉到 1.7 秒（约两个射击周期）：四个人的首发必须落在
           不同拍子上，否则破门后第一轮是齐射——那正是「回合制」的形状。 */
        o.fireCd = 0.3 + rng() * 1.4;
        o.magSize = 60;
        o.roundsInMag = 60;
        /* v3.13.0：单发判定把每次点射的弹耗压到 1/3 颗，但开火频次
           翻三倍，长局（P90 115 秒）仍会打空 240 发。备弹 3→5 个弹匣，
           让「打到后半段没子弹」不再成为隐性败因。 */
        o.spareMags = o.spareMags + 4;
      });
      enemies.forEach(function (e) { e.fireCd = 1.2 + rng() * 1.6; });
    }

    /* 记录最后一个固定步之前的姿态，供画面按剩余时间插值。 */
    function rememberRenderPose(unit) {
      unit.renderX = unit.x;
      unit.renderY = unit.y;
      unit.renderFloor = unit.floor || 0;
      unit.renderFacing = unit.faceShow == null ? (unit.facing || 0) : unit.faceShow;
    }

    function rtRenderPoses(visit, exact) {
      var amount = exact || rtDone ? 1 : Math.min(1, rtAcc / RTC.STEP);
      function render(unit, id) {
        var floor = unit.floor || 0;
        var facing = unit.faceShow == null ? (unit.facing || 0) : unit.faceShow;
        var dx = unit.x - unit.renderX, dy = unit.y - unit.renderY;
        var interpolate = amount < 1 && floor === unit.renderFloor && Math.abs(dx) + Math.abs(dy) <= 14;
        visit(id, floor,
          interpolate ? unit.renderX + dx * amount : unit.x,
          interpolate ? unit.renderY + dy * amount : unit.y,
          interpolate ? unit.renderFacing + TAC.normAngle(facing - unit.renderFacing) * amount : facing);
      }
      for (var i = 0; i < operators.length; i++) render(operators[i], operators[i].id);
      for (var j = 0; j < enemies.length; j++) render(enemies[j], enemies[j].id);
      if (hvt) render(hvt, 'HVT');
      if (hostage) render(hostage, 'HOSTAGE');
    }

    /* 推进 dt 秒（内部按固定步长切分）；终局条件到点即止 */
    function rtStepOnce(dt) {
      if (rtDone) return;
      rtAcc += (typeof dt === 'number' && dt > 0 ? dt : RTC.STEP);
      var guard = 0;
      while (rtAcc >= RTC.STEP && !rtDone && guard++ < 240) {
        rtAcc -= RTC.STEP;
        operators.forEach(rememberRenderPose);
        enemies.forEach(rememberRenderPose);
        if (hvt) rememberRenderPose(hvt);
        if (hostage) rememberRenderPose(hostage);
        rtTick(RTC.STEP);
        if (failed && !rtHasCasualtyResponse(true)) { rtDone = true; break; }
        if (activeEnemies().length === 0) {
          allEnemiesDown = true;
          if (!RESCUE_OBJECTIVE && !rtCmd.retreat && !rtHasCasualtyResponse()) { rtDone = true; break; }
        }
        if (!failed && RESCUE_OBJECTIVE && hostage.status === 'extracted' && !rtHasCasualtyResponse()) {
          rtDone = true;
          break;
        }
        if (operators.every(function (o) { return o.status !== 'ok'; })) {
          failed = true;
          failReason = '小队失去行动能力';
          ev('teamDown', {});
          rtDone = true;
          break;
        }
        /* 全队离场后立即结算。局部拖撤也可能带走最后一名可行动队员。 */
        if (operators.every(function (o) {
          return o.status !== 'ok' || (o.outside && (rtCmd.retreat || o.withdrawn));
        })) {
          if ((RESCUE_OBJECTIVE ? hostage.status !== 'extracted' : !allEnemiesDown) || failed) {
            if (!failed) failReason = '小队主动撤离，目标未达成';
            failed = true;
          }
          ev('retreatDone', {});
          rtDone = true;
          break;
        }
      }
      if (rtElapsed >= rtTimeLimit && !((RESCUE_OBJECTIVE ? hostage.status === 'extracted' : allEnemiesDown) && rtHasCasualtyResponse()) &&
          !rtHasEvacuation()) rtDone = true;
    }

    /* 结束收尾：超时判定 + 目标结算（幂等） */
    function rtFinish() {
      if (!failed && (RESCUE_OBJECTIVE ? hostage.status !== 'extracted' : !allEnemiesDown) && rtElapsed >= rtTimeLimit) {
        failed = true;
        failReason = RESCUE_OBJECTIVE ? '救援超时，人质未能撤离' : '清剿超时，残敌仍具威胁';
        ev('timeout', {});
      }
      rtDone = true;
      if (!rtResult) rtResult = settle();
      return rtResult;
    }

    /* 实时渲染会话句柄：app.js 按帧驱动（步骤 3） */
    function rtSession() {
      return {
        hold: true,
        realtime: true,
        valid: true,
        mission: mission,
        plan: plan,
        loadout: loadout,
        step: rtStepOnce,
        done: function () { return rtDone; },
        drain: function () {
          var out = events.slice(rtDrainIdx);
          rtDrainIdx = events.length;
          return out;
        },
        result: function () { if (!rtResult) rtFinish(); return rtResult; },
        snapshot: stateSnapshotNow,
        renderPoses: rtRenderPoses,
        elapsed: function () { return rtElapsed; },
        timeLimit: function () { return rtTimeLimit; },
        guardSec: function () { return RESCUE_OBJECTIVE && !hostageFound && !rtWarnedG ? null : rtGuardSec; },
        escapeSec: function () { return rtEscapeSec; },
        viewFloor: function () { return opMainFloor(); },
        /* ---------- 宏观指令（步骤 5 · 决策 #6） ----------
           全部为幂等设置，暂停期间调用，恢复后原子生效。 */
        setPosture: function (id) {
          if (['assault', 'balanced', 'cautious'].indexOf(id) < 0) return rtCmd.posture;
          rtCmd.posture = id;
          ev('cmd', { what: 'posture', value: id });
          return rtCmd.posture;
        },
        setFocus: function (enemyId) {
          if (!enemyId) { rtCmd.focusId = null; return true; }
          var found = false;
          activeEnemies().forEach(function (e) {
            if (e.id === enemyId && !e.hidden) found = true;
          });
          if (!found) return false;
          rtCmd.focusId = enemyId;
          ev('cmd', { what: 'focus', value: enemyId });
          return true;
        },
        gearOrder: function (opId, type, targetId) {
          if (!getThrowable(type)) return { ok: false, msg: '未知投掷物' };
          if (!(rtGearLeft[type] > 0)) return { ok: false, msg: '库存不足' };
          var op = null;
          operators.forEach(function (o) { if (o.id === opId) op = o; });
          if (!op || op.status !== 'ok' || !op.entered || op.outside) {
            return { ok: false, msg: '该队员当前无法投掷' };
          }
          rtGearQueue.push({ opId: opId, type: type, targetId: targetId || null });
          return { ok: true };
        },
        /* 收容：传 enemyId 指派，传 null 撤销。只接受满足条件的活动目标。 */
        setContain: function (enemyId) {
          if (!enemyId) {
            autoContainId = null;
            rtCmd.containId = null;
            containAutoOff = true;
            return true;
          }
          var found = null;
          enemies.forEach(function (e) { if (e.id === enemyId) found = e; });
          if (!enemyContainable(found)) return false;
          containAutoOff = false;
          autoContainId = null;
          rtCmd.containId = enemyId;
          rtCmd.containLabel = found.short || found.label || '';
          ev('cmd', { what: 'contain', value: enemyId });
          return true;
        },
        canContain: function (enemyId) {
          var found = null;
          enemies.forEach(function (e) { if (e.id === enemyId) found = e; });
          return enemyContainable(found);
        },
        setRetreat: function (on) {
          if (!on && rtCmd.retreat) {
            autoRetreatOff = true;
            operators.forEach(function (o) {
              if (o.evacTarget) rtClearEvacuation(o);
              else if (o.routeReason === 'retreat') rtClearRetreatRoute(o);
            });
          }
          rtCmd.retreat = !!on;
          ev('cmd', { what: 'retreat', value: !!on });
          return rtCmd.retreat;
        },
        commands: function () {
          return {
            posture: rtCmd.posture,
            focusId: rtCmd.focusId,
            retreat: !!rtCmd.retreat,
            containId: rtCmd.containId,
            containLabel: rtCmd.containLabel,
            gear: Object.assign({}, rtGearLeft),
            pending: rtGearQueue.length
          };
        }
      };
    }

    /* 突入组所在层（首个已入场队员；全在楼外时取首层） */
    function opMainFloor() {
      for (var i = 0; i < operators.length; i++) {
        if (operators[i].status === 'ok' && operators[i].entered) return operators[i].floor || 0;
      }
      return 0;
    }

    /* v3.13.0 单发伤害口径：实时模式把表值除以 3（步枪 3→1、霰弹 5→2），
       冷却用「新伤害/原伤害」反推，保证每把武器的期望 DPS 守恒。
       回合制路径完全不受影响。 */
    function rtShotDmg(kind, isEnemy) {
      var base = WEAPON_DMG[kind] || 3;
      if (!RT_MODE) return base;
      if (isEnemy) {
        /* 敌人侧不拆单发：按 EN_DMG_MULT 缩（3→2），间隔同比压缩。
           拆单发（每发 1 点）会让「命中即压制」的频率翻三倍，
           队员被压到抬不起头，平衡极难守住。 */
        if (!RTC.FIRE.EN_SPLIT) {
          /* 返回浮点，由命中结算处的 stochasticRound 决定这一发落 1 还是 2 点。
             取整放在这里会把 1.56 锁成 2，等于把伤害抬高三成。 */
          var et = (RTC.FIRE.EN_TUNE && RTC.FIRE.EN_TUNE[diff.id]) || 1;
          return Math.max(1, base * (RTC.FIRE.EN_DMG_MULT || 1) * et);
        }
        var tune = (RTC.FIRE.EN_TUNE && RTC.FIRE.EN_TUNE[diff.id]) || RTC.FIRE.EN_DMG_MULT || 1;
        return Math.max(1, base / RTC.FIRE.DMG_DIV * tune);
      }
      return Math.max(1, Math.round(base / RTC.FIRE.DMG_DIV));
    }

    /* 冷却按伤害比例缩放：伤害砍到 1/3，冷却也压到 1/3，DPS 不变。
       取整会让 5→2、6→2 这类武器略有偏差（2/5 与 2/6），
       用实际伤害比例而不是固定 1/3，把偏差吃掉。 */
    function rtCdScale(kind) {
      if (!RT_MODE) return 1;
      var base = WEAPON_DMG[kind] || 3;
      return rtShotDmg(kind) / base;
    }

    /* 随机取整：整数部分保底，小数部分按概率进位，期望严格等于原值。
       单发口径下必须用它——round(1.35) 会把高难度的伤害乘算直接抹平，
       实测收容失效胜率因此虚高 31pp。 */
    function stochasticRound(v) {
      var b = Math.floor(v);
      return Math.max(1, b + (rng() < v - b ? 1 : 0));
    }

    function rtOpCd(op, absorbed) {
      var kind = weaponKind(op.weapon);
      var base = RTC.OP_CD[kind] || 2.4;
      /* 补记全吸收射击的标准间隔，避免该分支新增战斗随机数消耗。 */
      var jitter = absorbed ? 1 : 0.85 + rng() * 0.3;
      return base * rtCdScale(kind) * jitter;
    }

    function rtEnCd(en) {
      var kind = weaponKind(en.weapon);
      var base = RTC.EN_CD[kind] || 3.2;
      /* 敌量 ≥4 时火力协同衰减（互相遮挡射界/指挥混乱），削平敌量
         3→4 的承伤悬崖：每多 1 敌节奏放慢 38%。敌 3 局保持基准不变。 */
      var crowd = 1 + Math.max(0, enemies.length - 3) * (diff.crowdMul == null ? 0.38 : diff.crowdMul);
      /* 兵种节奏：冲锋手快、压制手慢 */
      var prof = roleProfile(en);
      /* 难度射速乘算（步骤 6）：高难度敌人压枪更紧，冷却更短。
         抖动从 0.85~1.15 放宽到 0.78~1.24：窄区间会让同时破门的敌人
         在几轮后重新同步，形成「一波齐射、集体静默」的脉冲。
         v3.8.3：交火节律把可开火窗口压到四成多，冷却同比压缩
         （PEEK.CD_MUL），否则敌人实际射速会掉到旧版六成。 */
      /* 多层标准档给新出现的协同火力留出脱险窗口。 */
      var pressureCd = RT_MODE && MULTI && diff.id === 'standard' ? 1.65 : 1;
      return base * (RTC.FIRE.EN_SPLIT === false ? 1 : rtCdScale(kind)) *
        (RT_MODE ? RTC.FIRE.EN_CD_EXTRA : 1) * prof.cd * crowd * pressureCd * (diff.cdMul || 1) *
        (0.78 + rng() * 0.46) * (RT_MODE && RTC.PEEK.ON && en.peekOn ? RTC.PEEK.CD_MUL : 1);
    }

    /* ---------- 狙击支援（步骤 4 · 4+1 槽位） ----------
       场外高点自动支援：每 20 秒充能一发（「冷膛」16 秒），
       自动选择最高价值目标，必中。常规敌一发失能；
       甲壳/精英/BOSS 伤害减半（「弱点标定」0.6 倍）。
       HVT 类目标只压制不击杀（capture 任务需活捉）。
       无合格目标时保留满充能，等目标出现立即开火。 */
    function sniperChargeSec() {
      /* 多层局战斗 3~5 分钟：20 秒一发会把胜率推到 85%+（实测 +45pp），
         追加 8 秒让狙击保持「关键时刻」定位；冷膛技能仍然 −4 秒 */
      var base = RTC.SNIPER_CHARGE + (MULTI ? RTC.SNIPER_MULTI_EXTRA : 0);
      if (sniperSkillId === 'coldBore') base -= 4;
      return Math.max(8, base);
    }

    /* 候选池：全层可见敌 + 未撤离的 HVT（场外高点不受暗区/视距限制）。
       高价值目标（看护/机枪/甲壳/精英/BOSS/HVT）打分加权优先；
       弹药是任务级上限（单层 3 发 / 多层 层数+1 发），
       靠弹量而不是靠等待压强度——「强效低频」的量化阀门。 */
    function rtSniperCandidates() {
      var out = [];
      activeEnemies().forEach(function (e) {
        if (!e.hidden && e.id !== rtCmd.containId) out.push(e);
      });
      if (hvt && hvt.status === 'active' && !hvt.escaped && !hvt.captured) out.push(hvt);
      return out;
    }

    function rtSniperPickBest(pool) {
      var best = null, bestScore = -1e9;
      for (var i = 0; i < pool.length; i++) {
        var s = sniperScoreOf(pool[i], hvt);
        if (s > bestScore) { bestScore = s; best = pool[i]; }
      }
      return best;
    }

    function rtSniperPick() {
      return rtSniperPickBest(rtSniperCandidates());
    }

    /* 任务级弹量：单层 3 发；多层每层追加 1 发（每层一次架枪机会） */
    function sniperMagSize() {
      return RTC.SNIPER_MAG + (MULTI ? (mission.floors.length - 1) * RTC.SNIPER_MAG_EXTRA : 0);
    }

    function rtSniperShot(tgt) {
      rtSnT = 0;
      rtSnMag = Math.max(0, rtSnMag - 1);
      rtSniperShots += 1;
      var isHvt = (tgt === hvt);
      var floorIdx = tgt.floor || 0;
      var floorName = MULTI && mission.floors && mission.floors[floorIdx] ? mission.floors[floorIdx].name : '';
      var snCallsign = sniperUnit ? (sniperUnit.callsign || 'OW') : '观察手';

      if (isHvt) {
        /* 载体只压制不击杀：stun 期间撤离计时暂停（rtTimers 已按 stun 判断） */
        tgt.stun = Math.max(tgt.stun || 0, 5);
        rtSniperPins += 1;
        ev('sniperShot', {
          callsign: snCallsign, result: 'pin',
          targetId: 'HVT', targetShort: tgt.label || '高价值目标', name: tgt.name,
          x: tgt.x, y: tgt.y, floor: floorIdx, floorName: floorName
        });
        addFlag('狙击支援压住了' + (tgt.label || '高价值目标') + '，其撤离计时暂停 5 秒', 'good');
        return;
      }

      var armored = (tgt.armorHp > 0) || !!tgt.isBoss || !!tgt.elite;
      var killed = false, dmg = 0;
      if (armored) {
        var mult = sniperSkillId === 'weakPoint' ? 0.6 : RTC.SNIPER_ARMOR_MULT;
        dmg = Math.max(2, Math.round((tgt.hpMax || 6) * mult));
        tgt.hp -= dmg;
        if (tgt.hp <= 0) {
          killed = true;
          downEnemy(tgt, { silent: true });
        } else {
          /* 狙击弹从楼外来：幸存者朝最近的突入口方向转身找枪口 */
          var snEntry = primary || (mission.entries && mission.entries[0]);
          if (snEntry) faceTowardSource(tgt, snEntry.x, snEntry.y);
        }
      } else {
        dmg = tgt.hp;
        killed = true;
        downEnemy(tgt, { silent: true });
      }
      if (killed) {
        rtSniperKills += 1;
        if (tgt.isBoss) rtSniperBossDown = true;
      }
      ev('sniperShot', {
        callsign: snCallsign,
        result: killed ? 'kill' : 'armor',
        targetId: tgt.id, targetShort: tgt.short || tgt.label,
        dmg: dmg, x: tgt.x, y: tgt.y, floor: floorIdx, floorName: floorName
      });
      addFlag(killed
        ? '狙击支援：' + (tgt.short || tgt.label) + ' 被一发带倒'
        : '狙击支援：' + (tgt.short || tgt.label) + ' 硬吃一发（−' + dmg + '）',
        killed ? 'good' : 'info');
    }

    /* ---------- 宏观指令：道具投掷（步骤 5） ----------
       暂停时指定「某队员 → 某投掷物 → 目标区域」，恢复后下一决策拍执行。
       与突入前投掷共用效果语义（秒制），但由玩家在战斗中临机下达。 */
    function rtGearStrike(order) {
      var type = order && order.type;
      var item = getThrowable(type);
      if (!item) return { ok: false, msg: '未知投掷物' };
      if (!(rtGearLeft[type] > 0)) return { ok: false, msg: '库存不足' };
      var op = null;
      operators.forEach(function (o) { if (o.id === order.opId) op = o; });
      if (!op || op.status !== 'ok' || !op.entered || op.outside) {
        return { ok: false, msg: '该队员当前无法投掷' };
      }
      var tgt = null;
      if (order.targetId) {
        activeEnemies().forEach(function (e) { if (e.id === order.targetId) tgt = e; });
      }
      if (!tgt) tgt = nearestEnemyOf(op);
      if (!tgt || tgt.status !== 'active' || tgt.hidden) {
        return { ok: false, msg: '没有可投掷的目标' };
      }
      if (MULTI && tgt.floor !== op.floor) return { ok: false, msg: '目标不在同一层' };
      var d = TAC.dist(op.x, op.y, tgt.x, tgt.y);
      if (d > 22) return { ok: false, msg: '超出投掷距离' };

      rtGearLeft[type] -= 1;
      var stunnedIds = [], killedIds = [];
      var R = 6.5;

      function inBlast(e) {
        return e && e.status === 'active' && !e.hidden &&
          (!MULTI || e.floor === tgt.floor) &&
          TAC.dist(e.x, e.y, tgt.x, tgt.y) <= R;
      }

      if (type === 'flash') {
        enemies.forEach(function (e) {
          if (inBlast(e)) { e.stun = Math.max(e.stun || 0, 6); stunnedIds.push(e.id); }
        });
        if (hvt && hvt.status === 'active' && TAC.dist(hvt.x, hvt.y, tgt.x, tgt.y) <= R) {
          hvt.stun = Math.max(hvt.stun || 0, 6);
          stunnedIds.push('HVT');
        }
        addFlag(op.callsign + ' 投出闪光弹，压制 ' + stunnedIds.length + ' 个目标', 'good');
      } else if (type === 'emp') {
        enemies.forEach(function (e) {
          if (inBlast(e)) { e.stun = Math.max(e.stun || 0, 7); stunnedIds.push(e.id); }
        });
        if (hvt && hvt.status === 'active' && TAC.dist(hvt.x, hvt.y, tgt.x, tgt.y) <= R) {
          hvt.stun = Math.max(hvt.stun || 0, 7);
          stunnedIds.push('HVT');
        }
        addFlag(op.callsign + ' 投出电磁脉冲，' + stunnedIds.length + ' 个信号短时瘫痪', 'good');
      } else if (type === 'smoke') {
        smokeRounds = Math.max(smokeRounds, 12);
        addFlag(op.callsign + ' 投出烟幕，射界被遮蔽', 'info');
      } else if (type === 'teargas') {
        gasRounds = Math.max(gasRounds, 12);
        addFlag(op.callsign + ' 投出催泪瓦斯，目标区持续扩散', 'info');
      } else if (type === 'frag') {
        enemies.forEach(function (e) {
          if (inBlast(e) && rng() < 0.8) { killedIds.push(e.id); downEnemy(e); }
        });
        /* 爆破风险：人质/抓捕目标在覆盖圈内按概率误伤（与突入前同口径） */
        if (hostage && hostage.status === 'safe' && (!RESCUE_OBJECTIVE || hostage.floor === tgt.floor) &&
            TAC.dist(hostage.x, hostage.y, tgt.x, tgt.y) <= R && rng() < 0.45) {
          hostage.status = 'dead';
          ev('hostageDown', { cause: 'frag' });
          failed = true; failReason = '人质在破片手雷中死亡。';
        }
        if (hvt && hvt.status === 'active' &&
            TAC.dist(hvt.x, hvt.y, tgt.x, tgt.y) <= R && rng() < 0.45) {
          hvt.status = 'killed';
          ev('hvtDown', { cause: 'frag' });
          if (mission.type === 'capture') { failed = true; failReason = '抓捕目标在破片手雷中死亡。'; }
        }
        addFlag(op.callsign + ' 投出破片手雷，清除 ' + killedIds.length + ' 个目标', killedIds.length ? 'good' : 'bad');
      }

      enemies.forEach(function (e) {
        if (e.status === 'active') e.alert = Math.min(6, e.alert + 1);
      });
      noise += type === 'frag' ? 4 : 1;

      ev('throwable', {
        type: type, item: item.name, count: 1,
        depth: 'command', timing: 'command',
        opId: op.id, callsign: op.callsign,
        x: tgt.x, y: tgt.y, floor: tgt.floor,
        targetId: tgt.id, stunned: stunnedIds.length, killed: killedIds.length,
        stunnedIds: stunnedIds, killedIds: killedIds,
        left: rtGearLeft[type]
      });
      return { ok: true };
    }

    /* 每次决策拍最多执行 1 条道具指令（多条排队按顺序下达） */
    function rtRunGearQueue() {
      if (!rtGearQueue.length) return;
      var order = rtGearQueue.shift();
      var res = rtGearStrike(order);
      if (!res.ok) {
        ev('radio', { speaker: '指挥', key: 'gearFail', opId: order.opId, text: res.msg });
      }
    }

    /* 充能推进（每 tick）：有弹 + 满槽 + 有合格目标时开火。
       无目标时 rtSnT 持续累积（快照按 min 封顶显示）；弹尽后不再充能。 */
    function rtTickSniper(dt) {
      if (!sniperUnit || rtSnMag <= 0) return;
      var need = sniperChargeSec();
      rtSnT += dt;
      if (rtSnT < need) return;
      var tgt = rtSniperPick();
      if (tgt) rtSniperShot(tgt);
    }

    /* 转向插值：AI 写的是「想朝向哪」，渲染读的是「当前转到哪」。
       角度走最短弧，按角速度限速——旧版每拍瞬间对齐，画面上像贴纸翻面。 */
    function rtFace(ent, dt, rate) {
      var goal = ent.facing || 0;
      if (ent.faceShow == null) { ent.faceShow = goal; return; }
      var step = rate * dt;
      var diff = TAC.normAngle(goal - ent.faceShow);
      if (diff > step) diff = step;
      else if (diff < -step) diff = -step;
      ent.faceShow = TAC.normAngle(ent.faceShow + diff);
    }

    /* 受击立即转向伤害来源：当帧改写 facing（快照下一帧就能看到转身），
       并锁定一小段时间——期间瞄准刷新与决策拍都不覆盖这个方向，
       rtFace 按 TURN_HIT 高转速走完这段转身。 */
    function faceTowardSource(victim, sx, sy) {
      if (!victim || victim.status === 'down' || victim.status === 'downed') return;
      if (sx == null || sy == null) return;
      var ang = Math.atan2(sy - victim.y, sx - victim.x);
      if (victim.faceShow == null) victim.faceShow = victim.facing || ang;
      victim.facing = ang;
      victim.faceLockUntil = rtElapsed + RTC.FACE_LOCK_SEC;
    }

    function faceLocked(ent) {
      return ent.faceLockUntil != null && rtElapsed < ent.faceLockUntil;
    }

    /* 瞄准刷新：决策拍 2 秒一拍，拍与拍之间朝向会停在旧目标上。
       非移动单位每 0.4s 轻量刷新一次朝向——队员按现有索敌口径
       指向最近敌人；敌人指向最后已知位置（不提供它不知道的信息）。 */
    function rtAimTick(ent, dt, isOp) {
      var paused = isOp && !rtCmd.retreat && rtOpCanPauseRoute(ent) &&
        ent.firePauseRoute === ent.route && rtElapsed < ent.firePauseUntil;
      if (ent.route && !paused) return;     /* 行军朝向由 rtAdvanceRoute 写 */
      if (faceLocked(ent)) return;          /* 受击锁定优先 */
      ent.aimT = (ent.aimT || 0) + dt;
      if (ent.aimT < RTC.AIM_TICK_SEC) return;
      ent.aimT = 0;
      if (isOp) {
        if (ent.outside || !ent.entered || ent.busy || ent.reloadT > 0 ||
            (ent.roundsInMag <= 0 && ent.spareMags <= 0)) return;
        var sp = spOf(ent);
        var foe = currentFireTarget(ent, sp, true, rtCmd.retreat ? function (e) {
          return rtOpRetreatCover(ent, e, sp);
        } : null);
        if (foe) ent.facing = Math.atan2(foe.y - ent.y, foe.x - ent.x);
      } else {
        var s = senseInit(ent);
        var known = knownContact(s, ent);
        if (known) ent.facing = Math.atan2(known.y - ent.y, known.x - ent.x);
      }
    }

    /* 剩余路程：终点收步必须按「沿路径还要走多远」算，
       直线距离在绕墙时会提前半条街减速。 */
    function routeRemain(en) {
      var route = en.route;
      if (!route || en.routeIdx >= route.length) return 0;
      var rem = 0;
      var px = en.x, py = en.y;
      for (var i = en.routeIdx; i < route.length; i++) {
        rem += TAC.dist(px, py, route[i].x, route[i].y);
        px = route[i].x; py = route[i].y;
      }
      return rem;
    }

    /* 速度曲线：起步 0.55→1，拐角 −34%，终点前 1.5 单位收步。
       只改观感与到达时刻，不改路径本身。 */
    function routeSpeedFactor(en, remain) {
      var f = 1;
      var mt = en.moveT || 0;
      if (mt < RTC.RAMP_SEC) f *= 0.55 + 0.45 * (mt / RTC.RAMP_SEC);
      if (remain < RTC.STOP_DIST) {
        f *= 0.42 + 0.58 * (remain / RTC.STOP_DIST);
      } else {
        var route = en.route;
        var wp = route && route[en.routeIdx];
        var nxt = route && route[en.routeIdx + 1];
        if (wp && nxt) {
          var dWp = TAC.dist(en.x, en.y, wp.x, wp.y);
          if (dWp < RTC.CORNER_DIST) {
            var a1 = Math.atan2(wp.y - en.y, wp.x - en.x);
            var a2 = Math.atan2(nxt.y - wp.y, nxt.x - wp.x);
            if (Math.abs(TAC.normAngle(a2 - a1)) > 0.7) f *= RTC.CORNER_FACTOR;
          }
        }
      }
      return f;
    }

    /* ---------- v3.5.0 身体占据 ----------
       旧版寻路只认墙和掩体，敌我之间既没有阻挡也没有斥力：两具身体可以走
       同一个坐标直接穿过去，而且不触发任何反应。这里把「人」补成实体：
       1) 下发路径前先看这条线要不要擦过敌对单位，要就带身体重算一次 A*；
       2) 推进时贴到 CONTACT_D 就停步、转向、互射。
       同阵营不硬挡——四人挤一个门时硬挡会顶死，交给既有的跟车减速与分离力。 */
    function rtIsOperator(ent) {
      for (var i = 0; i < operators.length; i++) if (operators[i] === ent) return true;
      return false;
    }

    /* includeDowned 只给「绕行」用：倒地的队员仍然占一格，
       冲锋兵不能从他身上走过去（v3.7.0 收人流会让敌人主动压到近处，
       旧口径只把 ok 状态算作身体，于是会叠在倒地者身上）。
       接触判定仍只认 ok，否则敌人会停下来对尸体开枪。 */
    function rtHostilesOf(ent, includeDowned) {
      var out = [], i, u;
      if (rtIsOperator(ent)) {
        for (i = 0; i < enemies.length; i++) {
          u = enemies[i];
          if (u.status !== 'active' || u.hp <= 0) continue;
          if (MULTI && u.floor !== ent.floor) continue;
          out.push(u);
        }
      } else {
        for (i = 0; i < operators.length; i++) {
          u = operators[i];
          if (!u.entered || u.outside) continue;
          if (MULTI && u.floor !== ent.floor) continue;
          if (u.status !== 'ok' && !(includeDowned && u.status === 'downed')) continue;
          out.push(u);
        }
      }
      return out;
    }

    /* 采样折线，看是否擦到某个敌对身体（返回该身体） */
    function rtBodyNearPath(ent, path, list, d) {
      if (!list.length) return null;
      var pts = [{ x: ent.x, y: ent.y }].concat(path || []);
      var dSq = d * d;
      for (var s = 1; s < pts.length; s++) {
        var a = pts[s - 1], b = pts[s];
        var dx = b.x - a.x, dy = b.y - a.y;
        var len = Math.sqrt(dx * dx + dy * dy);
        var steps = Math.max(1, Math.ceil(len / 0.7));
        for (var k = 0; k <= steps; k++) {
          var t = steps ? k / steps : 0;
          var px = a.x + dx * t, py = a.y + dy * t;
          for (var i = 0; i < list.length; i++) {
            var u = list[i];
            var ux = px - u.x, uy = py - u.y;
            if (ux * ux + uy * uy < dSq) return u;
          }
        }
      }
      return null;
    }

    function rtAvoidBodies(ent, path) {
      if (!path || !path.length) return path;
      var hostiles = rtHostilesOf(ent, true);
      if (!hostiles.length) return path;
      var last = path[path.length - 1];
      if (!rtBodyNearPath(ent, path, hostiles, RTC.BODY_R + RTC.BODY_AVOID)) return path;
      var sp = spOf(ent);
      var alt = sp.findPath(ent.x, ent.y, last.x, last.y, {
        blockers: hostiles, bodyR: RTC.BODY_R, gap: RTC.BODY_AVOID
      });
      if (alt && alt.length) {
        tacStats.bodyDetour = (tacStats.bodyDetour || 0) + 1;
        return alt;
      }
      return path;
    }

    /* 跟车减速：前方 1.5 单位锥形内有同阵营单位时降到 35% 速度，
       队列自然拉开间距——穿模的另一半答案（分离力只管已经叠上的兜底）。 */
    function rtLeadFactor(en, mates) {
      if (!mates || !en.route || !en.route.length) return 1;
      var wp = en.route[en.routeIdx];
      if (!wp) return 1;
      var hx = wp.x - en.x, hy = wp.y - en.y;
      var hl = Math.sqrt(hx * hx + hy * hy) || 1;
      hx /= hl; hy /= hl;
      for (var mi = 0; mi < mates.length; mi++) {
        var m = mates[mi];
        if (m === en) continue;
        if (m.status !== 'ok' && m.status !== 'active') continue;
        if (MULTI && (m.floor || 0) !== (en.floor || 0)) continue;
        var mx = m.x - en.x, my = m.y - en.y;
        var proj = mx * hx + my * hy;
        if (proj <= 0.05 || proj > 1.5) continue;
        var perp = Math.abs(mx * hy - my * hx);
        if (perp > 0.7) continue;
        return 0.35;
      }
      return 1;
    }

    /* 接触圈内允许向外脱离，但不能向敌人靠近或穿过他的身体。 */
    function rtClearContactStep(from, to, body) {
      var dx = to.x - from.x, dy = to.y - from.y;
      var lenSq = dx * dx + dy * dy;
      if (!lenSq) return true;
      var bx = body.x - from.x, by = body.y - from.y;
      var along = (bx * dx + by * dy) / lenSq;
      if (along <= 0) return true;
      var t = Math.min(along, 1);
      return TAC.dist(from.x + dx * t, from.y + dy * t, body.x, body.y) >= RTC.CONTACT_D;
    }

    /* 沿决策拍下发的路径逐帧推进（折线插值） */
    function rtAdvanceRoute(en, dt, mates) {
      if (!en.route) { en.contactId = null; en.bodyT = 0; return; }
      var px = en.x, py = en.y;
      en.moveT = (en.moveT || 0) + dt;
      var budget = en.routeSpeed * routeSpeedFactor(en, routeRemain(en)) *
        rtLeadFactor(en, mates) * dt;
      var guardCount = 0;
      var hostiles = rtHostilesOf(en);
      var held = false;
      var sp = spOf(en);
      while (budget > 0.0001 && en.route && guardCount++ < 64) {
        var wp = en.route[en.routeIdx];
        var dx = wp.x - en.x, dy = wp.y - en.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        /* 下一步的落点：整步能到就是路径点，否则是这一步的插值位置 */
        var stepX = (d <= budget) ? wp.x : en.x + dx / d * budget;
        var stepY = (d <= budget) ? wp.y : en.y + dy / d * budget;
        /* v3.5.0 接触判定：只在「正前方」停步互射。
           侧后方贴得再近也不停——否则一有人路过就站在空地上对枪，
           实测会把胜率打到 11%。侧后方过不去就丢弃路径去绕。 */
        var blk = null, blkDot = -2;
        if (hostiles.length) {
          var contactStep = en.routeReason === 'contactLane' ? { x: stepX, y: stepY } : null;
          var mdx = stepX - en.x, mdy = stepY - en.y;
          var ml = Math.sqrt(mdx * mdx + mdy * mdy) || 1;
          for (var hi = 0; hi < hostiles.length; hi++) {
            var hu = hostiles[hi];
            if (contactStep ? rtClearContactStep(en, contactStep, hu) :
                TAC.dist(stepX, stepY, hu.x, hu.y) > RTC.CONTACT_D) continue;
            var vx = hu.x - en.x, vy = hu.y - en.y;
            var vl = Math.sqrt(vx * vx + vy * vy) || 1;
            var dt2 = (vx * mdx + vy * mdy) / (vl * ml);
            if (dt2 > blkDot) { blkDot = dt2; blk = hu; }
          }
        }
        if (blk && blkDot > 0.15) {
          en.contactId = blk.id;
          en.bodyT = (en.bodyT || 0) + dt;
          en.facing = Math.atan2(blk.y - en.y, blk.x - en.x);
          held = true;
          budget = 0;
          /* 看得见就地开枪；看不见（隔墙/隔角）说明这人只是挡路，放弃当前路径重算 */
          if (!sp.sight(en.x, en.y, blk.x, blk.y) && en.bodyT > RTC.BODY_GIVEUP_SEC) {
            en.route = null;
            en.moveT = 0;
            en.moved = false;
            en.bodyT = 0;
          }
          /* 撤离路线不纠缠：停 2.5 秒还过不去就丢路径，让 rtRetreatMove
             带身体障碍重算绕行——否则撤退途中会被一个敌人钉死原地。 */
          if (en.routeReason === 'retreat' && en.bodyT > 2.5) {
            en.route = null;
            en.routeReason = null;
            en.moveT = 0;
            en.moved = false;
            en.bodyT = 0;
          }
          /* 停步互射本身是主动行为，不当卡死处理：试过「停 8 秒丢路径重算」，
             重算出的路线躲不开当面的敌人，直接压过去，body-test 立刻从 0 帧
             涨到 4 帧穿模。要解僵持只能做侧移让位，那是另一套机制，本轮不动。 */
          break;
        }
        if (blk) {
          /* 侧后方贴太近：这一步先不走，交回决策层绕开 */
          en.bodyT = (en.bodyT || 0) + dt;
          if (en.bodyT > RTC.BODY_GIVEUP_SEC) {
            en.route = null;
            en.moveT = 0;
            en.moved = false;
            en.bodyT = 0;
          }
          budget = 0;
          break;
        }
        if (d <= budget) {
          en.x = wp.x; en.y = wp.y;
          budget -= d;
          en.routeIdx++;
          if (en.routeIdx >= en.route.length) {
            if (en.coverAdvance && en.coverAdvance.route === en.route) {
              en.coverAdvance.arrived = true;
              en.coverAdvance.route = null;
            }
            en.route = null;
            en.moveT = 0;
            en.moved = false;
          }
        } else {
          en.x += dx / d * budget;
          en.y += dy / d * budget;
          budget = 0;
          /* 行军朝向：跟着行进方向转（rtFace 负责渐变）。
             快贴到当前路径点时改朝下一段方向，避免到点瞬抖。 */
          var nxt2 = en.route && en.route[en.routeIdx + 1];
          if (d < 0.45 && nxt2) en.facing = Math.atan2(nxt2.y - wp.y, nxt2.x - wp.x);
          else en.facing = Math.atan2(dy, dx);
        }
      }
      if (!held) { en.contactId = null; en.bodyT = 0; }
      /* 卡死自愈：路径存在却完全没位移（终点被吸附到脚下、坐标退化等），
         累计 1.2 秒就丢弃路径重新决策，避免整队永久锁死到超时。
         因贴敌停步的情况不算卡死——那是主动停火，等对方死或走开就恢复。 */
      if (!held && Math.abs(en.x - px) + Math.abs(en.y - py) < 0.001) {
        en.stuckT = (en.stuckT || 0) + dt;
        if (en.stuckT > 1.2) { en.route = null; en.routeIdx = 0; en.moveT = 0; en.stuckT = 0; }
      } else {
        en.stuckT = 0;
      }
    }

    /* 楼梯井对外的朝向：向外扩一圈的四个边中点 + 四角里找第一个可走点，
       返回从 (fromX, fromY) 指向它的角度；找不到返回 null（保持原朝向）。 */
    function stairOutwardAngle(sp, stair, fromX, fromY) {
      var probes = [
        { x: stair.x + stair.w / 2, y: stair.y - 1.4 },
        { x: stair.x + stair.w / 2, y: stair.y + stair.h + 1.4 },
        { x: stair.x - 1.4, y: stair.y + stair.h / 2 },
        { x: stair.x + stair.w + 1.4, y: stair.y + stair.h / 2 },
        { x: stair.x - 1.0, y: stair.y - 1.0 },
        { x: stair.x + stair.w + 1.0, y: stair.y - 1.0 },
        { x: stair.x - 1.0, y: stair.y + stair.h + 1.0 },
        { x: stair.x + stair.w + 1.0, y: stair.y + stair.h + 1.0 }
      ];
      for (var i = 0; i < probes.length; i++) {
        var p = sp.nearestFree(probes[i].x, probes[i].y);
        if (p && sp.walkable(p.x, p.y)) {
          var d = TAC.dist(fromX, fromY, p.x, p.y);
          if (d > 0.6) return Math.atan2(p.y - fromY, p.x - fromX);
        }
      }
      return null;
    }

    /* 楼梯井穿越：在楼梯格内、有跨层意图时累计 3 秒后落到目标层 */
    /* v3.5.0：换层时坐标是跨层复用的，同一个楼梯下来的几个人会落在同一个点，
       连先到的敌人一起摞住；摞住之后双方都没有路径，接触判定根本不跑，就永久贴死。
       落层时在楼梯格周围找第一个「可走且不贴人」的位置。 */
    function rtBodiesHere(ent) {
      var out = [], i, u;
      for (i = 0; i < operators.length; i++) {
        u = operators[i];
        if (u === ent || u.status !== 'ok' || !u.entered || u.outside) continue;
        if (u.floor !== ent.floor) continue;
        out.push(u);
      }
      for (i = 0; i < enemies.length; i++) {
        u = enemies[i];
        if (u === ent || u.status !== 'active' || u.hp <= 0) continue;
        if (u.floor !== ent.floor) continue;
        out.push(u);
      }
      return out;
    }

    function rtPlaceOnFloor(ent) {
      var sp = spOf(ent);
      var others = rtBodiesHere(ent);
      var base = sp.nearestFree(ent.x, ent.y);
      var i, a, r, c;
      function clearOfBodies(p) {
        for (var k = 0; k < others.length; k++) {
          if (TAC.dist(p.x, p.y, others[k].x, others[k].y) < RTC.CONTACT_D) return false;
        }
        return true;
      }
      function freeAt(p) {
        return sp.walkable(base.x, base.y, p.x, p.y) && clearOfBodies(p);
      }
      if (freeAt(base)) { ent.x = base.x; ent.y = base.y; return; }
      var cands = [];
      for (r = 1; r <= 5; r++) {
        for (a = 0; a < 8; a++) {
          var ang = a * Math.PI / 4;
          cands.push(sp.nearestFree(base.x + Math.cos(ang) * r * 0.9, base.y + Math.sin(ang) * r * 0.9));
        }
      }
      /* 第一轮：能直线走过去且不贴人 */
      for (i = 0; i < cands.length; i++) {
        if (freeAt(cands[i])) { ent.x = cands[i].x; ent.y = cands[i].y; return; }
      }
      /* 第二轮：楼梯格里直线常被自身几何挡死，只要求落点本身可站、不贴人；
         下一拍决策会自己寻路走出来。 */
      for (i = 0; i < cands.length; i++) {
        c = cands[i];
        if (sp.walkable(c.x, c.y) && clearOfBodies(c)) { ent.x = c.x; ent.y = c.y; return; }
      }
      ent.x = base.x; ent.y = base.y;
    }

    function rtTickStairs(ent, dt, selectedStair) {
      if (ent.stairTarget == null || ent.floor === ent.stairTarget) return;
      if (ent.route) return; /* 还在走 */
      var sp = spOf(ent);
      var stair = selectedStair || inStairCell(sp, ent, ent.stairTarget);
      if (!stair) {
        /* 不在正确楼梯格内：意图作废，等下一拍重新决策 */
        ent.stairTarget = null;
        ent.stairT = 0;
        return;
      }
      ent.stairT = (ent.stairT || 0) + dt;
      if (ent.stairT < RTC.STAIR_SEC) return;
      /* 落到目标层：楼梯格内侧就位 */
      var targetFloor = ent.stairTarget;
      var fromFloor = ent.floor;
      if (ent.callsign && ent.status === 'ok') noteEnemyStairEvidence(ent, stair, targetFloor);
      ent.floor = targetFloor;
      ent.stairTarget = null;
      ent.stairT = 0;
      ent.route = null;
      ent.moved = false;
      ent.faceLockUntil = null;
      /* 落层朝向：朝楼梯井对外最近的可走方向。旧层坐标角度在新层无意义，
         不重写的话单位会站在新层楼梯里保持一个莫名的方向。 */
      var spNew = spOf(ent);
      rtPlaceOnFloor(ent);
      var outAng = stairOutwardAngle(spNew, stair, ent.x, ent.y);
      if (outAng != null) ent.facing = outAng;
      ev('floorChange', {
        id: ent.id,
        side: ent.callsign ? 'op' : 'enemy',
        label: ent.callsign || ent.short || ent.label,
        fromFloor: fromFloor,
        floor: ent.floor,
        x: Math.round(ent.x * 10) / 10,
        y: Math.round(ent.y * 10) / 10
      });
    }

    /* 逐帧穿模观测：只统计同层的站立队员与存活敌人 */
    function rtProbeOverlap() {
      var minD = 1e9, worst = null, i, j;
      for (i = 0; i < operators.length; i++) {
        var o = operators[i];
        if (o.status !== 'ok' || !o.entered || o.outside) continue;
        for (j = 0; j < enemies.length; j++) {
          var e = enemies[j];
          if (e.status !== 'active' || e.hp <= 0) continue;
          if (MULTI && e.floor !== o.floor) continue;
          var d = TAC.dist(o.x, o.y, e.x, e.y);
          if (d < minD) { minD = d; worst = o.id + '/' + e.id; }
        }
      }
      if (minD > 1e8) return;
      if (tacStats.bodyMin == null || minD < tacStats.bodyMin) tacStats.bodyMin = Math.round(minD * 100) / 100;
      /* 同阵营最近距离：敌人挤成一坨和穿模一样难看，单独记一个 */
      var mateMin = 1e9;
      for (i = 0; i < enemies.length; i++) {
        if (enemies[i].status !== 'active' || enemies[i].hp <= 0) continue;
        for (j = i + 1; j < enemies.length; j++) {
          if (enemies[j].status !== 'active' || enemies[j].hp <= 0) continue;
          if (MULTI && enemies[i].floor !== enemies[j].floor) continue;
          var md = TAC.dist(enemies[i].x, enemies[i].y, enemies[j].x, enemies[j].y);
          if (md < mateMin) mateMin = md;
        }
      }
      if (mateMin < 1e8 && (tacStats.mateMin == null || mateMin < tacStats.mateMin)) {
        tacStats.mateMin = Math.round(mateMin * 100) / 100;
      }
      if (minD < RTC.BODY_R * 2 * 0.72) {
        tacStats.bodyOverlap = (tacStats.bodyOverlap || 0) + 1;
        tacStats.bodyWorst = worst;
      }
    }

    /* 兜底分离：只处理已经叠上的残例（落层边角、瞬移式重定位）。
       每帧最多挪 0.3 单位，看起来像互相顶开，不像瞬移。
       只解重叠、不做前瞻阻挡——同阵营的队列交给跟车减速，不会顶死。 */
    function rtPushApart(a, b, need, cap) {
      var dx = b.x - a.x, dy = b.y - a.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d >= need) return false;
      if (d < 0.02) { dx = Math.cos(a.facing || 0); dy = Math.sin(a.facing || 0); d = 1; }
      var push = Math.min(cap, Math.max(0.05, (need - d) * 0.35));
      var ux = dx / d, uy = dy / d;
      var aSp = spOf(a), bSp = spOf(b);
      var ax = a.x - ux * push, ay = a.y - uy * push;
      if (aSp.walkable(a.x, a.y, ax, ay)) { a.x = ax; a.y = ay; }
      var bx = b.x + ux * push, by = b.y + uy * push;
      if (bSp.walkable(b.x, b.y, bx, by)) { b.x = bx; b.y = by; }
      return true;
    }

    /* 只推敌人、不动伤员：倒地的人站不起来，被顶着滑走看着更假 */
    function rtPushEnemyOff(e, o, need, cap) {
      var dx = e.x - o.x, dy = e.y - o.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d >= need) return false;
      if (d < 0.02) { dx = Math.cos(o.facing || 0); dy = Math.sin(o.facing || 0); d = 1; }
      var push = Math.min(cap, Math.max(0.05, (need - d) * 0.5));
      var sp = spOf(e);
      var nx = e.x + (dx / d) * push, ny = e.y + (dy / d) * push;
      if (sp.walkable(e.x, e.y, nx, ny)) { e.x = nx; e.y = ny; return true; }
      return false;
    }

    function rtUnstick() {
      var i, j, o, e;
      for (i = 0; i < operators.length; i++) {
        o = operators[i];
        if (!o.entered || o.outside) continue;
        if (o.status === 'downed') {
          /* 倒地的队员仍占一格：冲锋兵不许站到他身上 */
          for (j = 0; j < enemies.length; j++) {
            e = enemies[j];
            if (e.status !== 'active' || e.hp <= 0) continue;
            if (MULTI && e.floor !== o.floor) continue;
            rtPushEnemyOff(e, o, RTC.CONTACT_D * 0.95, 0.35);
          }
          continue;
        }
        if (o.status !== 'ok') continue;
        for (j = 0; j < enemies.length; j++) {
          e = enemies[j];
          if (e.status !== 'active' || e.hp <= 0) continue;
          if (MULTI && e.floor !== o.floor) continue;
          rtPushApart(o, e, RTC.CONTACT_D * 0.88, 0.3);
        }
      }
      /* 队员之间不能做互斥，多轻都不行：站位点是引擎指定的，任何持续推力都会
         把两人从掩体上顶开（阈值 1.95/0.08 → 胜率 12%；1.25/0.02 → 43%，
         对照 78%）。同侧挤靠交给跟车减速与 spreadAim 的横向错位。
         敌人之间可以轻推——他们没有掩体队形，只会围上来叠成一坨。 */
      var eMate = RTC.BODY_R * 2 * 0.78;
      for (i = 0; i < enemies.length; i++) {
        for (j = i + 1; j < enemies.length; j++) {
          if (enemies[i].status !== 'active' || enemies[j].status !== 'active') continue;
          if (MULTI && enemies[i].floor !== enemies[j].floor) continue;
          rtPushApart(enemies[i], enemies[j], eMate, 0.06);
        }
      }
    }

    /* 交火节律（v3.8.3）：缩头与探头交替，只有探头窗口能开枪。
       压制会缩短探头、延长缩头——压制因此第一次有了「不让对方还手」的
       实际效果，而不只是给命中率扣几个点。 */
    function rtPeekTick(e, dt) {
      if (!RT_MODE || !RTC.PEEK.ON) return;
      if (e.status !== 'active' || e.hp <= 0) return;
      /* 没进入战斗就不必做节律：安静时探头/缩头没有意义 */
      /* 三个以下的守军没有轮换资本：人少到无法互相掩护，只能硬顶。
         这条同时守住小局平衡——belfry 这类 3 敌任务在开启节律之后，
         无狙击胜率从 59% 跳到 74%（基线 59%，差 15pp 全部来自这里）。 */
      e.peekOn = enemies.length > 3;
      if (!e.peekOn) { e.peek = 'up'; e.feint = false; e.peekT = 0; return; }
      if (!e.sense || e.sense.suspect <= 0) {
        if (e.peek !== 'down') { e.peek = 'down'; e.feint = false; }
        e.peekT = 0;
        return;
      }
      e.peekT -= dt;
      if (e.peekT > 0) return;
      var sup = clamp(e.suppressed || 0, 0, 1);
      if (e.peek === 'up') {
        e.peek = 'down';
        e.feint = false;
        /* 收容失效档的人更敢露头（peekDown 0.78），标准档更惜命（1.06）。
           「敢不敢抬头」比「准不准」更像两种对手。 */
        e.peekT = RTC.PEEK.DOWN * aiCfg.peekDown * (1 + sup * RTC.PEEK.SUP_DOWN) *
          (0.85 + peekRng() * 0.3);
      } else {
        e.peek = 'up';
        /* 假动作：露一下又缩回去，这一下不开枪 */
        e.feint = peekRng() < aiCfg.feintP;
        e.peekT = e.feint
          ? RTC.PEEK.FEINT
          : RTC.PEEK.UP * (1 - sup * RTC.PEEK.SUP_UP) * (0.85 + peekRng() * 0.3);
      }
    }

    function detectEchoInstability(enemy) {
      if (enemy.anomalyId !== 'echoShell' || enemy.echoTriggered || enemy.hidden ||
          enemy.status !== 'active' || enemy.stairT > 0) return;
      var space = spOf(enemy);
      var nearby = operators.some(function (op) {
        return op.status === 'ok' && op.entered && !op.outside && !(op.stairT > 0) &&
          TAC.dist(enemy.x, enemy.y, op.x, op.y) <= 10 && canSeeTarget(op, enemy, space);
      });
      if (!nearby) return;
      enemy.echoTriggered = true;
      enemy.route = null;
      enemy.contactId = null;
      enemy.stun = Math.max(enemy.stun, 8);
      ev('echoInstability', { enemyId: enemy.id, floor: enemy.floor, x: enemy.x, y: enemy.y });
    }

    function rtTick(dt) {
      /* 首帧兜底：rtPrepare 跑在敌人建出来之前的话，这里补上真实规模。
         没有这一行，rtEnemyTotal 会一直是 0，包抄条件永远不成立——
         该版本曾因此整轮「敌方不包抄」的平衡数据全部作废。 */
      if (!rtEnemyTotal && enemies.length) rtEnemyTotal = enemies.length;
      time += dt;
      rtElapsed += dt;
      round = Math.min(15, 1 + Math.floor(rtElapsed / RTC.EQ_ROUND_SEC));
      firstRound = rtElapsed < 4;
      var decay = Math.pow(RTC.SUPPRESS_DECAY, dt);

      operators.forEach(function (o) {
        if (o.status === 'ok') {
          var firePause = !o.evacTarget && rtOpFirePause(o, dt);
          if (!firePause) rtAdvanceRoute(o, dt, operators);
          o.moved = !!o.route && !o.contactId && !firePause;
        }
        o.suppressed = (o.suppressed || 0) * decay;
        if (o.stun > 0) o.stun = Math.max(0, o.stun - dt);
        if (o.status === 'ok') {
          rtAimTick(o, dt, true);
          rtFace(o, dt, faceLocked(o) ? RTC.TURN_HIT : RTC.TURN_OP);
        }
        o.fireCd -= dt;
        /* 换弹推进：1.1 秒内不能开枪，完成后才补满弹匣 */
        if (o.reloadT > 0) {
          o.reloadT -= dt;
          if (o.reloadT <= 0) {
            o.reloadT = 0;
            if (o.spareMags > 0) {
              o.spareMags -= 1;
              o.roundsInMag = o.magSize;
            }
          }
        }
      });
      enemies.forEach(function (e) {
        if (e.status === 'active' && e.hp > 0) {
          enemyCheckFlank(e);
          rtAdvanceRoute(e, dt, enemies);
          e.moved = !!e.route && !e.contactId;
        }
        e.suppressed = (e.suppressed || 0) * decay;
        if (e.stun > 0) e.stun = Math.max(0, e.stun - dt);
        if (e.status === 'active' && e.hp > 0) {
          rtAimTick(e, dt, false);
          rtFace(e, dt, faceLocked(e) ? RTC.TURN_HIT : RTC.TURN_EN);
        }
        if (e.sense && e.sense.react > 0) e.sense.react = Math.max(0, e.sense.react - dt);
        e.fireCd -= dt;
        rtPeekTick(e, dt);
      });
      if (mission.echoFloor != null) enemies.forEach(detectEchoInstability);
      tickReports();
      planRetreatCheck();
      planContainCheck();
      planGearCheck();
      planFloorCheck();
      if (RT_MODE) rtUnstick();
      /* v3.5.0 穿模观测：逐帧记录敌我最近距离。停步距离是 CONTACT_D，
         低于身体半径之和（2.3）就说明又穿上了，用于回归与平衡统计。 */
      if (RT_MODE) rtProbeOverlap();
      if (MULTI) {
        /* 穿越中不开火不索敌：先于射击冷却结算换层 */
        operators.forEach(function (o) { rtTickStairs(o, dt); });
        enemies.forEach(function (e) { enemyTickStairs(e, dt); });
      }
      if (smokeRounds > 0) smokeRounds = Math.max(0, smokeRounds - dt);
      if (gasRounds > 0) gasRounds = Math.max(0, gasRounds - dt);

      rtTickEvacuation();
      rtTickDowned(dt);
      if (RESCUE_OBJECTIVE) rescueObjectiveTick();

      /* HVT 眩晕按秒衰减（步骤 4 修复）：flash/emp 在实时口径下写入的是
         秒值（回合 ×SMOKE_MULT），此前只有回合制在递减，实时局一旦闪光
         命中载体，撤离计时会被永久冻住 */
      if (hvt && hvt.stun > 0) hvt.stun = Math.max(0, hvt.stun - dt);

      /* 狙击支援充能推进（4+1 槽位，场外自动） */
      rtTickSniper(dt);

      /* 潜伏型揭示（实时口径）：回合制在第 3 回合揭示，实时对应破门 8 秒后；
         此前实时路径漏掉这一步，潜伏敌永不进 targetableEnemies，
         带潜伏敌的局（whitenoise 等）必超时/全灭 */
      enemies.forEach(function (e) {
        if (!e.hidden || e.status !== 'active') return;
        if (rtElapsed >= RTC.REVEAL_SEC || (loadout.gear && loadout.gear.thermal)) {
          e.hidden = false;
          ev('lurkerReveal', {
            enemyId: e.id, label: e.label, short: e.short,
            x: e.x, y: e.y, round: round
          });
          say('lurker', { x: e.x, y: e.y, floor: e.floor });
          addFlag(e.short + ' 从掩体后显现', 'bad');
        }
      });

      if (operators.some(function (op) { return op.boundCoverId && op.route; })) rtRefreshCover();
      /* 装填由上方的计时器完成，补满弹匣的同一帧即可重新判定开火。 */
      var oi, ej;
      for (oi = 0; oi < operators.length; oi++) {
        var shooter = operators[oi];
        if (shooter.status !== 'ok' || shooter.busy || shooter.evacTarget || shooter.withdrawn || rtCmd.retreat) {
          rtSetNoFire(shooter, null);
        } else if (shooter.lastSeenFloor === shooter.floor &&
            rtElapsed - shooter.lastSeenAt <= NO_FIRE_CONTACT_MEMORY) {
          if (shooter.reloadT > 0) rtSetNoFire(shooter, 'reloading');
          else if (shooter.stun > 0 || shooter.stairT > 0) rtSetNoFire(shooter, 'recovering');
          else if (shooter.noFirePending === 'reloading' || shooter.noFirePending === 'recovering') rtSetNoFire(shooter, null);
        } else if (shooter.noFirePending) {
          rtSetNoFire(shooter, null);
        }
        if (shooter.fireCd <= 0 && shooter.status === 'ok' && shooter.reloadT <= 0 &&
            !shooter.evacTarget && !shooter.withdrawn && !(shooter.stun > 0) && !(shooter.stairT > 0)) {
          var fired = opShoot(shooter, round);
          if (fired) shooter.fireCd = rtOpCd(shooter, fired === 'armor');
          else shooter.fireCd = shooter.reloadT > 0 ? 0 : 0.5;
        }
      }
      for (ej = 0; ej < enemies.length; ej++) {
        var en = enemies[ej];
        if (en.fireCd <= 0 && en.status === 'active' && en.hp > 0) {
          /* v3.7.0 修复：以前不管有没有真开枪，冷却都重置成一整段。
             于是敌人在没视线、被压制、抬枪确认时把冷却空转掉，一露头
             就全员同时到点——玩家感到的「忽密忽疏」就是它。现在只有
             真打出去才进长冷却，打不出去就短间隔重试。 */
          var firedEn = enemyShoot(en, round, false);
          if (firedEn) {
            en.fireCd = rtEnCd(en);
          } else if (RT_MODE && (en.peek === 'down' || en.feint)) {
            /* 缩头期冷却已到点也打不出去：挂一个短重试，等探头那一下。
               不能用 0.98 倍一直往下压，否则冷却会累积成负数。 */
            en.fireCd = 0.06;
          } else {
            en.fireCd = rtEnCd(en) * 0.98;
          }
        }
      }

      rtRescue(dt);
      if (rtCasualtyChanged && beatAcc + dt < RTC.BEAT) {
        rtCasualtyChanged = false;
        rtCasualtyDecision();
      }
      rtContain(dt);
      rtDodgeThrows();
      rtEnemyThrows(dt);
      if (!failed) rtTimers(dt);
      rtQuipWatch();
      rtQuips();

      beatAcc += dt;
      if (beatAcc >= RTC.BEAT) {
        beatAcc -= RTC.BEAT;
        rtBeat++;
        rtDoBeat();
      }
    }

    /* 倒地失血（秒制）：每 15 秒播报一次剩余窗口 */
    /* ---------- v3.10.0 自主撤退 ----------
       全托管后玩家没有撤退按钮，但「看着队伍一个个倒下」不能是唯一结局。
       玩家在计划里设的阈值优先；没设就按战力比兜底。
       只在真正触发时报一次，不每拍刷事件。 */
    function planRetreatCheck(fromDecision) {
      if (autoRetreatDone || autoRetreatOff || rtCmd.retreat || failed || activeEnemies().length === 0) return;
      /* 倒地后的撤退时机由救援路线和窗口决定。 */
      if (!fromDecision && operators.some(function (o) { return o.status === 'downed'; })) return;
      /* 前 6 秒不判：破门刚结束，血量和人数都还没进入稳态，
         这时候判「顶不住了」会把正常接敌误判成崩盘。 */
      if (rtElapsed < 6) return;
      var alive = 0, hurt = 0, hpSum = 0, hpMaxSum = 0;
      for (var i = 0; i < operators.length; i++) {
        var o = operators[i];
        if (o.status !== 'ok') continue;
        alive++;
        var mx = o.hpMax || 1;
        hpSum += Math.max(0, o.hp) / o.hpScale;
        hpMaxSum += mx / o.hpScale;
        if (o.hp * 100 <= mx * PLAN.retreatHp) hurt++;
      }
      if (alive <= 0) return;
      var lost = operators.length - alive;
      var reason = null;
      if (PLAN.retreatHp > 0 && hurt >= 2) reason = 'wounded';
      else if (PLAN.retreatLoss > 0 && lost >= PLAN.retreatLoss) reason = 'loss';
      else if (!PLAN.retreatHp && !PLAN.retreatLoss && alive <= 2 &&
        hpMaxSum > 0 && hpSum / hpMaxSum < 0.32) reason = 'broken';
      if (!reason) return;
      startAutoRetreat(reason, { alive: alive, hurt: hurt });
    }

    function startAutoRetreat(reason, detail) {
      autoRetreatDone = true;
      rtCmd.retreat = true;
      var lead = operators.find(function (o) { return o.status === 'ok' && o.entered && !o.outside; });
      ev('cmd', Object.assign({ what: 'autoRetreat', reason: reason }, detail));
      ev('radio', { speaker: lead && lead.callsign, opId: lead && lead.id, key: 'retreat' });
    }

    /* ---------- v3.10.0 自动收容 ----------
       收容原先是「暂停 → 点按钮 → 点目标」的手动动作（setContain）。
       全托管后没有这个入口，收容任务会永远打不完——载体打死了也只是击杀，
       不解锁蓝图。这里让 AI 自己挑：可收容（hp≤2 或眩晕）、离队员最近的那个。
       已有指派就先校验它还有效，失效才换人，避免每拍来回改主意。 */
    function planContainCheck() {
      if (!RT_MODE || containAutoOff || rtCmd.retreat) return;
      var cur = null;
      if (rtCmd.containId) {
        for (var ci = 0; ci < enemies.length; ci++) {
          if (enemies[ci].id === rtCmd.containId) { cur = enemies[ci]; break; }
        }
        if (cur && operators.some(function (o) {
          return o.status === 'ok' && o.busy === 'contain' && o.containTarget === cur.id;
        })) return;
        if (!enemyContainable(cur) || (autoContainId === rtCmd.containId && taskDeadline(cur))) {
          rtCmd.containId = null;
          rtCmd.containLabel = '';
          autoContainId = null;
        } else {
          return;
        }
      }
      /* 收容会锁住目标（谁都不能打）并占住一名队员 3.4 秒。
         混战里做这件事等于自减输出，所以只在两种情况下抓：
         1) 收容任务（抓载体是任务本身，不抓就白打）；
         2) 场上活跃敌人 ≤2（战斗基本结束，顺手收尸拿蓝图）。
         不加这条限制时 AI 见残血就抓，实测 6.5 次/局，把胜率拉低了近 2pp。 */
      if (missionKind(mission) !== 'capture') {
        var activeNow = 0;
        for (var ai = 0; ai < enemies.length; ai++) {
          if (enemies[ai].status === 'active' && enemies[ai].hp > 0) activeNow++;
        }
        if (activeNow > 2) return;
      }
      var best = null, bestD = 1e9;
      var cand = 0;
      for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        if (e.id === rtCmd.containId) continue;
        if (!enemyContainable(e) || taskDeadline(e)) continue;
        cand++;
        /* 只认同一层的队员：跨层「指派」会让全队往楼梯跑，实际谁也够不着 */
        var d = 1e9;
        for (var j = 0; j < operators.length; j++) {
          var o = operators[j];
          if (o.status !== 'ok' || o.outside || !o.entered || o.busy || o.evacTarget || o.aidTarget) continue;
          if (!canSeeTarget(o, e, spOf(o))) continue;
          var dd = TAC.dist(o.x, o.y, e.x, e.y);
          if (dd < d) d = dd;
        }
        if (d < bestD) { bestD = d; best = e; }
      }
      aiDbg.containCand = Math.max(aiDbg.containCand || 0, cand);
      if (cand && !best) aiDbg.containNoOp = (aiDbg.containNoOp || 0) + 1;
      /* 12 单位以内才指派：太远的可收容目标会拖走整支小队去追一个残兵 */
      if (best && bestD <= 12) {
        autoContainId = best.id;
        rtCmd.containId = best.id;
        rtCmd.containLabel = best.short || best.label || '';
        ev('cmd', { what: 'contain', value: best.id });
      }
    }

    /* ---------- v3.10.0 投掷时机（计划项 gearWhen 的落点） ----------
       v3.4.0 删掉战中指令面板后，rtGearQueue 再没有任何 push 入口：
       配发照扣装备点，局内一颗也扔不出去，整套投掷物系统静默失效。
       全托管把这个决定权交回 AI，玩家只在战前选「什么时候用」。
       时机口径：
         auto     AI 看局面自己判（簇够密 / 目标够硬 / 被压得抬不起头）
         pre      破门前就扔，8 秒窗口过了不再补（那时已贴身，扔出去先炸自己）
         blocked  推进卡住（连续 7 秒没打死人）才扔
         last     收尾阶段才扔（场上敌 ≤2 且己方 >2 之外的情况）
       安全校验仍由 rtGearStrike 兜底（库存 / 在场 / 同层 / ≤22），
       这里只判「值不值得扔」，不重复判「能不能扔」。 */
    function planGearCheck() {
      if (!RT_MODE) return;
      var activeNow = 0;
      for (var gi = 0; gi < enemies.length; gi++) {
        if (enemies[gi] && enemies[gi].status === 'active' && enemies[gi].hp > 0) activeNow++;
      }
      /* 计数器更新要放在所有 return 之前：提前退出时也得跟上敌数，
         否则「卡住」永远不会被判定为刷新 */
      if (activeNow < gearPrevActive) gearStallAt = rtElapsed;
      gearPrevActive = activeNow;

      if (rtCmd.retreat) return;          /* 撤退令下达后只走不打，更不扔 */
      if (rtGearQueue.length) return;     /* 上一颗还没执行，再排只会浪费库存 */
      if (rtElapsed < gearNextAt) return;

      var when = PLAN.gearWhen;
      if (when === 'pre') {
        if (rtElapsed > 8) return;
      } else if (when === 'blocked') {
        if (rtElapsed - gearStallAt < 7) return;
      } else if (when === 'last') {
        var opsAlive = 0;
        for (var oi = 0; oi < operators.length; oi++) {
          if (operators[oi].status === 'ok') opsAlive++;
        }
        if (activeNow > 2 && opsAlive > 2) return;
      }

      var R = 6.5;
      /* 投手：离敌人最近的在场队员。投掷距离 22，谁近谁够得着 */
      var op = null, opD = 1e9;
      for (var i = 0; i < operators.length; i++) {
        var o = operators[i];
        if (o.status !== 'ok' || !o.entered || o.outside || o.evacTarget || o.aidTarget) continue;
        var ne = nearestEnemyOf(o);
        if (!ne) continue;
        var d = TAC.dist(o.x, o.y, ne.x, ne.y);
        if (d < opD) { opD = d; op = o; }
      }
      if (!op) return;

      /* 落点：以某个敌人为圆心，数 6.5 内还有几个活跃目标。
         簇越大越值得扔；同簇数取离投手更近的，少一次跨房间抛投 */
      var center = null, centerN = 0, centerD = 1e9;
      for (var ci = 0; ci < enemies.length; ci++) {
        var c = enemies[ci];
        if (!c || c.status !== 'active' || c.hp <= 0 || c.hidden) continue;
        if (MULTI && (c.floor || 0) !== (op.floor || 0)) continue;
        var cd = TAC.dist(op.x, op.y, c.x, c.y);
        if (cd > 22) continue;
        var n = 0;
        for (var ei = 0; ei < enemies.length; ei++) {
          var e2 = enemies[ei];
          if (!e2 || e2.status !== 'active' || e2.hp <= 0 || e2.hidden) continue;
          if (MULTI && (e2.floor || 0) !== (c.floor || 0)) continue;
          if (TAC.dist(e2.x, e2.y, c.x, c.y) <= R) n++;
        }
        if (n > centerN || (n === centerN && cd < centerD)) { center = c; centerN = n; centerD = cd; }
      }
      if (!center) return;

      /* 破片风险：人质或抓捕目标在圈里就不扔。收益是「可能少打两个」，
         代价是「直接失败」，任何时候都不划算（与突入前投掷同口径） */
      var fragSafe = true;
      if (RESCUE_OBJECTIVE && (!hostageFound || (hostage.status === 'safe' && hostage.floor === center.floor &&
          TAC.dist(hostage.x, hostage.y, center.x, center.y) <= R))) fragSafe = false;
      if (!RESCUE_OBJECTIVE && hostage && hostage.status === 'safe' &&
          TAC.dist(hostage.x, hostage.y, center.x, center.y) <= R) fragSafe = false;
      if (hvt && hvt.status === 'active' &&
          TAC.dist(hvt.x, hvt.y, center.x, center.y) <= R) fragSafe = false;

      /* 硬目标：甲壳/自爆体靠步枪磨不动，眩晕类投掷对单人也值 */
      var tough = center.behavior === 'armor' || center.behavior === 'volatile' ||
        (center.armorHp || 0) > 0;

      /* 被压着打：有人压制值偏高，或敌人比能开枪的人多 */
      var pressed = false, opsOk = 0;
      for (var pi = 0; pi < operators.length; pi++) {
        var po = operators[pi];
        if (po.status !== 'ok') continue;
        opsOk++;
        if ((po.suppressed || 0) > 0.5) pressed = true;
      }
      if (activeNow > opsOk) pressed = true;

      var pick = null;
      if (fragSafe && rtGearLeft.frag > 0 && centerN >= 2) pick = 'frag';
      if (!pick && rtGearLeft.emp > 0 && (centerN >= 2 || tough)) pick = 'emp';
      if (!pick && rtGearLeft.flash > 0 && (centerN >= 2 || tough)) pick = 'flash';
      if (!pick && rtGearLeft.teargas > 0 && (pressed || when === 'pre')) pick = 'teargas';
      if (!pick && rtGearLeft.smoke > 0 && (pressed || when === 'pre')) pick = 'smoke';
      /* 只剩单个目标时，闪光换到的突入窗口仍然值——
         但只在「明确要破门前扔」和「收尾」两种意图下这么做，
         auto 下为一个人消耗唯一一颗不算明智 */
      if (!pick && (when === 'pre' || when === 'last')) {
        if (rtGearLeft.flash > 0) pick = 'flash';
        else if (rtGearLeft.emp > 0) pick = 'emp';
        else if (fragSafe && rtGearLeft.frag > 0) pick = 'frag';
        else if (rtGearLeft.teargas > 0) pick = 'teargas';
        else if (rtGearLeft.smoke > 0) pick = 'smoke';
      }
      if (!pick) return;

      rtGearQueue.push({ opId: op.id, type: pick, targetId: center.id });
      gearNextAt = rtElapsed + 5;
      aiDbg.gearThrows = (aiDbg.gearThrows || 0) + 1;
    }

    /* ---------- v3.10.0 层间推进与补给 ----------
       清完一层 → 播报 → 补给 → 继续上楼，中途不下播（一局到底 3~5 分钟）。
       补给是为了让「越深越难」来自敌人变强，而不是来自弹药耗尽——
       没有补给的话第三层基本是空枪，玩家只能看着队伍站着不动。 */
    /* Rescue uses the public map and live observations. The only pre-discovery
       read of the hostage position in this controller is the perception test. */
    function findObjectivePath(from, point, threats) {
      var blockers = threats && threats.filter(function (threat) { return threat.floor === from.floor; });
      var options = blockers && blockers.length ? { blockers: blockers, bodyR: RTC.BODY_R, gap: RTC.BODY_AVOID } : null;
      return spOf(from).findPath(from.x, from.y, point.x, point.y, options);
    }

    function objectiveStairLegs(from, threats) {
      var space = spOf(from);
      var legs = [];
      space.stairs.forEach(function (stair) {
        var point = { x: stair.x + stair.w / 2, y: stair.y + stair.h / 2 };
        var path = findObjectivePath(from, point, threats);
        var end = path && (path[path.length - 1] || from);
        if (!end) return;
        stair.toFloors.forEach(function (floor) {
          if (!inStairCell(space, end, floor)) return;
          var landing = spAt(floor).nearestFree(end.x, end.y);
          legs.push({ path: path, floor: floor, landing: { x: landing.x, y: landing.y, floor: floor } });
        });
      });
      return legs;
    }

    function objectiveFollow(op, leg, reason) {
      if (!leg) return false;
      if (leg.path.length && !emitMove(op, 'op', leg.path, reason, 15)) return false;
      if (!leg.path.length && !rtCoverCanLeave(op, true)) return false;
      if (leg.floor != null) op.stairTarget = leg.floor;
      return true;
    }

    function objectiveExitThreats() {
      return activeEnemies().filter(function (foe) {
        return !foe.hidden && foe.stun <= 0 && operators.some(function (op) {
          return op.status === 'ok' && op.entered && !op.outside && !op.stairT && visibleFireTarget(op, foe, spOf(op));
        });
      });
    }

    function objectiveDanger(point, floor, threats) {
      var space = spAt(floor);
      return threats.some(function (foe) {
        return foe.floor === floor && TAC.dist(point.x, point.y, foe.x, foe.y) <= RTC.VISION &&
          space.sight(point.x, point.y, foe.x, foe.y) && space.coverAt(point.x, point.y, foe.x, foe.y) < 0.35;
      });
    }

    function objectiveExposure(from, path, threats) {
      if (!threats.length) return 0;
      var last = from;
      return path.reduce(function (exposure, step) {
        var length = TAC.dist(last.x, last.y, step.x, step.y);
        var samples = Math.max(1, Math.ceil(length / 3));
        for (var i = 1; i <= samples; i++) {
          var progress = i / samples;
          var point = { x: last.x + (step.x - last.x) * progress, y: last.y + (step.y - last.y) * progress };
          if (objectiveDanger(point, from.floor, threats)) exposure += length / samples;
        }
        last = step;
        return exposure;
      }, 0);
    }

    function rescueExitPlan(from, threats, visited) {
      var space = spOf(from);
      var best = null;
      (retreatEntries(from.floor) || []).forEach(function (entry) {
        var openedBreach = from.floor === 0 && (entry.id === primary.id || (secondary && entry.id === secondary.id));
        if (entry.disabled || entry.exit === false || (entry.type === 'wall' && !openedBreach)) return;
        var point = space.nearestFree(entry.x, entry.y);
        var arrived = TAC.dist(from.x, from.y, point.x, point.y) <= RETREAT_EXIT_D &&
          space.walkable(from.x, from.y, point.x, point.y);
        var path = arrived ? [] : findObjectivePath(from, point, threats);
        var end = path && (path[path.length - 1] || from);
        if (!end || TAC.dist(end.x, end.y, point.x, point.y) > RETREAT_EXIT_D ||
            !space.walkable(end.x, end.y, point.x, point.y)) return;
        var unsafe = objectiveDanger(point, from.floor, threats);
        var score = pathLength(from, path) + objectiveExposure(from, path, threats) * 8 + (unsafe ? 250 : 0);
        if (!best || score < best.score) {
          best = { entry: entry, path: path, floor: null, score: score, unsafe: unsafe };
        }
      });
      objectiveStairLegs(from, threats).forEach(function (leg) {
        if (visited.indexOf(leg.floor) >= 0) return;
        var exit = rescueExitPlan(leg.landing, threats, visited.concat(leg.floor));
        if (!exit) return;
        var score = exit.score + pathLength(from, leg.path) + objectiveExposure(from, leg.path, threats) * 8 + 14;
        if (!best || score < best.score) {
          best = { entry: exit.entry, path: leg.path, floor: leg.floor, score: score, unsafe: exit.unsafe };
        }
      });
      return best;
    }

    function rescueObjectiveTick() {
      if (hostage.status !== 'safe') return;
      var escort = hostageEscortId && opById(hostageEscortId);
      if (escort) {
        if (escort.status === 'ok' && !escort.outside && !escort.evacTarget && !escort.aidTarget &&
            escort.busy !== 'rescue' && !escort.dragging) {
          hostage.x = escort.x;
          hostage.y = escort.y;
          hostage.floor = escort.floor;
          return;
        }
        if (escort.routeReason === 'objectiveEscort') rtClearRetreatRoute(escort);
        ev('hostageEscortLost', { opId: escort.id, x: hostage.x, y: hostage.y, floor: hostage.floor });
        hostageEscortId = null;
        hostageExit = null;
      }
      if (hostageFound || failed || rtCmd.retreat) return;
      var witness = operators.find(function (op) {
        if (op.status !== 'ok' || !op.entered || op.outside || op.stairT > 0 || op.floor !== hostage.floor) return false;
        var space = spOf(op);
        return TAC.dist(op.x, op.y, hostage.x, hostage.y) <= Math.min(14, visionBetween(space, op, hostage)) &&
          space.sight(op.x, op.y, hostage.x, hostage.y);
      });
      if (witness) {
        hostageFound = true;
        ev('hostageFound', { opId: witness.id, x: hostage.x, y: hostage.y, floor: hostage.floor });
        operators.forEach(function (op) {
          if (op.routeReason === 'objectiveSearch' && op.stairT <= 0) rtClearRetreatRoute(op);
        });
      }
    }

    function rescueEscortMove(op) {
      if (failed || hostage.status !== 'safe' || op.stairTarget != null || op.stun > 0 || op.busy) return;
      var threats = objectiveExitThreats();
      if (op.route) {
        var nextPoint = op.route[op.routeIdx];
        if ((op.contactId && op.bodyT > 2) || (nextPoint &&
            !objectiveDanger(op, op.floor, threats) && objectiveExposure(op, [nextPoint], threats) > 0)) {
          rtClearRetreatRoute(op);
        } else return;
      }
      var leg = rescueExitPlan(op, threats, [op.floor]);
      if (!leg) return;
      if (hostageExit !== leg.entry) {
        hostageExit = leg.entry;
        ev('hostageExitChanged', { opId: op.id, entryId: hostageExit.id });
      }
      if (leg.floor === null && !leg.path.length) {
        if (leg.unsafe || !rtCoverCanLeave(op, true)) return;
        hostage.status = 'extracted';
        ev('hostageExtracted', { opId: op.id, x: hostage.x, y: hostage.y, floor: hostage.floor, entryId: hostageExit.id });
        return;
      }
      /* Hold if the next meters cross a live, observed threat. Others remain free
         to fight, heal or evacuate, and the route is evaluated again next beat. */
      if (leg.path.length && objectiveExposure(op, [leg.path[0]], threats) > 0 &&
          !objectiveDanger(op, op.floor, threats)) return;
      objectiveFollow(op, leg, 'objectiveEscort');
    }

    function objectivePathTo(op, point) {
      function route(from, visited) {
        if (from.floor === point.floor) {
          var path = spOf(from).findPath(from.x, from.y, point.x, point.y);
          return path && { path: path, floor: null, score: pathLength(from, path) };
        }
        var best = null;
        objectiveStairLegs(from).forEach(function (leg) {
          if (visited.indexOf(leg.floor) >= 0) return;
          var onward = route(leg.landing, visited.concat(leg.floor));
          if (!onward) return;
          var score = onward.score + pathLength(from, leg.path) + 14;
          if (!best || score < best.score) best = { path: leg.path, floor: leg.floor, score: score };
        });
        return best;
      }
      return route(op, [op.floor]);
    }

    function rescueObjectiveMove(op) {
      if (failed || hostage.status !== 'safe' || op.stairTarget != null || op.stun > 0) return;
      if (hostageFound) {
        var target = hostageEscortId ? opById(hostageEscortId) : hostage;
        if (target.floor === op.floor && TAC.dist(op.x, op.y, target.x, target.y) <= 4 &&
            spOf(op).walkable(op.x, op.y, target.x, target.y)) {
          if (!hostageEscortId && rtCoverCanLeave(op, false)) {
            var leg = rescueExitPlan(op, objectiveExitThreats(), [op.floor]);
            if (!leg || !rtCoverCanLeave(op, true)) return;
            hostageEscortId = op.id;
            hostageExit = leg.entry;
            ev('hostageEscort', { opId: op.id, x: hostage.x, y: hostage.y, floor: hostage.floor, entryId: hostageExit.id });
            rescueEscortMove(op);
          }
          return;
        }
        objectiveFollow(op, objectivePathTo(op, target), 'objectiveSearch');
        return;
      }

      if (!rescueSearchPoints) {
        rescueSearchPoints = rescueAreas.map(function (area) {
          var space = spAt(area.floor), points = [];
          var columns = Math.max(1, Math.ceil(area.w / 10));
          var rows = Math.max(1, Math.ceil(area.h / 10));
          for (var y = 0; y < rows; y++) for (var x = 0; x < columns; x++) {
            var point = space.nearestFree(area.x + area.w * (x + 0.5) / columns,
              area.y + area.h * (y + 0.5) / rows);
            points.push({ x: point.x, y: point.y, floor: area.floor });
          }
          return { area: area, points: points };
        });
      }
      var sectors = rescueSearchPoints.slice().sort(function (a, b) {
        return Number(b.area === rescueDirection) - Number(a.area === rescueDirection);
      });
      for (var i = 0; i < sectors.length; i++) {
        var candidates = sectors[i].points.filter(function (point) {
          if (point.checked) return false;
          point.checked = operators.some(function (mate) {
            return mate.status === 'ok' && mate.entered && !mate.outside && mate.floor === point.floor &&
              TAC.dist(mate.x, mate.y, point.x, point.y) <= 5 && spOf(mate).sight(mate.x, mate.y, point.x, point.y);
          });
          return !point.checked;
        }).sort(function (a, b) {
          return TAC.dist(op.x, op.y, a.x, a.y) - TAC.dist(op.x, op.y, b.x, b.y);
        });
        var inProgress = false;
        for (var j = 0; j < candidates.length; j++) {
          var point = candidates[j];
          if (point.claim && point.claim !== op && (point.claim.route || point.claim.stairTarget != null) &&
              rtElapsed < point.claimUntil) { inProgress = true; continue; }
          var path = objectivePathTo(op, point);
          if (!path) continue;
          inProgress = true;
          if (!objectiveFollow(op, path, 'objectiveSearch')) continue;
          if (objectiveArea !== sectors[i].area) {
            objectiveArea = sectors[i].area;
            ev('rescueSearchArea', { areaId: objectiveArea.id, floor: objectiveArea.floor });
          }
          point.claim = op;
          point.claimUntil = rtElapsed + 18;
          return;
        }
        if (inProgress) return;
      }
    }

    function planFloorCheck() {
      if (RESCUE_OBJECTIVE || !MULTI || !mission.floors || !enemies || !enemies.length) return;
      var total = mission.floors.length;
      for (var f = 0; f < total; f++) {
        if (clearedFloors[f]) continue;
        var alive = 0;
        for (var i = 0; i < enemies.length; i++) {
          var e = enemies[i];
          /* 稀疏或中途被重建的数组会给出空槽：直接跳过，不要让整局崩在层间判定上 */
          if (!e) continue;
          if ((e.floor || 0) !== f) continue;
          if (e.status === 'active' && e.hp > 0) { alive++; break; }
        }
        if (alive) continue;
        clearedFloors[f] = 1;
        /* 首层的「清空」在破门瞬间就可能成立（敌人全在楼上），
           这时候不该播报「F1 肃清」——按「是否有队员上过这层」过滤会造成漏判，
           改为只在 f>0 或该层原本有敌人时播报。 */
        var hadEnemy = false;
        for (var j = 0; j < enemies.length; j++) {
          if ((enemies[j].floor || 0) === f) { hadEnemy = true; break; }
        }
        if (!hadEnemy) continue;
        var healed = 0, reloaded = 0;
        operators.forEach(function (o) {
          if (o.status !== 'ok') return;
          var before = o.hp;
          o.hp = Math.min(o.hpMax || o.hp, o.hp + Math.round((o.hpMax / o.hpScale) * 0.12) * o.hpScale);
          if (o.hp > before) healed++;
          if (o.magSize) o.roundsInMag = o.magSize;
          if (typeof o.spareMags === 'number') o.spareMags = Math.min(o.spareMags + 2, 6);
          reloaded++;
        });
        ev('floorClear', { floor: f, total: total, healed: healed, reloaded: reloaded });
        addFlag('F' + (f + 1) + ' 肃清 · 全队补给', 'good');
      }
    }

    function rtTickDowned(dt) {
      operators.forEach(function (o) {
        if (o.status !== 'downed' || o.reviving) return;
        o.bleedOut -= dt;
        var sec = Math.max(0, Math.ceil(o.bleedOut));
        if (sec !== o.lastBleedSec) {
          o.lastBleedSec = sec;
          if (sec > 0 && sec % 15 === 0) {
            ev('bleeding', { opId: o.id, callsign: o.callsign, left: sec, round: round });
          }
        }
        if (o.bleedOut <= 0) {
          o.status = 'kia';
          ev('bleedout', { opId: o.id, callsign: o.callsign, round: round, x: o.x, y: o.y });
          addFlag(o.callsign + ' 失血过多，确认阵亡', 'bad');
        }
      });
    }

    function rtRescueThreat(op, target) {
      return operators.some(function (worker) {
        if (worker === op || worker.status !== 'ok' || worker.outside || worker.floor !== op.floor) return false;
        var id = worker.busy === 'rescue' ? worker.rescueTarget :
          (worker.route && worker.routeReason === 'rescue' && worker.approachVictim);
        var victim = id && opById(id);
        return victim && victim.status === 'downed' && victim.treatBy === worker.id &&
          TAC.dist(target.x, target.y, victim.x, victim.y) < 11;
      });
    }

    function rtFinishRescueAction(op, victim) {
      if (op.aidTarget) rtReleaseAid(op, victim, victim && victim.status === 'downed');
      if (victim && victim.treatBy === op.id) victim.treatBy = null;
      if (op.rescueDrag && op.route === op.rescueDrag.route) {
        op.route = null;
        op.moved = false;
      }
      op.boundCoverId = null;
      op.boundFoeId = null;
      op.rescueDrag = null;
      op.rescueTarget = null;
      op.rescueT = 0;
      op.dragging = null;
      op.busy = null;
    }

    function rtRescue(dt) {
      operators.forEach(function (op) {
        if (op.aidTarget && op.route && op.routeReason === 'rescue' && op.stairTarget != null &&
            op.bodyT >= RTC.BODY_SIDE_SEC) rtReleaseAid(op, opById(op.aidTarget), true);
        if (op.approachVictim) {
          var casualty = opById(op.approachVictim);
          var eligible = casualty && casualty.status === 'downed' && op.status === 'ok' && !op.outside &&
            op.floor === casualty.floor && casualty.treatBy === op.id && !rtCmd.retreat && !failed;
          var atCasualty = eligible && TAC.dist(op.x, op.y, casualty.x, casualty.y) <= RESCUE_REACH &&
            spOf(op).walkable(op.x, op.y, casualty.x, casualty.y);
          var approaching = eligible && op.route && op.routeReason === 'rescue' &&
            (op.bodyT || 0) < RTC.BODY_SIDE_SEC &&
            rtCasualtyWindow(casualty) > rescueSeconds(op) + routeRemain(op) / opMoveSpeed;
          if (!approaching) {
            op.approachVictim = null;
            if (op.routeReason === 'rescue' && !op.rescueDrag) rtClearRetreatRoute(op);
            if (!atCasualty && op.aidTarget) rtReleaseAid(op, casualty, true);
            else if (atCasualty && op.aidTarget && !op.route && !(op.stun > 0)) rtAidMove(op);
          }
        }
        if (op.aidTarget && op.status === 'ok' && !op.outside && !op.route && !op.busy &&
            op.stairTarget == null && !(op.stun > 0) && !(op.reloadT > 0) && !rtCmd.retreat && !failed) rtAidMove(op);
        if (op.busy !== 'rescue' || !op.rescueTarget) return;
        var victim = opById(op.rescueTarget);
        var sp = spOf(op);
        if (op.status !== 'ok' || !victim || victim.status !== 'downed' ||
            victim.treatBy !== op.id || op.floor !== victim.floor || op.outside || rtCmd.retreat || failed) {
          rtFinishRescueAction(op, victim);
          return;
        }
        var drag = op.rescueDrag;
        if (drag) {
          var arrived = !op.route && TAC.dist(op.x, op.y, drag.end.x, drag.end.y) < 0.1;
          if ((!arrived && op.route !== drag.route) || op.bodyT >= RTC.BODY_SIDE_SEC ||
              rtCasualtyWindow(victim) <= rescueSeconds(op) + routeRemain(op) / RTC.DRAG_SPEED) {
            rtFinishRescueAction(op, victim);
            return;
          }
          var fraction = arrived ? 1 : clamp(1 - routeRemain(op) / drag.length, 0, 1);
          var budget = fraction * drag.victimLength;
          var from = drag.victimStart;
          for (var i = 0; i < drag.path.length; i++) {
            var point = drag.path[i];
            var len = TAC.dist(from.x, from.y, point.x, point.y);
            if (budget <= len || i === drag.path.length - 1) {
              var f = len > 0 ? Math.min(1, budget / len) : 1;
              victim.x = from.x + (point.x - from.x) * f;
              victim.y = from.y + (point.y - from.y) * f;
              break;
            }
            budget -= len;
            from = point;
          }
          if (!arrived) return;
          op.rescueDrag = null;
          op.dragging = null;
          victim.dragDone = true;
          op.rescueT = rescueSeconds(op);
          return;
        }
        if (TAC.dist(op.x, op.y, victim.x, victim.y) > RESCUE_REACH || !sp.walkable(op.x, op.y, victim.x, victim.y) ||
            op.stun > 0 || rtCasualtyWindow(victim) < op.rescueT || rescueHazard(victim, sp)) {
          rtFinishRescueAction(op, victim);
          return;
        }
        op.rescueT -= dt;
        if (op.rescueT <= 0) {
          finishRescue(op, victim);
          rtFinishRescueAction(op, victim);
        }
      });
    }

    /* 只给有可达接应点、出口且赶得上失血窗口的伤员派人。 */
    function rtCanCarry(op, victim) {
      if (op.aidRetryVictim === victim.id && rtElapsed < op.aidRetryAt) return false;
      return !op.withdrawn && (!op.aidTarget || op.aidTarget === victim.id) && op.status === 'ok' && op.entered && !op.outside && !op.evacTarget &&
        (!(op.stairT > 0) || op.aidTarget === victim.id) && (!op.busy || op.rescueTarget === victim.id);
    }

    function rtStairLeg(from, next, pathOptions) {
      var sp = spOf(from);
      var stair = stairToward(from, next);
      if (!stair) return null;
      var path = inStairCell(sp, from, next) ? [] :
        sp.findPath(from.x, from.y, stair.x + stair.w / 2, stair.y + stair.h / 2, pathOptions);
      var end = path && (path[path.length - 1] || from);
      return end && inStairCell(sp, end, next)
        ? { path: path, length: pathLength(from, path), floor: next, end: end } : null;
    }

    function rtStairLanding(leg) {
      var landing = spAt(leg.floor).nearestFree(leg.end.x, leg.end.y);
      return { x: landing.x, y: landing.y, floor: leg.floor };
    }

    function rtTravelSeconds(length, speed) {
      return length ? length / speed * 1.1 + 0.35 : 0;
    }

    function rtPickupPlan(op, victim, sp) {
      var at = op;
      var approach = 0;
      while (MULTI && at.floor !== victim.floor) {
        var leg = rtStairLeg(at, at.floor + (at.floor < victim.floor ? 1 : -1));
        if (!leg) return null;
        approach += rtTravelSeconds(leg.length, opMoveSpeed) + Math.max(0, RTC.STAIR_SEC - (at.stairT || 0));
        at = rtStairLanding(leg);
      }
      var pickup = rtPickupPath(at, victim, sp);
      if (!pickup) return null;
      var end = pickup[pickup.length - 1] || at;
      return {
        at: { x: end.x, y: end.y, floor: at.floor },
        seconds: approach + rtTravelSeconds(pathLength(at, pickup), opMoveSpeed)
      };
    }

    function rtPickupPath(op, victim, sp) {
      if (op.floor !== victim.floor) return null;
      if (TAC.dist(op.x, op.y, victim.x, victim.y) <= RESCUE_REACH &&
          sp.walkable(op.x, op.y, victim.x, victim.y)) return [];
      var path = sp.findPath(op.x, op.y, victim.x, victim.y);
      var end = path && path[path.length - 1];
      return end && pathLength(op, path) >= 0.6 && TAC.dist(end.x, end.y, victim.x, victim.y) <= RESCUE_REACH &&
        sp.walkable(end.x, end.y, victim.x, victim.y) ? path : null;
    }

    function rtEvacLeg(from, blockers) {
      var sp = spOf(from);
      var entries = retreatEntries(from.floor) || [];
      var pathOptions = blockers && blockers.length ?
        { blockers: blockers, bodyR: RTC.BODY_R, gap: Math.max(RTC.BODY_AVOID, RTC.CONTACT_D - RTC.BODY_R + 0.2) } : null;
      var best = null;
      entries.forEach(function (entry) {
        var spot = sp.nearestFree(entry.x, entry.y);
        if (TAC.dist(from.x, from.y, spot.x, spot.y) <= RETREAT_EXIT_D &&
            sp.walkable(from.x, from.y, spot.x, spot.y)) {
          best = { path: [], length: 0, floor: null, entry: entry.id };
          return;
        }
        var path = sp.findPath(from.x, from.y, spot.x, spot.y, pathOptions);
        if (!path || !path.length) return;
        var end = path[path.length - 1];
        if (TAC.dist(end.x, end.y, spot.x, spot.y) > RETREAT_EXIT_D ||
            !sp.walkable(end.x, end.y, spot.x, spot.y)) return;
        var length = pathLength(from, path);
        if (!best || length < best.length) best = { path: path, length: length, floor: null, entry: entry.id };
      });
      if (best || !MULTI || from.floor <= 0) return best;
      return rtStairLeg(from, from.floor - 1, pathOptions);
    }

    function rtEvacSeconds(at) {
      var seconds = 0;
      for (;;) {
        var leg = rtEvacLeg(at);
        if (!leg) return Infinity;
        /* 起停、拐角会消耗额外时间，避免把理论极限误当成可撤离路线。 */
        seconds += leg.length ? leg.length / RTC.DRAG_SPEED * 1.1 + 0.9 : 0;
        if (leg.floor === null) return seconds;
        at = rtStairLanding(leg);
        seconds += RTC.STAIR_SEC + RTC.BEAT;
      }
    }

    function rtCasualtyWindow(victim) {
      if (allEnemiesDown || failed || rtCmd.retreat) return victim.bleedOut;
      return Math.min(victim.bleedOut, rtTimeLimit - rtElapsed);
    }

    function rtEvacOption(victim, op, pickup) {
      var evac = pickup.seconds + rtEvacSeconds(pickup.at) + Math.max(op.stun || 0, op.reloadT || 0);
      if (evac >= rtCasualtyWindow(victim)) return null;
      return { op: op, victim: victim, seconds: evac };
    }

    function rtTreatmentOption(victim, op, sp, pickup, hazard) {
      var delay = Math.max(op.stun || 0, op.reloadT || 0);
      var seconds = rescueSeconds(op);
      if (op.rescueTarget === victim.id && op.rescueDrag) {
        seconds += routeRemain(op) / RTC.DRAG_SPEED;
      } else if (hazard) {
        var coveredApproach = op.approachVictim === victim.id && op.route && op.boundFoeId === hazard.id;
        if (victim.dragDone || rtCmd.posture !== 'balanced' ||
            (pickup.seconds > 0 && op.floor === victim.floor && !coveredApproach && !readyCoverMate(op, hazard, sp))) return false;
        var worker = { id: op.id, x: pickup.at.x, y: pickup.at.y, floor: victim.floor };
        var cover = rtRescueCoverPlan(worker, victim, sp, hazard);
        if (!cover) return false;
        seconds += rtTravelSeconds(cover.length, RTC.DRAG_SPEED);
      } else if (op.rescueTarget === victim.id && op.rescueT > 0) {
        seconds = op.rescueT;
      }
      var total = delay + pickup.seconds + seconds;
      return total < rtCasualtyWindow(victim) ? total : false;
    }

    function rtResponseRank(op) {
      var healthy = (op.hp || 0) >= (op.hpMax || 1) * 0.65;
      var available = !(op.stun > 0) && !(op.reloadT > 0) && !(op.suppressed > 0.6);
      return Number(available) * 2 + Number(healthy);
    }

    function rtResponderOrder(a, b) {
      return rtResponseRank(b.op) - rtResponseRank(a.op) || a.seconds - b.seconds;
    }

    function rtHasEvacuation() {
      return operators.some(function (o) { return o.evacTarget && o.status === 'ok' && !o.outside; });
    }

    function rtHasCasualtyResponse(evacOnly) {
      return rtHasEvacuation() || operators.some(function (victim) {
        if (victim.status !== 'downed' || victim.outside) return false;
        var sp = spOf(victim);
        return operators.some(function (op) {
          if (!rtCanCarry(op, victim) || (!rtCmd.retreat && !rtCoverCanLeave(op, false))) return false;
          var pickup = rtPickupPlan(op, victim, sp);
          return pickup && ((!evacOnly && rtTreatmentOption(victim, op, sp, pickup, null)) || rtEvacOption(victim, op, pickup));
        });
      });
    }

    function rtCasualtyDecision() {
      var casualties = operators.filter(function (o) { return o.status === 'downed' && !o.outside && !o.evacBy; });
      casualties.sort(function (a, b) { return a.bleedOut - b.bleedOut; });
      var preserveRescue = false;
      operators.forEach(function (op) {
        if (!op.aidTarget) return;
        var victim = opById(op.aidTarget);
        if (!victim || victim.status !== 'downed' || op.status !== 'ok' || op.outside || rtCmd.retreat || failed) {
          rtReleaseAid(op, victim);
        }
      });
      casualties.forEach(function (victim) {
        var sp = spOf(victim), best = null, treatments = [];
        var hazard = rescueHazard(victim, sp), previous = victim.treatBy && opById(victim.treatBy);
        operators.forEach(function (op) {
          if (!rtCanCarry(op, victim) || (!rtCmd.retreat && !rtCoverCanLeave(op, false))) return;
          var pickup = op.rescueDrag && op.rescueTarget === victim.id ? { at: op, seconds: 0 } : rtPickupPlan(op, victim, sp);
          if (!pickup) return;
          var timeToTreat = rtTreatmentOption(victim, op, sp, pickup, hazard);
          if (timeToTreat !== false) treatments.push({ op: op, seconds: timeToTreat });
          var option = rtEvacOption(victim, op, pickup);
          if (option && (!best || rtResponderOrder(option, best) < 0)) best = option;
        });
        treatments.sort(function (a, b) {
          if (a.op !== b.op && (a.op === previous || b.op === previous)) return a.op === previous ? -1 : 1;
          return rtResponderOrder(a, b);
        });
        if (previous && !treatments.some(function (option) { return option.op === previous; }) && previous.aidTarget === victim.id) {
          if (previous.rescueTarget === victim.id) rtFinishRescueAction(previous, victim);
          else rtReleaseAid(previous, victim, true);
        }
        preserveRescue = preserveRescue || !!best;
        if (!rtCmd.retreat && !failed) {
          for (var i = 0; i < treatments.length; i++) {
            var candidate = treatments[i].op;
            if (!rtAssignAid(candidate, victim)) continue;
            rtAidMove(candidate);
            if (candidate.aidTarget === victim.id) {
              rtRecordCasualtyAssignment(candidate, victim, 'aid');
              preserveRescue = true;
              return;
            }
          }
        }
        if (!best) return;
        var window = rtCasualtyWindow(victim);
        var lastChance = best.seconds + RTC.BEAT + RTC.STEP >= window;
        if (!rtCmd.retreat && !failed && hazard) {
          /* 给压制或找到安全包扎点留几拍，优先处理失血最急的伤员。 */
          if (!lastChance && window > best.seconds + RTC.BEAT * 4) return;
          if (lastChance && !autoRetreatDone && !autoRetreatOff) {
            startAutoRetreat('casualty', { opId: victim.id, carrierId: best.op.id });
          }
        }
        if (rtAssignEvacuation(best)) {
          rtEvacMove(best.op);
          if (best.op.evacTarget === victim.id || victim.casualtyEvacuated) rtRecordCasualtyAssignment(best.op, victim, 'evac');
        }
      });
      if (casualties.length && !preserveRescue && !rtHasEvacuation()) planRetreatCheck(true);
    }

    function rtRecordCasualtyAssignment(op, victim, mode) {
      var previous = victim.lastCasualtyResponder;
      if (previous !== op.id) {
        var data = { opId: op.id, victimId: victim.id, mode: mode };
        if (previous) data.fromId = previous;
        ev(previous ? 'casualtyReassigned' : 'casualtyAssigned', data);
      }
      victim.lastCasualtyResponder = op.id;
    }

    function rtClearRetreatRoute(op) {
      op.route = null;
      op.routeReason = null;
      op.routeIdx = 0;
      op.moveT = 0;
      op.bodyT = 0;
      op.stuckT = 0;
      op.stairTarget = null;
      op.stairT = 0;
      op.contactId = null;
      op.coverAdvance = null;
      op.boundCoverId = null;
      op.boundFoeId = null;
      op.moved = false;
    }

    function rtReleaseAid(op, victim, retry) {
      if (retry && victim) {
        op.aidRetryVictim = victim.id;
        op.aidRetryAt = rtElapsed + RTC.BEAT;
        rtCasualtyChanged = true;
      }
      op.aidTarget = null;
      op.approachVictim = null;
      if (victim && victim.treatBy === op.id) victim.treatBy = null;
      if (op.routeReason === 'rescue' && !op.rescueTarget) rtClearRetreatRoute(op);
    }

    function rtAssignAid(op, victim) {
      if (op.aidTarget === victim.id) {
        victim.treatBy = op.id;
        return true;
      }
      if (!rtCoverCanLeave(op, true)) return false;
      var previous = victim.treatBy && opById(victim.treatBy);
      if (previous && previous !== op) {
        if (previous.aidTarget === victim.id) rtReleaseAid(previous, victim);
        if (previous.rescueTarget === victim.id) rtFinishRescueAction(previous, victim);
      }
      if (!op.rescueTarget && op.approachVictim !== victim.id) rtClearRetreatRoute(op);
      op.aidTarget = victim.id;
      victim.treatBy = op.id;
      return true;
    }

    function rtApproachCasualtyFloor(op, victim, reason) {
      var leg = rtStairLeg(op, op.floor + (op.floor < victim.floor ? 1 : -1));
      if (!leg || (!leg.path.length && !rtCmd.retreat && !rtCoverCanLeave(op, true))) return false;
      if (leg.path.length && !emitMove(op, 'op', leg.path, reason, 17)) return false;
      op.stairTarget = leg.floor;
      return true;
    }

    function rtAidMove(op) {
      var victim = opById(op.aidTarget);
      if (!victim || victim.status !== 'downed' || victim.treatBy !== op.id) {
        rtReleaseAid(op, victim);
        return;
      }
      if (op.busy || op.route || op.stairTarget != null || op.stun > 0 || op.reloadT > 0) return;
      if (op.floor !== victim.floor) {
        if (!rtApproachCasualtyFloor(op, victim, 'rescue')) rtReleaseAid(op, victim, true);
        return;
      }
      if (!rescueStep(op, victim)) rtReleaseAid(op, victim, true);
    }

    function rtAssignEvacuation(option) {
      var op = option.op, victim = option.victim;
      if (!rtCmd.retreat && !rtCoverCanLeave(op, true)) return false;
      if (op.aidTarget) rtReleaseAid(op, opById(op.aidTarget));
      if (op.approachVictim) {
        var other = opById(op.approachVictim);
        if (other && other.treatBy === op.id) other.treatBy = null;
        op.approachVictim = null;
      }
      if (op.rescueTarget) rtFinishRescueAction(op, opById(op.rescueTarget));
      if (victim.treatBy && victim.treatBy !== op.id) {
        var treating = opById(victim.treatBy);
        if (treating && treating.rescueTarget === victim.id) rtFinishRescueAction(treating, victim);
        if (treating && treating.aidTarget === victim.id) rtReleaseAid(treating, victim);
      }
      rtClearRetreatRoute(op);
      op.evacTarget = victim.id;
      op.reloadT = 0;
      victim.evacBy = op.id;
      victim.treatBy = null;
      return true;
    }

    function rtClearEvacuation(op, retry) {
      var victim = opById(op.evacTarget);
      if (victim && victim.status === 'downed' && (retry || op.status !== 'ok' || op.outside)) {
        op.aidRetryVictim = victim.id;
        op.aidRetryAt = rtElapsed + RTC.BEAT;
        rtCasualtyChanged = true;
      }
      if (victim && victim.evacBy === op.id) {
        victim.evacBy = null;
        victim.draggedBy = null;
      }
      op.evacTarget = null;
      op.evacRouteFinished = false;
      op.evacBlockedAt = null;
      op.dragging = null;
      rtClearRetreatRoute(op);
    }

    function rtCompleteEvacuation(op, victim, entry) {
      ev('casualtyEvacuated', {
        opId: victim.id, callsign: victim.callsign, carrierId: op.id, carrierCallsign: op.callsign,
        entryId: entry, floor: op.floor, x: victim.x, y: victim.y
      });
      addFlag(victim.callsign + ' 已由 ' + op.callsign + ' 拖出，重伤生还', 'good');
      victim.status = 'ok';
      victim.hp = 1;
      victim.bleedOut = 0;
      victim.casualtyEvacuated = true;
      victim.withdrawn = true;
      victim.outside = true;
      victim.entered = false;
      rtClearEvacuation(op);
      if (rtCmd.retreat || failed) {
        op.withdrawn = true;
        op.outside = true;
        op.entered = false;
        ev('radio', { speaker: op.callsign, key: 'retreatOut', opId: op.id });
      }
    }

    function rtEvacMove(op) {
      var victim = opById(op.evacTarget);
      if (!victim || victim.status !== 'downed' || op.status !== 'ok' || op.outside) {
        rtClearEvacuation(op);
        return;
      }
      if (op.route || op.stairTarget != null || op.stun > 0) return;
      if (!op.dragging) {
        if (op.floor !== victim.floor) {
          if (!rtApproachCasualtyFloor(op, victim, 'retreat')) rtClearEvacuation(op, true);
          return;
        }
        var pickup = rtPickupPath(op, victim, spOf(op));
        if (!pickup || (pickup.length && !emitMove(op, 'op', pickup, 'retreat', 17))) {
          rtClearEvacuation(op, true);
          return;
        }
        if (pickup.length) return;
        op.dragging = victim.id;
        victim.draggedBy = op.id;
      }
      var leg = rtEvacLeg(op, rtHostilesOf(op).filter(function (body) { return body !== victim; }));
      if (!leg) {
        if (op.evacBlockedAt == null) op.evacBlockedAt = rtElapsed;
        else if (rtElapsed - op.evacBlockedAt >= RTC.BEAT) rtClearEvacuation(op, true);
        return;
      }
      op.evacBlockedAt = null;
      if (!leg.path.length) {
        if (leg.floor !== null) op.stairTarget = leg.floor;
        else rtCompleteEvacuation(op, victim, leg.entry);
        return;
      }
      /* 同一条已校验的撤离路由由连续移动推进，伤员的位置随搬运人更新。 */
      op.route = leg.path.slice();
      op.evacRouteFinished = true;
      op.routeReason = 'retreat';
      op.routeIdx = 0;
      op.moveT = 0;
      op.routeSpeed = RTC.DRAG_SPEED;
      op.moved = true;
      var threat = rescueHazard(victim, spOf(op));
      if (threat) reserveCover(op, readyCoverMate(op, threat, spOf(op)), threat);
      var end = leg.path[leg.path.length - 1];
      ev('drag', {
        id: op.id, victimId: victim.id, phase: 'evacuate', path: leg.path, victimPath: leg.path,
        dur: Math.round(leg.length / RTC.DRAG_SPEED * 1000),
        fromX: op.x, fromY: op.y, toX: end.x, toY: end.y,
        victimFromX: victim.x, victimFromY: victim.y, victimToX: end.x, victimToY: end.y
      });
      if (leg.floor !== null) op.stairTarget = leg.floor;
    }

    function rtTickEvacuation() {
      operators.forEach(function (op) {
        if (!op.evacTarget) return;
        var victim = opById(op.evacTarget);
        if (!victim || victim.status !== 'downed' || op.status !== 'ok' || op.outside) {
          rtClearEvacuation(op);
          return;
        }
        if (op.bodyT >= RTC.BODY_SIDE_SEC ||
            (op.dragging && op.route && routeRemain(op) / RTC.DRAG_SPEED >= rtCasualtyWindow(victim))) {
          rtClearEvacuation(op, true);
          return;
        }
        if (!op.dragging) return;
        if (victim.floor !== op.floor || TAC.dist(victim.x, victim.y, op.x, op.y) > 0.35) {
          victim.floor = op.floor;
          victim.x = op.x;
          victim.y = op.y;
        }
        if (!op.route && op.stairTarget == null && op.stun <= 0 && op.evacRouteFinished) {
          op.evacRouteFinished = false;
          rtEvacMove(op);
        }
      });
    }

    /* 多层：队员是否已抵达某层（深层目标计时在抵达前不启动——
       敌方尚未察觉深入，看护/逃跑倒计时从接敌开始算） */
    function opOnFloor(fi) {
      for (var i = 0; i < operators.length; i++) {
        var o = operators[i];
        if (o.status === 'ok' && o.entered && !o.outside && (o.floor || 0) === fi) return true;
      }
      return false;
    }

    /* 秒制目标计时：人质看护 / 抓捕目标逃跑 / 携带体撤离（stun 时暂停） */
    function rtTimers(dt) {
      if (guard && (!RESCUE_OBJECTIVE || (hostage.status === 'safe' &&
          hostage.floor === guard.floor && TAC.dist(guard.x, guard.y, hostage.x, hostage.y) <= RTC.VISION &&
          spOf(guard).sight(guard.x, guard.y, hostage.x, hostage.y))) &&
          guard.status === 'active' && rtGuardSec !== null && guard.stun <= 0 &&
          (!MULTI || opOnFloor(guard.floor || 0))) {
        rtGuardSec -= dt;
        if (rtGuardSec <= RTC.GUARD_URGENT_SEC && !rtWarnedG) {
          rtWarnedG = true;
          ev('guardThreat', { secondsLeft: Math.round(RTC.GUARD_URGENT_SEC) });
          addFlag('人质看护开始动作，时间不多', 'bad');
        }
        if (rtGuardSec <= 0) {
          hostage.status = 'dead';
          ev('hostageDown', { cause: 'guard' });
          addFlag('人质看护在最后一刻开枪', 'bad');
          failed = true;
          failReason = '人质死亡';
        }
      }
      if (hvt && hvt.status === 'active' && !hvtEscaped && rtEscapeSec !== null &&
          (!MULTI || opOnFloor(hvt.floor || 0))) {
        if (hvt.stun <= 0 && !escapeBlocked) {
          rtEscapeSec -= dt;
          if (rtEscapeSec <= 20 && !rtWarnedE2) {
            rtWarnedE2 = true;
            ev('hvtFlee', { stage: 'move' });
            say('hvtFlee', { x: hvt.x, y: hvt.y, floor: hvt.floor });
          }
          if (rtEscapeSec <= 10 && !rtWarnedE1) {
            rtWarnedE1 = true;
            ev('hvtFlee', { stage: 'last' });
            addFlag('目标已到' + escEntryLabel + '，即将脱离', 'bad');
          }
          if (rtEscapeSec <= 0) {
            hvt.status = 'escaped';
            hvtEscaped = true;
            ev('hvtEscaped', {});
            addFlag('目标从' + escEntryLabel + '逃走', 'bad');
            failed = true;
            failReason = '目标逃脱';
          }
        }
      }
      if (escapeCarrier && escapeCarrier.status === 'active' && rtEscapeSec !== null && !hvt &&
          (!MULTI || opOnFloor(escapeCarrier.floor || 0))) {
        if (escapeCarrier.stun <= 0 && !escapeBlocked) {
          rtEscapeSec -= dt;
          if (rtEscapeSec <= 10 && !rtEscapeWarnCarrier) {
            rtEscapeWarnCarrier = true;
            ev('escapeFlee', { stage: 'last', carrier: escapeCarrier.label, carrierId: escapeCarrier.id });
            addFlag(escapeCarrier.short + '已接近' + escEntryLabel + '，即将脱离', 'bad');
          }
          if (rtEscapeSec <= 0) {
            escapeCarrier.status = 'escaped';
            ev('escapeDone', { carrier: escapeCarrier.label, carrierId: escapeCarrier.id });
            addFlag(escapeCarrier.short + '携样本箱从' + escEntryLabel + '逃走', 'bad');
            failed = true;
            failReason = '情报被带离';
          }
        }
      }
    }

    /* 决策拍（每 2 秒）：状态重置 → 潜伏揭示 → 技能 → 敌/我移动决策 → 充能 */
    /* v3.2：每拍自动指派集火对——选「威胁最高且至少两人可打」的目标，
       指派看得见它的最近两名队员。开火排序里这两人对该目标加权，
       其余队员不加入（避免四人全压一个残血目标浪费火力）。
       手动焦点优先：rtCmd.focusId 存在时不自动分配。 */
    function assignFocusPair() {
      focusPair = null;
      if (rtCmd.focusId) return;
      function canSee(o, e) {
        return o.status === 'ok' && o.entered && !o.outside && !o.busy && o.reloadT <= 0 &&
          (o.roundsInMag > 0 || o.spareMags > 0) && canSeeTarget(o, e, spOf(o));
      }
      var best = null, bestScore = -1e9;
      enemies.forEach(function (e) {
        if (e.status !== 'active' || e.hp <= 0 || e.hidden || e.id === rtCmd.containId) return;
        var viewers = operators.filter(function (o) { return canSee(o, e); });
        if (viewers.length < 2) return;
        var sum = 0;
        viewers.forEach(function (o) { sum += threatScore(e, o); });
        var score = sum / viewers.length + (e.hpMax - e.hp) * 0.08;
        if (score > bestScore) { bestScore = score; best = { e: e, viewers: viewers }; }
      });
      if (!best) return;
      best.viewers.sort(function (a, b) {
        return TAC.dist(a.x, a.y, best.e.x, best.e.y) - TAC.dist(b.x, b.y, best.e.x, best.e.y);
      });
      focusPair = { enemyId: best.e.id, a: best.viewers[0].id, b: best.viewers[1].id };
    }

    /* ---------- 收容（v3.6.0） ----------
       入口只有两个：被打残（hp ≤ 1）或被震晕（stun > 0）。
       收容不是隔空点一下——派最近的健康队员走过去，站着封存 4.5 秒：
       这段时间他不开枪、不能动，中弹就断，目标站起来也断。 */
    function containSeconds(op) {
      return RTC.CONTAIN_SEC * (fx.containGear ? 0.6 : 1) * (op.careerEffects.contain === true ? 0.9 : 1);
    }

    function enemyContainable(e) {
      if (!e || e.hidden) return false;
      /* 无名之口留下的躯壳：已经倒下，但仍可封存 */
      if (e.status === 'down' && e.recoverable) return true;
      if (e.status !== 'active') return false;
      /* v3.10.0：阈值从「绝对 2 点」改成「血量的 18%」。
         实时制敌人的血量是 27（基础 2 × EN_HP_MULT × 难度），绝对阈值 2 相当于
         要求把它打到 7%——队员一轮点射就是 3 点，血条常从 4 直接跳到 0，
         收容窗口只有一个射击间隔，实际根本点不到。v3.9.0 的探针里
         收容事件恒为 0 就是这个原因，和全托管无关，是阈值没跟上血量缩放。 */
      var mx = e.hpMax || 0;
      if (mx > 0 && e.hp / mx <= 0.18) return true;
      if (e.hp <= 2) return true;
      if (e.stun > 0) return true;
      return false;
    }

    /* 首次收容某类收容体 → 解锁对应蓝图。按特性映射，不按具体任务。 */
    function blueprintForEnemy(e) {
      var t = (e && e.traits) || [];
      if (e && (e.isBoss || t.indexOf('fanatic') >= 0)) return 'lagSand';
      if (t.indexOf('armor') >= 0) return 'ironLung';
      if (t.indexOf('volatile') >= 0) return 'namelessMouth';
      if (t.indexOf('lurker') >= 0) return 'echoChamber';
      return 'archiveBox';
    }

    function containEnemy(target, op) {
      target.status = 'contained';
      target.hp = 0;
      containedCount += 1;
      /* 归档匣：取出来时总会多一份 */
      containedSamples += fx.sampleBox ? 2 : 1;
      var kindLabel = target.short || target.label || '收容体';
      var seen = false;
      containedKinds.forEach(function (k) { if (k.label === kindLabel) seen = true; });
      if (!seen && !target.anomalyId) containedKinds.push({ label: kindLabel, blueprintId: blueprintForEnemy(target) });
      op.busy = null;
      op.containT = 0;
      op.containTarget = null;
      op.containHp0 = null;
      rtCmd.containId = null;
      var capture = {
        opId: op.id, callsign: op.callsign,
        enemyId: target.id, label: target.label, short: kindLabel,
        x: target.x, y: target.y, floor: target.floor || 0,
        count: containedCount
      };
      if (target.anomalyId) capture.anomalyId = target.anomalyId;
      ev('contain', capture);
      addFlag(op.callsign + ' 封存了 ' + kindLabel + '（本局已收容 ' + containedCount + '）', 'good');
      say('contain', { opId: op.id });
    }

    function abortContain(op, reason) {
      op.busy = null;
      op.containT = 0;
      op.containTarget = null;
      op.containHp0 = null;
      ev('containFail', { opId: op.id, callsign: op.callsign, reason: reason });
      addFlag(op.callsign + (reason === 'hurt' ? ' 中弹，封存中断' : ' 收容条件失效，封存中断'), 'bad');
      say('containFail', { opId: op.id });
    }

    /* 决策拍：目标还活着就派人过去；已经有人在收就让他继续 */
    function dispatchContain() {
      if (rtCmd.retreat || failed) return;
      var id = rtCmd.containId;
      if (!id) return;
      var target = null;
      enemies.forEach(function (e) { if (e.id === id) target = e; });
      /* 已经有人在封存就不看条件了：目标中途醒来也得让他打包完，
         否则队员刚蹲下就恢复射击，永远收不成。 */
      var inProgress = false;
      operators.forEach(function (o) {
        if (o.busy === 'contain' && o.containTarget === id) inProgress = true;
      });
      if (!inProgress && (!target || !enemyContainable(target))) {
        /* 目标被打死或已站起来、且没人正在处理：撤销指令，别让人白跑 */
        rtCmd.containId = null;
        return;
      }
      if (!target) { rtCmd.containId = null; return; }
      var worker = null;
      operators.forEach(function (o) {
        if (o.busy === 'contain' && o.containTarget === id) worker = o;
      });
      if (!worker) {
        var best = 1e9;
        operators.forEach(function (o) {
          if (o.status !== 'ok' || !o.entered || o.outside || o.busy || o.evacTarget || o.aidTarget ||
              !rtCoverCanLeave(o, false)) return;
          if (MULTI && o.floor !== (target.floor || 0)) return;
          var d = TAC.dist(o.x, o.y, target.x, target.y);
          if (d < best) { best = d; worker = o; }
        });
      }
      if (!worker) return;
      /* 已经在封存的人不要每拍重新判断距离——每拍重置一次计时，
         4.5 秒永远走不完。 */
      if (worker.busy === 'contain') return;
      var d2 = TAC.dist(worker.x, worker.y, target.x, target.y);
      /* 2.6 而不是 2.2：队员被身体挡住时会停在 2.2 出头，
         阈值卡在 2.2 会让「已经贴脸站着」的人永远不算到位。 */
      if (d2 > 2.6) {
        var wsp = spOf(worker);
        var path = wsp.findPath(worker.x, worker.y, target.x, target.y);
        if (path) emitMove(worker, 'op', path, 'contain', 19);
        return;
      }
      if (!rtCoverCanLeave(worker, true)) return;
      worker.busy = 'contain';
      worker.containTarget = id;
      worker.containT = containSeconds(worker);
      worker.containHp0 = worker.hp;
      ev('containStart', {
        opId: worker.id, callsign: worker.callsign, enemyId: id,
        label: target.label, short: target.short, sec: worker.containT
      });
      addFlag(worker.callsign + ' 开始封存 ' + (target.short || target.label), 'info');
    }

    function rtContain(dt) {
      operators.forEach(function (op) {
        if (op.busy !== 'contain' || !op.containT) return;
        var target = null;
        enemies.forEach(function (e) { if (e.id === op.containTarget) target = e; });
        /* 掉血 ≥3（一次标准枪伤）才断：擦伤就断的话，4.5 秒里必被打断，
           收容等于永远做不成。 */
        var hurt = typeof op.containHp0 === 'number' && op.hp <= op.containHp0 - 3 * op.hpScale;
        /* 一旦开始封存就锁定：目标中途醒来也照样打包完。
           闪光只有十几秒，若要求「全程保持眩晕」，远一点的局永远收不成；
           真正的风险已经由「封存者中弹即中断」承担。 */
        var stillThere = target &&
          (target.status === 'active' || (target.status === 'down' && target.recoverable));
        if (rtCmd.retreat || !stillThere || op.status !== 'ok') {
          abortContain(op, hurt ? 'hurt' : 'lost');
          return;
        }
        if (hurt && fx.phaseClamp && fx.phaseClamp.opId === op.id && !phaseClampUsed) {
          phaseClampUsed = true;
          op.containHp0 = op.hp;
          specialUsed('phaseClamp', fx.phaseClamp.name, op.callsign + ' 继续封存 ' + target.short + '。');
          ev('phaseClamp', { opId: op.id, enemyId: target.id, callsign: op.callsign });
          hurt = false;
        }
        if (hurt) {
          abortContain(op, hurt ? 'hurt' : 'lost');
          return;
        }
        op.containT -= dt;
        if (op.containT <= 0) containEnemy(target, op);
      });
    }

    /* ---------- v3.7.0 敌方投掷物 ----------
       压制手与自爆兵会在 5~16 距离甩一颗延时雷：落地画圈，约 1.7 秒后炸。
       目的不是加伤害，是「逼位置」——你蹲在好掩体后面不动，他就把掩体
       变成不能待的地方。每敌最多 3 颗、同时最多 2 颗在飞，避免铺满地面。 */
    function enemyThrowsGrenade(e) {
      var r = roleOf(e);
      /* 注意：missions 模板里没有 mg 敌人，「压制手」实际不存在。
         所以真正会扔雷的是自爆兵与步枪兵——前者频繁、后者偶尔。
         只挂这两种，30 局里才能稳定出现十几次，玩家才会真的记住这件事。 */
      return r === 'bomber' || r === 'suppressor' || r === 'rifleman';
    }

    function blastHurtOp(o, dmg, t, count) {
      o.hp -= dmg;
      o.hpLost = (o.hpLost || 0) + dmg;
      o.suppressed = Math.min(1, (o.suppressed || 0) + 0.35 * count);
      if (o.hp <= 0) {
        o.hp = 0;
        o.status = 'downed';
        rtCasualtyChanged = true;
        o.bleedOut = bleedBudget();
        o.reviving = false;
        o.dragDone = false;
        o.downBy = t.ownerLabel || '投掷物';
        o.downCause = 'blast';
        o.downFloor = typeof o.floor === 'number' ? o.floor : 0;
        ev('downed', {
          opId: o.id, callsign: o.callsign, role: o.role,
          source: (t.ownerLabel || '敌方') + ' 的投掷物', sourceId: t.ownerId,
          damageKind: 'blast', bleedOut: bleedBudget()
        });
        addFlag(o.callsign + ' 被投掷物炸倒，' + (RT_MODE ? '90 秒' : BLEED_ROUNDS + ' 回合') + '内需救援', 'bad');
      } else {
        ev('wound', {
          opId: o.id, callsign: o.callsign, dmg: dmg, hp: o.hp, hpMax: o.hpMax,
          source: (t.ownerLabel || '敌方') + ' 的投掷物', sourceId: t.ownerId, damageKind: 'blast'
        });
      }
    }

    function blastAt(t) {
      var hit = 0;
      var knight = whiteKnightInCombat();
      var protectedOps = [];
      var redirectedDamage = 0;
      var knightDamage = 0;
      var knightHits = 0;
      operators.forEach(function (o) {
        if (!inCombat(o)) return;
        if (MULTI && (o.floor || 0) !== (t.floor || 0)) return;
        var d = TAC.dist(t.x, t.y, o.x, o.y);
        if (d > RTC.EN_THROW.R) return;
        /* 边缘吃半伤：中心是「必须离开」，边缘是「站这儿很亏」 */
        var dmg = d <= RTC.EN_THROW.R * 0.55 ? RTC.EN_THROW.DMG
          : Math.max(1, Math.round(RTC.EN_THROW.DMG * 0.5));
        if (loadout.gear && loadout.gear.heavyArmor) dmg = Math.max(1, dmg - 1);
        dmg *= o.hpScale;
        if (knight) {
          knightDamage += dmg;
          knightHits++;
          if (o !== knight) {
            protectedOps.push(o);
            redirectedDamage += dmg;
            transferredDamageScore(knight, o, dmg);
          }
        } else {
          blastHurtOp(o, dmg, t, 1);
        }
        hit++;
      });
      // One detonation resolves as one hit to the White Knight, regardless of roster order.
      if (protectedOps.length) logSacrifice(knight, protectedOps, redirectedDamage);
      if (knightHits) blastHurtOp(knight, knightDamage, t, knightHits);
      ev('enemyBlast', { x: t.x, y: t.y, floor: t.floor, hit: hit, label: t.ownerLabel });
      if (hit) addFlag(t.ownerLabel + ' 的投掷物命中 ' + hit + ' 人', 'bad');
    }

    function enemyThrowAt(e, target) {
      var tx = target.x + (rng() - 0.5) * 2.6;
      var ty = target.y + (rng() - 0.5) * 2.6;
      enemyThrowSeq += 1;
      var t = {
        id: 'G' + enemyThrowSeq,
        x: tx, y: ty, floor: e.floor || 0,
        left: RTC.EN_THROW.FUSE, total: RTC.EN_THROW.FUSE,
        ownerId: e.id, ownerLabel: e.short || e.label || '敌方'
      };
      enemyThrows.push(t);
      ev('enemyThrow', {
        enemyId: e.id, label: t.ownerLabel,
        x: tx, y: ty, floor: t.floor, total: t.total
      });
      say('throwIn', {
        x: tx, y: ty, floor: t.floor,
        still: function () { return enemyThrows.indexOf(t) >= 0; }
      });
    }

    /* ---------- v3.8.0 战术提示气泡 ----------
       只挂在「已经看得见、但四个方向同时在动时容易漏」的状态上。三条纪律：
       1) 常规提示（pri 2）延迟 0.6~1.2 秒、60% 概率触发——先给玩家自己看见的机会，
          没看见才有人开口；关键事件（pri 3：队友倒地/手雷/伏击/目标逃/自爆贴脸）不吃这两条。
       2) 同一时刻只允许一个人说话：全局 6 秒、同一个人 4 秒。
       3) 到点时用 still() 复核状态，状态已经变了就整句丢弃——
          说错比不说更坑，宁可这局静默。
       队列与冷却变量声明在文件顶部（rtSession 提前 return 之前）。 */

    /* 选说话人：与事发点最近的、还能说话的队员；没有坐标就取第一个 */
    function quipSpeaker(x, y, floor) {
      var best = null, bd = 1e9;
      for (var i = 0; i < operators.length; i++) {
        var o = operators[i];
        if (o.status !== 'ok' || !o.entered || o.outside) continue;
        if (x == null) { if (!best) best = o; continue; }
        if (MULTI && (o.floor || 0) !== (floor || 0)) continue;
        var d = TAC.dist(o.x, o.y, x, y);
        if (d < bd) { bd = d; best = o; }
      }
      return best;
    }

    function say(key, opts) {
      if (!RT_MODE || !QUIPS) return;
      opts = opts || {};
      var pri = QUIPS.pri(key);
      if (pri < 3) {
        if (rtElapsed - quipLastAt < QUIPS.GAP) return;
        if (quipRng() > QUIPS.CHANCE) return;
      }
      if (quipQueue.length >= 4) quipQueue.shift();
      quipQueue.push({
        at: rtElapsed + (pri >= 3 ? 0 : QUIPS.DELAY + quipRng() * QUIPS.JITTER),
        key: key,
        x: opts.x == null ? null : opts.x,
        y: opts.y == null ? null : opts.y,
        floor: opts.floor || 0,
        opId: opts.opId || null,
        still: opts.still || null
      });
    }

    function rtQuips() {
      if (!quipQueue.length) return;
      for (var i = 0; i < quipQueue.length; i++) {
        var q = quipQueue[i];
        if (q.at > rtElapsed) continue;
        quipQueue.splice(i, 1);
        i--;
        if (q.still && !q.still()) continue;
        var op = q.opId ? opById(q.opId) : quipSpeaker(q.x, q.y, q.floor);
        if (!op || op.status !== 'ok' || !op.entered || op.outside) continue;
        if (rtElapsed - (quipLastBy[op.id] || -99) < QUIPS.OP_GAP) continue;
        var text = QUIPS.pick(q.key, quipRng);
        if (!text) continue;
        op.say = { text: text, t: rtElapsed };
        quipLastBy[op.id] = rtElapsed;
        quipLastAt = rtElapsed;
        ev('quip', {
          opId: op.id, callsign: op.callsign, key: q.key, text: text,
          x: op.x, y: op.y, floor: op.floor || 0
        });
      }
    }

    /* 状态型提示：不挂在某条伤害链路上，而是每帧比对状态。
       好处是「怎么倒的」「被什么压的」都不影响判断——状态本身是事实，
       不需要在三条伤害路径上各挂一遍，也不会漏掉投掷物、自爆这些旁支。 */
    function rtQuipWatch() {
      var i, j, o, e;
      for (i = 0; i < operators.length; i++) {
        o = operators[i];
        if (o._qStatus === undefined) o._qStatus = o.status;
        if (o.status === 'downed' && o._qStatus !== 'downed') {
          say('teamDown', { x: o.x, y: o.y, floor: o.floor });
        }
        if (o.status === 'ok') {
          if (o.hp <= o.hpMax * 0.5) {
            if (!o._qHurt) { o._qHurt = true; say('wounded', { opId: o.id }); }
          } else if (o.hp > o.hpMax * 0.6) {
            o._qHurt = false;
          }
          if ((o.suppressed || 0) >= 0.7) {
            if (!o._qPin) { o._qPin = true; say('suppressed', { opId: o.id }); }
          } else if ((o.suppressed || 0) < 0.25) {
            o._qPin = false;
          }
        }
        o._qStatus = o.status;
      }
      /* 自爆兵贴到 7 单位内喊一次；跑开或死掉后重置，允许第二次 */
      for (i = 0; i < enemies.length; i++) {
        e = enemies[i];
        if (roleOf(e) !== 'bomber') continue;
        if (e.status !== 'active' || e.hp <= 0) { e._qNear = false; continue; }
        var near = false;
        for (j = 0; j < operators.length; j++) {
          o = operators[j];
          if (o.status !== 'ok' || !o.entered || o.outside) continue;
          if (MULTI && (o.floor || 0) !== (e.floor || 0)) continue;
          if (TAC.dist(o.x, o.y, e.x, e.y) < 7) { near = true; break; }
        }
        if (near && !e._qNear) {
          e._qNear = true;
          say('volatile', { x: e.x, y: e.y, floor: e.floor });
        }
        if (!near) e._qNear = false;
      }
    }

    /* 躲雷：投掷物落地后还有 1.7 秒，站在圈里就是白挨。
       真人会跑，AI 也必须跑——否则「逼位」就只是「定点扣血」。
       正在救人/封存的除外：手上有人，跑不了。

       v3.7.0 修正：原来「看见即闪避」，1.7 秒内必跑出圈，19 次爆炸 0 命中，
       投掷手等于没有牙齿。现在给每人一个反应延迟（0.35~1.5s 随机），
       并且只有「在引信烧完前跑得到」才起跑——反应慢的、被堵住的会被炸到。
       这样投掷手是真实威胁，但会看圈、会提前挪位的人照样能躲。 */
    function rtDodgeThrows() {
      if (!enemyThrows.length) return;
      operators.forEach(function (o) {
        if (o.status !== 'ok' || !o.entered || o.outside || o.evacTarget) return;
        if (o.busy === 'rescue' || o.busy === 'contain') return;
        if (o.dodgeUntil && rtElapsed < o.dodgeUntil) return;
        if (!o.dodgeReact) o.dodgeReact = {};
        for (var i = 0; i < enemyThrows.length; i++) {
          var t = enemyThrows[i];
          if (MULTI && (t.floor || 0) !== (o.floor || 0)) continue;
          var d = TAC.dist(t.x, t.y, o.x, o.y);
          if (d > RTC.EN_THROW.R + 1.3) continue;
          /* 反应延迟：同一颗雷每人的起跑时刻只掷一次骰子 */
          if (o.dodgeReact[t.id] == null) o.dodgeReact[t.id] = rtElapsed + 0.3 + rng() * 1.35;
          if (rtElapsed < o.dodgeReact[t.id]) continue;
          var sp = spOf(o);
          var dx = o.x - t.x, dy = o.y - t.y;
          var dd = Math.sqrt(dx * dx + dy * dy) || 0.001;
          var outR = RTC.EN_THROW.R + 2.0;
          var goal = sp.nearestFree(o.x + (dx / dd) * outR, o.y + (dy / dd) * outR);
          if (!goal) continue;
          /* 别把闪避点选到敌人身上：nearestFree 只避墙，不认身体 */
          var nearFoe = false;
          for (var ei = 0; ei < enemies.length; ei++) {
            var ef = enemies[ei];
            if (ef.status !== 'active' || ef.hp <= 0) continue;
            if (MULTI && (ef.floor || 0) !== (o.floor || 0)) continue;
            if (TAC.dist(goal.x, goal.y, ef.x, ef.y) < RTC.CONTACT_D + 0.8) { nearFoe = true; break; }
          }
          if (nearFoe) continue;
          /* 跑到圈外要 dist/17 秒，引信不够就别白费动作 */
          if (TAC.dist(o.x, o.y, goal.x, goal.y) / 17 > t.left - 0.1) continue;
          var path = sp.findPath(o.x, o.y, goal.x, goal.y);
          if (!path || !path.length) continue;
          if (emitMove(o, 'op', path, 'dodge', 17)) {
            o.dodgeUntil = rtElapsed + 1.0;
            o.contactId = null;
            break;
          }
        }
      });
    }

    function rtEnemyThrows(dt) {
      /* 先在飞，再决定要不要扔新的 */
      for (var i = enemyThrows.length - 1; i >= 0; i--) {
        var t = enemyThrows[i];
        t.left -= dt;
        if (t.left <= 0) {
          enemyThrows.splice(i, 1);
          blastAt(t);
        }
      }
      enemies.forEach(function (e) {
        if (!enemyThrowsGrenade(e)) return;
        if (e.throwCd == null) { e.throwCd = 5 + rng() * 5; return; }
        if (e.status !== 'active' || e.hp <= 0 || e.hidden || e.stun > 0 || e.stairT > 0) return;
        e.throwCd -= dt;
        if (e.throwCd > 0) return;
        var isBomber = roleOf(e) === 'bomber';
        if (e.throwsLeft == null) e.throwsLeft = isBomber ? 4 : 2;
        if (e.throwsLeft <= 0) { e.throwCd = 999; return; }
        /* 全局预算：高难度敌人多，不封顶会让投掷数量线性膨胀，
           收容档直接被炸穿。按敌量给个软上限。 */
        if (enemyThrowTotal >= 4 + enemies.length) { e.throwsLeft = 0; e.throwCd = 999; return; }
        if (enemyThrows.length >= RTC.EN_THROW.MAX) { e.throwCd = 1.0; return; }
        var best = null, bestD = 1e9;
        operators.forEach(function (o) {
          var d = TAC.dist(e.x, e.y, o.x, o.y);
          if (d < 5 || d > 16 || !canSense(e, o)) return;
          if (d < bestD) { bestD = d; best = o; }
        });
        if (!best) { e.throwCd = 1.2 + rng() * 0.8; return; }
        enemyThrowAt(e, best);
        enemyThrowTotal += 1;
        e.throwsLeft -= 1;
        e.throwCd = isBomber ? (9 + rng() * 5) : (16 + rng() * 7);
      });
    }

    function rtDoBeat() {
      pressured = {};
      focus = {};
      rescueWatch = null;
      spotClaims = {};
      operators.forEach(function (o) {
        o.jammed = false;
      });

      enemies.forEach(function (e) {
        if (!e.hidden || e.status !== 'active') return;
        if (round >= (e.revealRound || 3) || (loadout.gear && loadout.gear.thermal)) {
          e.hidden = false;
          ev('lurkerReveal', {
            enemyId: e.id, label: e.label, short: e.short,
            x: e.x, y: e.y, round: round
          });
          say('lurker', { x: e.x, y: e.y, floor: e.floor });
          addFlag(e.short + ' 从掩体后显现', 'bad');
        }
      });

      rtCasualtyChanged = false;
      rtCasualtyDecision();
      if (RESCUE_OBJECTIVE) rescueObjectiveTick();
      castCombatSkills();
      rtRunGearQueue();
      dispatchContain();
      /* v3.2：集火指派先于选点——两人选点时互斥占位（crowdPenalty），
         天然形成左右两个射角；开火时对同一目标加权。 */
      assignFocusPair();

      /* 敌人先动：他们被枪声惊起，位置变化会影响队员的选点 */
      enemies.forEach(function (en) { enemyStep(en, round); });
      var movers = [], followers = [], entrySlots = {};
      operators.forEach(function (op) {
        op.boundRole = null;
        if (op.status !== 'ok' || !op.entered || op.outside) return;
        var slot = entrySlots[op.entryId] || 0;
        entrySlots[op.entryId] = slot + 1;
        (slot % 2 === rtBeat % 2 ? movers : followers).push(op);
      });
      rtRefreshCover();
      var decisionOrder = movers.concat(followers);
      decisionOrder.forEach(function (op) {
        if (op.evacTarget) rtEvacMove(op);
        else if (op.aidTarget) rtAidMove(op);
        else if (RESCUE_OBJECTIVE && op.id === hostageEscortId) rescueEscortMove(op);
        else opMove(op, round);
      });

      var coverIds = [];
      operators.forEach(function (op) {
        if (op.boundRole === 'cover') coverIds.push(op.id);
      });
      ev('bound', { round: rtBeat, cover: coverIds });

      tickSkillFx();
      gainSkillCharge();
    }

    for (round = 1; round <= maxRounds; round++) {
      time += 1.4;
      firstRound = round === 1;
      pressured = {};
      focus = {};
      rescueWatch = null;
      /* 卡壳只中断当前回合：每回合开始清除，避免一次卡壳全场免疫 */
      operators.forEach(function (o) {
        o.jammed = false;
        o.busy = null;
        if (o.suppressed > 0) o.suppressed *= 0.55;
      });
      enemies.forEach(function (e) {
        if (e.suppressed > 0) e.suppressed *= 0.55;
      });

      /* 倒地者先结算失血，再进入移动——救援窗口是有限的 */
      tickDowned(round);

      /* 移动先于射击：位置决定这一回合谁能打到谁 */
      movePhase(round);
      time += 0.6;

      enemies.forEach(function (e) {
        if (!e.hidden || e.status !== 'active') return;
        if (round >= (e.revealRound || 3) || (loadout.gear && loadout.gear.thermal)) {
          e.hidden = false;
          ev('lurkerReveal', {
            enemyId: e.id, label: e.label, short: e.short,
            x: e.x, y: e.y, round: round
          });
          say('lurker', { x: e.x, y: e.y, floor: e.floor });
          addFlag(e.short + ' 从掩体后显现', 'bad');
        }
      });

      castCombatSkills();

      for (var oi = 0; oi < operators.length; oi++) {
        opShoot(operators[oi], round);
        if (activeEnemies().length === 0) break;
      }

      /* 看护对人质的威胁 */
      if (guard && guard.status === 'active' && guardTimer !== null) {
        if (guard.stun > 0) {
          /* 被闪光压制，计时暂停 */
        } else {
          guardTimer -= 1;
          if (guardTimer === 1 && !guardWarned) {
            guardWarned = true;
            ev('guardThreat', { secondsLeft: 1 });
            addFlag('人质看护开始动作，时间只剩一回合', 'bad');
          }
          if (guardTimer <= 0) {
            hostage.status = 'dead';
            ev('hostageDown', { cause: 'guard' });
            addFlag('人质看护在最后一刻开枪', 'bad');
            failed = true;
            failReason = '人质死亡';
            break;
          }
        }
      }

      /* 抓捕目标的逃跑 */
      if (hvt && hvt.status === 'active' && !hvtEscaped && escapeTimer !== null) {
        if (hvt.stun > 0) {
          /* 闪光压制，暂停逃跑 */
        } else if (escapeBlocked) {
          /* 退路被切断 */
        } else {
          escapeTimer -= 1;
          if (escapeTimer === 1 && !escapeWarned) {
            escapeWarned = true;
            ev('hvtFlee', { stage: 'last' });
            addFlag('目标已到' + escEntryLabel + '，只剩一回合', 'bad');
          } else if (escapeTimer === 2) {
            ev('hvtFlee', { stage: 'move' });
          }
          if (escapeTimer <= 0) {
            hvt.status = 'escaped';
            hvtEscaped = true;
            ev('hvtEscaped', {});
            addFlag('目标从' + escEntryLabel + '逃走', 'bad');
            failed = true;
            failReason = '目标逃脱';
            break;
          }
        }
      }

      /* 携带体携样本撤离 */
      if (escapeCarrier && escapeCarrier.status === 'active' && escapeTimer !== null && !hvt) {
        if (escapeCarrier.stun > 0) {
          /* 被闪光压制 */
        } else if (escapeBlocked) {
          /* 撤离通道被封锁 */
        } else {
          escapeTimer -= 1;
          if (escapeTimer === 1 && !escapeWarned) {
            escapeWarned = true;
            ev('escapeFlee', { stage: 'last', carrier: escapeCarrier.label, carrierId: escapeCarrier.id });
            addFlag(escapeCarrier.short + '已接近' + escEntryLabel + '，只剩一回合', 'bad');
          } else if (escapeTimer === 2) {
            ev('escapeFlee', { stage: 'move', carrier: escapeCarrier.label, carrierId: escapeCarrier.id });
          }
          if (escapeTimer <= 0) {
            escapeCarrier.status = 'escaped';
            ev('escapeDone', { carrier: escapeCarrier.label, carrierId: escapeCarrier.id });
            addFlag(escapeCarrier.short + '携样本箱从' + escEntryLabel + '逃走', 'bad');
            failed = true;
            failReason = '情报被带离';
            break;
          }
        }
      }

      /* 敌方射击：自动武器一回合两串。
         血量模式下一次命中只掉 3 点，单串火力压不出「必须救人」的紧迫感。 */
      var volleyShots = 0;
      var volleyHits = 0;
      for (var fi = 0; fi < enemies.length; fi++) {
        var shooter = enemies[fi];
        var canFire = shooter.status === 'active' && shooter.hp > 0 &&
          !shooter.hidden && shooter.stun <= 0 && !shooter.hesitated;
        if (canFire) volleyShots++;
        if (enemyShoot(shooter, round)) volleyHits++;
        var autoKind = weaponKind(shooter.weapon);
        if (canFire && shooter.hp > 0 && (autoKind === 'rifle' || autoKind === 'smg' || autoKind === 'mg')) {
          volleyShots++;
          if (enemyShoot(shooter, round, true)) volleyHits++;
        }
      }
      if (volleyShots > 0 && volleyHits === 0 && round <= 4) {
        ev('enemyVolley', {
          shots: volleyShots,
          round: round,
          shooterIds: enemies.filter(function (e) {
            return e.status === 'active' && e.hp > 0 && !e.hidden && e.stun <= 0;
          }).map(function (e) { return e.id; })
        });
      }

      if (operators.every(function (o) { return o.status !== 'ok'; })) {
        failed = true;
        failReason = '小队失去行动能力';
        ev('teamDown', {});
        break;
      }

      if (activeEnemies().length === 0) {
        allEnemiesDown = true;
        break;
      }

      /* 状态衰减 */
      enemies.forEach(function (e) { if (e.stun > 0) e.stun -= 1; });
      if (hvt && hvt.stun > 0) hvt.stun -= 1;
      if (smokeRounds > 0) smokeRounds -= 1;
      if (gasRounds > 0) gasRounds -= 1;
      tickSkillFx();
      gainSkillCharge();
    }

    function settle() {
    /* ---------- 7. 目标结算 ---------- */
    if (!failed && !RESCUE_OBJECTIVE) {
      allEnemiesDown = activeEnemies().length === 0;
      if (!allEnemiesDown) {
        failed = true;
        failReason = '清剿超时，残敌仍具威胁';
        ev('timeout', {});
      }
    }

    if (RESCUE_OBJECTIVE && !failed && hostage.status !== 'extracted') {
      failed = true;
      failReason = hostage.status === 'dead' ? '人质未能生还' : '人质尚未撤出';
    }

    if (!RESCUE_OBJECTIVE && !failed && missionKind(mission) === 'rescue') {
      if (hostage.status !== 'safe') {
        failed = true;
        failReason = '人质未能生还';
      } else {
        ev('clear', {});
      }
    }

    if (!failed && missionKind(mission) === 'clear') {
      if (escapeCarrier && escapeCarrier.status === 'escaped') {
        failed = true;
        failReason = '情报被带离';
      } else if (escapeCarrier && (escapeCarrier.status === 'down' || (RT_MODE && escapeCarrier.status === 'contained'))) {
        ev('caseSecure', {});
      }
    }

    if (!failed && missionKind(mission) === 'capture') {
      if (!hvt || hvt.status === 'killed') {
        failed = true;
        failReason = '目标死亡';
      } else if (hvt.status === 'escaped' || hvtEscaped) {
        failed = true;
        failReason = '目标逃脱';
      } else if (activeEnemies().length === 0) {
        hvt.status = 'captured';
        hvt.captured = true;
        ev('capture', { name: hvt.name });
      }
    }

    if (RT_MODE) {
      operators.forEach(function (o) {
        if (o.evacTarget) rtClearEvacuation(o);
        if (o.status !== 'downed') return;
        o.status = 'kia';
        o.bleedOut = 0;
        o.casualtyLost = true;
        o.treatBy = null;
        var cause = operators.every(function (op) { return op.status !== 'ok'; }) ? 'team_down' :
          (rtElapsed >= rtTimeLimit ? 'time_limit' : (rtCmd.retreat ? 'withdrawal' : 'unreachable'));
        ev('casualtyLost', { opId: o.id, callsign: o.callsign, x: o.x, y: o.y, floor: o.floor, reason: cause });
        addFlag(o.callsign + ' 未能救回或撤出，确认阵亡', 'bad');
      });
    }
    var success = !failed;
    ev('objective', { success: success, reason: failReason || '目标完成' });
    end(success, failReason || '目标完成');

    return finalize(success, failReason, {
      events: events,
      mission: mission,
      plan: plan,
      loadout: loadout,
      operators: operators,
      enemies: enemies,
      hvt: hvt,
      hostage: hostage,
      flags: flags,
      stats: {
        /* 实时模式：战斗用时取 rtElapsed（与超时判定/进度条同口径），
           不含突入前叙事时间（接敌/等待/破门共 7~28s），否则战报用时
           会超过 timeLimit 上限；回合制保持原口径 */
        time: Math.round(RT_MODE ? rtElapsed : time),
        /* 狙击支援战绩（步骤 4）：run.js 战后表现结算读取 */
        sniper: sniperUnit ? {
          id: sniperUnit.id || null,
          callsign: sniperUnit.callsign || 'OW',
          kills: rtSniperKills,
          shots: rtSniperShots,
          pins: rtSniperPins,
          bossDown: rtSniperBossDown,
          magMax: sniperMagSize()
        } : null,
        roundsFired: totalFired,
        hits: totalHits,
        noise: noise,
        surprise: Math.round(surprise * 10) / 10,
        armedCount: enemies.length,
        guardTimer: guardTimer,
        escapeBlocked: escapeBlocked,
        flashRounds: flashRounds,
        throwable: throwableUsed
      }
    });
    }
    return settle();

    /* v3.5.3：队员「当前想做的事」。移除了战斗日志与字幕条，战场信息全靠
       单位头顶的意图标签。敌人本来就有这套浮词（AI 决定 charge/rout），
       队员这边由状态与路线反推，保证玩家随时知道每个人在干什么。
       hold=true 的行为（行进、包扎、倒地）标签常驻到行为结束；
       hold=false 的瞬时状态只闪一下。 */
    function rtOpIntent(o) {
      if (o.status === 'kia') return null;
      if (o.status === 'downed') {
        if (o.draggedBy) return { t: '被拖撤', k: 'move', hold: true };
        return o.reviving
          ? { t: '被救治', k: 'info', hold: true }
          : { t: '倒地', k: 'warn', hold: true };
      }
      if (o.stairT > 0) return { t: '换层', k: 'move', hold: true };
      if (o.dragging) return { t: o.evacTarget ? '拖撤' : '拖救', k: 'move', hold: true };
      /* busy==='rescue' 是数秒的包扎倒计时，比 route 更能说明他为什么站着不动 */
      if (o.busy === 'rescue') return { t: '包扎', k: 'info', hold: true };
      if (o.busy === 'contain') return { t: '收容', k: 'info', hold: true };
      if (o.route && o.routeReason) {
        return { t: MOVE_INTENT[o.routeReason] || '移动', k: 'move', hold: true };
      }
      if (o.boundRole === 'cover' && o.entered && !o.outside) return { t: '掩护中', k: 'info', hold: true };
      if (o.outside) return { t: '已撤离', k: 'mute', hold: true };
      if (!o.entered) return { t: '待入', k: 'mute', hold: false };
      /* 端着枪找目标、或者真的没命令：都算待命，玩家看到这两个字就知道没卡死 */
      return { t: '待命', k: 'mute', hold: false };
    }

    /* 实时渲染快照（步骤 3）：渲染层每帧读取；结算快照复用同一结构 */
    function stateSnapshotNow() {
      var snapshot = {
        clock: RT_MODE ? rtElapsed : time,
        round: RT_MODE ? Math.min(15, 1 + Math.floor(rtElapsed / RTC.EQ_ROUND_SEC)) : round,
        guardSec: RT_MODE && (!RESCUE_OBJECTIVE || hostageFound || rtWarnedG) ? rtGuardSec : null,
        escapeSec: RT_MODE ? rtEscapeSec : null,
        floors: MULTI ? mission.floors.map(function (f) {
          return { index: f.index, name: f.name, theme: f.theme, stairs: f.stairs, darkZones: f.darkZones };
        }) : null,
        enemies: enemies.map(function (e) {
          return {
            id: e.id, label: e.label, short: e.short, depth: e.depth,
            floor: e.floor || 0,
            x: e.x, y: e.y, status: e.status, hp: e.hp, hpMax: e.hpMax || e.hp,
            behavior: e.behavior, stunned: e.stun > 0,
            role: roleOf(e), roleLabel: roleProfile(e).label,
            /* 是否正在赶路：探针用它区分「自己选的站位」与「路过」 */
            moving: RT_MODE ? !!e.route : false,
            traits: e.traits || [], armorHp: e.armorHp || 0, hidden: !!e.hidden,
            containable: enemyContainable(e),
            facing: e.faceShow == null ? (e.facing || 0) : e.faceShow, suppressed: e.suppressed || 0,
            /* v3.8.3：交火节律的对外读数。渲染层不消费，但探针要靠它
               证明「缩头/探头真的在跑」——没有这条，机制写错了也看不出来。 */
            peek: e.peek || 'up', peekOn: !!e.peekOn, feint: !!e.feint,
            /* v3.13.0：交火节奏外显。渲染层用 fireCd 在开火前 0.22 秒
               给单位加「抬枪」预备态——否则两次射击之间人是完全静止的。 */
            fireCd: Math.max(0, Math.round((e.fireCd || 0) * 100) / 100),
            /* v3.8.4：敌人「以为你在哪」。渲染层不用，但探针要靠它证明
               通报真的被延迟和打偏了——否则「改了但没生效」看不出来。 */
            suspect: e.sense ? (e.sense.suspect || 0) : 0,
            knownX: e.sense && e.sense.known ? Math.round(e.sense.known.x * 100) / 100 : null,
            knownY: e.sense && e.sense.known ? Math.round(e.sense.known.y * 100) / 100 : null,
            /* 只有在「真的还在走这条包抄路线」时才算，否则到达之后
               routeReason 会一直挂着，指标会虚高成几十秒。 */
            flanking: isFlanking(e) && !!e.route,
            routeToX: e.route && e.route.length ? Math.round(e.route[e.route.length - 1].x * 10) / 10 : null,
            routeToY: e.route && e.route.length ? Math.round(e.route[e.route.length - 1].y * 10) / 10 : null,
            stairT: e.stairT || 0, stairTarget: e.stairTarget == null ? null : e.stairTarget
          };
        }),
        /* 排查读数：只给探针看，界面不消费 */
        aiDbg: aiDbg,
        operators: operators.map(function (o) {
          var snapshotOp = {
            id: o.id, callsign: o.callsign, role: o.role, status: o.status,
            entryId: o.entryId, outside: o.outside, entered: o.entered,
            floor: o.floor || 0,
            charge: o.charge || 0, chargeMax: o.chargeMax || 0,
            skillName: o.skill ? o.skill.name : null,
            skillQuality: o.skill ? o.skill.quality : null,
            x: o.x, y: o.y, facing: o.faceShow == null ? (o.facing || 0) : o.faceShow,
            inCover: o.inCover || 0,
            dragging: o.dragging || null,
            hp: o.hp, hpMax: o.hpMax, hpScale: o.hpScale, bleedOut: o.bleedOut || 0,
            stairT: o.stairT || 0, stairTarget: o.stairTarget == null ? null : o.stairTarget,
            intent: rtOpIntent(o),
            reloadT: o.reloadT || 0,
            /* v3.13.0：同敌人快照，渲染层用它做开火前的抬枪预备动作 */
            fireCd: Math.max(0, Math.round((o.fireCd || 0) * 100) / 100),
            posture: postureOf(o).label,
            /* v3.8.0 台词气泡：只在这一句还活着的时候带出去，过期自动消失 */
            say: (RT_MODE && o.say && (rtElapsed - o.say.t) < (QUIPS ? QUIPS.TTL : 2.2))
              ? o.say.text : null
          };
          if (RT_MODE) snapshotOp.noFireReason = rtOpNoFireReason(o);
          return snapshotOp;
        }),
        hvt: hvt ? { x: hvt.x, y: hvt.y, floor: hvt.floor || 0, status: hvt.status, stun: hvt.stun || 0 } : null,
        hostage: hostage ? { x: hostage.x, y: hostage.y, floor: hostage.floor || 0, status: hostage.status } : null,
        /* 在飞的敌方投掷物：tacview 画警示圈，圈内收缩表示剩余引信 */
        throws: enemyThrows.map(function (t) {
          return {
            id: t.id, x: t.x, y: t.y, floor: t.floor,
            left: Math.max(0, t.left), total: t.total, radius: RTC.EN_THROW.R
          };
        }),
        /* 狙击支援充能态（4+1 槽位）：UIS 充能环与探针读取 */
        sniper: sniperUnit ? {
          callsign: sniperUnit.callsign || 'OW',
          name: sniperUnit.name || '',
          charge: Math.min(rtSnT, sniperChargeSec()),
          need: sniperChargeSec(),
          ready: rtSnT >= sniperChargeSec() && rtSnMag > 0,
          mag: rtSnMag,
          magMax: sniperMagSize(),
          empty: rtSnMag <= 0,
          kills: rtSniperKills,
          shots: rtSniperShots
        } : null,
        /* 宏观指令态（步骤 5）：右列指令面板读取 */
        cmd: {
          posture: rtCmd.posture,
          focusId: rtCmd.focusId,
          containId: rtCmd.containId,
          containLabel: rtCmd.containLabel,
          retreat: !!rtCmd.retreat,
          gear: rtGearLeft,
          pending: rtGearQueue.length
        }
      };
      if (RESCUE_OBJECTIVE) {
        snapshot.rescueObjective = {
          phase: hostage.status === 'extracted' ? 'extracted' : (failed || hostage.status === 'dead' ? 'failed' :
            (hostageFound ? 'escort' : 'search')),
          directionId: rescueDirection.id,
          areaId: objectiveArea.id,
          escortId: hostageEscortId,
          exitId: hostageExit ? hostageExit.id : null
        };
        if (!hostageFound) snapshot.hostage = null;
        else {
          snapshot.hostage.escortId = hostageEscortId;
          snapshot.hostage.exitId = snapshot.rescueObjective.exitId;
        }
      }
      return snapshot;
    }

    function finalize(isSuccess, reason, extra) {
      extra = extra || {};
      var ops = extra.operators || operators;
      var downedCount = ops.filter(function (o) { return o.status === 'downed'; }).length;
      var kia = ops.filter(function (o) { return o.status === 'kia'; }).length;
      var woundedCount = ops.filter(function (o) {
        return o.status === 'ok' && o.hp < o.hpMax;
      }).length;
      var hpLost = ops.reduce(function (sum, o) { return sum + (o.hpLost || 0); }, 0);
      /* 破门阶段或投掷物阶段的提前失败发生在 totalFired 初始化之前，
         直接相减会得到 NaN，评分随之失效。 */
      var fired = typeof totalFired === 'number' ? totalFired : 0;
      var elapsed = typeof time === 'number' ? Math.round(time) : 0;
      var totalFiredFinal = extra.stats && typeof extra.stats.roundsFired === 'number'
        ? extra.stats.roundsFired : fired;
      var timeFinal = extra.stats && typeof extra.stats.time === 'number'
        ? extra.stats.time : elapsed;
      var initialRounds = ops.reduce(function (s, o) { return s + o.initialRounds; }, 0);
      var roundsLeft = ops.reduce(function (s, o) { return s + Math.max(0, totalRounds(o)); }, 0);

      var score = 100;
      /* 血量模式：按失血总量扣分，打得越惨分越低，而不是只看死了几个 */
      score -= ops.reduce(function (sum, o) {
        return sum + (o.hpLost || 0) / (o.hpScale || 1) + (o.damageScoreAdjustment || 0);
      }, 0);
      score -= downedCount * 12;
      score -= kia * 28;
      score -= Math.max(0, totalFiredFinal - (RT_MODE ? 420 : 100)) * 0.12;
      score -= Math.max(0, timeFinal - (RT_MODE ? 250 : 80)) * 0.3;
      if (isSuccess && extra.stats && extra.stats.noise === 0) score += 4;
      score = clamp(score, 0, 100);

      var grade;
      if (!isSuccess) grade = 'F';
      else if (score >= 93) grade = 'S';
      else if (score >= 85) grade = 'A';
      else if (score >= 74) grade = 'B';
      else if (score >= 62) grade = 'C';
      else grade = 'D';

      var evacuatedCount = ops.filter(function (o) { return o.casualtyEvacuated; }).length;
      var notes = specialNotes.slice();
      ops.forEach(function (o) {
        if (o.sacrificeEvents > 0) {
          notes.push('白骑士 · 舍己：保护队友 ' + o.sacrificeEvents + ' 次，共承担 ' + o.sacrificeDamage + ' 点伤害。');
        }
      });
      var stats = {
        success: isSuccess,
        reason: reason || (isSuccess ? '目标完成' : '行动失败'),
        grade: grade,
        score: Math.round(score),
        time: timeFinal,
        roundsFired: totalFiredFinal,
        hits: extra.stats && typeof extra.stats.hits === 'number' ? extra.stats.hits : (totalHits || 0),
        initialRounds: initialRounds,
        roundsLeft: roundsLeft,
        wounded: woundedCount,
        downed: downedCount,
        kia: kia,
        hpLost: hpLost,
        /* 兼容旧字段：旧界面把 wia 当作「减员」读 */
        wia: downedCount + evacuatedCount,
        /* v3.6.0：收容与击杀分开统计——活捉不是击倒，战报要能分开读 */
        contained: containedCount,
        samples: containedSamples,
        containedKinds: containedKinds.slice(),
        enemiesDown: enemies.filter(function (e) { return e.status === 'down'; }).length,
        enemiesTotal: enemies.length,
        bossDown: enemies.some(function (e) { return e.isBoss && e.status === 'down'; }),
        floors: MULTI ? mission.floors.length : 1,
        /* 狙击支援战绩（步骤 4）：settle 采集，run.js 表现结算消费 */
        sniper: extra.stats && extra.stats.sniper ? extra.stats.sniper : null,
        noise: extra.stats ? extra.stats.noise : noise,
        surprise: extra.stats ? extra.stats.surprise : 0,
        armedCount: enemies.length,
        escapeBlocked: extra.stats ? extra.stats.escapeBlocked : false,
        operatorStates: ops.map(function (o) {
          return {
            id: o.id, callsign: o.callsign, name: o.name || '', role: o.role,
            cls: o.cls, status: o.status, shots: o.shots, hits: o.hits,
            posture: postureOf(o).label,
            hp: o.hp, hpMax: o.hpMax, hpScale: o.hpScale, hpLost: o.hpLost || 0,
            /* v3.5.2 荣誉榜：阵亡原因随结算一起带出，run.js 用它落名单 */
            downBy: o.downBy || null,
            downCause: o.downCause || null,
            downFloor: typeof o.downFloor === 'number' ? o.downFloor : null,
            treated: !!o.treated,
            skill: o.skill ? o.skill.name : null,
            skillQuality: o.skill ? o.skill.quality : null
          };
        }),
        skillCasts: skillCasts,
        flags: extra.flags || flags,
        hostage: hostage ? hostage.status : null,
        hvt: hvt ? hvt.status : null,
        objective: mission.objective.title,
        specialCosts: specialCosts,
        specialNotes: notes,
        tac: tacStats,
        /* v3.9.0：取权重最高的四条，再按时间排回去——回放要按时间走，
           但「值得回放」由权重决定，否则最后 10 秒的乱战会占满全部。 */
        highlights: film.slice().sort(function (a, b) {
          return (b.w - a.w) || (a.t - b.t);
        }).slice(0, 4).sort(function (a, b) { return a.t - b.t; })
      };

      if (RT_MODE) {
        stats.casualtyEvacuated = evacuatedCount;
        stats.operatorStates.forEach(function (state, i) {
          if (ops[i].casualtyEvacuated) state.casualtyEvacuated = true;
          if (ops[i].casualtyLost) state.casualtyLost = true;
        });
      }
      var stateSnapshot = stateSnapshotNow();

      return {
        valid: true,
        events: extra.events || events,
        warnings: validatePlan(mission, plan, loadout, opts).warnings,
        mission: mission,
        plan: plan,
        loadout: loadout,
        stats: stats,
        flags: extra.flags || flags,
        state: stateSnapshot
      };
    }
  }

  var api = {
    simulate: simulate,
    validatePlan: validatePlan,
    loadoutCost: loadoutCost,
    toolCompatibility: toolCompatibility,
    findEntry: findEntry,
    findTiming: findTiming,
    getFormation: getFormation,
    getTool: getTool,
    getThrowable: getThrowable,
    sniperScore: sniperScoreOf
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBEngine = api;
  }
})(typeof self !== 'undefined' ? self : this);
