/* 破门时刻 · 角色生成与成长
 * 职业、姓名池、特质、专属技能、品质、经验与等级
 */
(function (root) {
  'use strict';

  var LAST_SKILL_LEVEL = 6;
  var FAILED_PROGRESS_XP = 0.25;

  var QUALITY = {
    common: { id: 'common', name: '普通', weight: 0.65, power: 1.00, cost: 6 },
    rare: { id: 'rare', name: '稀有', weight: 0.28, power: 1.30, cost: 6 },
    containment: { id: 'containment', name: '收容级', weight: 0.07, power: 1.70, cost: 7 }
  };
  var QUALITY_ORDER = ['common', 'rare', 'containment'];

  var CLASSES = [
    {
      id: 'scout', code: 'SC', role: '尖兵', weapon: '步枪',
      portrait: 1, accent: '#8fb07a',
      desc: '短距位移与射界控制。折界步与裂隙视觉让尖兵先看到、先到位。',
      stats: { aim: [52, 68], mobility: [54, 70], endurance: [38, 54], tech: [40, 56], will: [46, 62] },
      growth: ['aim', 'mobility'],
      acc: 0.60, exposure: 1.00
    },
    {
      id: 'breacher', code: 'BR', role: '破门手', weapon: '冲锋枪',
      portrait: 2, accent: '#c9a45c',
      desc: '门与墙的专家。相位破拆与定向装药决定第一秒的主动权。',
      stats: { aim: [48, 62], mobility: [46, 62], endurance: [48, 64], tech: [56, 72], will: [44, 60] },
      growth: ['tech', 'endurance'],
      acc: 0.55, exposure: 1.05
    },
    {
      id: 'assaulter', code: 'AS', role: '突击手', weapon: '步枪',
      portrait: 3, accent: '#c2543d',
      desc: '持续火力与突进。共生反射让每一次命中都多出一次短点射。',
      stats: { aim: [54, 70], mobility: [48, 64], endurance: [44, 60], tech: [38, 54], will: [48, 64] },
      growth: ['aim', 'mobility'],
      acc: 0.58, exposure: 1.00
    },
    {
      id: 'gunner', code: 'GN', role: '机枪手', weapon: '机枪',
      portrait: 4, accent: '#6f8fa3',
      desc: '压制与火线维持。交叉压制与弹幕壁替全队挡住第一轮反击。',
      stats: { aim: [44, 60], mobility: [36, 52], endurance: [58, 74], tech: [34, 50], will: [50, 66] },
      growth: ['endurance', 'will'],
      acc: 0.50, exposure: 1.13
    },
    {
      /* 4+1 独立槽位（步骤 4）：不进楼、不受伤、无污染，场外高点自动支援。
         不参与出击编成（squadIds），只在 meta.sniperId 挂载。 */
      id: 'sniper', code: 'SN', role: '狙击手', weapon: '狙击步枪',
      portrait: 5, accent: '#c8a24a', support: true,
      desc: '场外高点支援。每 20 秒充能一发，自动选择最高价值目标；甲壳与精英伤害减半。狙击手不会进入楼内，不受伤、无污染。',
      stats: { aim: [66, 82], mobility: [38, 52], endurance: [40, 56], tech: [44, 60], will: [56, 72] },
      growth: ['aim', 'will'],
      acc: 0.86, exposure: 0
    }
  ];

  /* 出击编成可选职业（4 常规）；support 职业走独立槽位 */
  var SQUAD_CLASSES = CLASSES.filter(function (c) { return !c.support; });

  var CLASS_BY_ID = {};
  CLASSES.forEach(function (c) { CLASS_BY_ID[c.id] = c; });

  var SURNAMES = [
    '林', '沈', '顾', '陆', '苏', '许', '周', '陈', '叶', '程',
    '秦', '宋', '韩', '唐', '白', '罗', '杜', '江', '温', '黎'
  ];
  var GIVEN_NAMES = [
    '砚', '舟', '野', '川', '野原', '听澜', '见山', '临', '烬', '遥',
    '疏', '岐', '峥', '澈', '砚青', '秋白', '南星', '向北', '未明', '长庚',
    '照野', '知返', '停云', '渡'
  ];
  var CODENAMES = [
    '灰雀', '铁砧', '冷杉', '白噪', '蜃楼', '苔原', '断线', '灯塔',
    '灰烬', '逆鳞', '夜莺', '砂纸', '空棺', '拉链', '石棉', '缓潮',
    '折页', '铅笔', '蜂鸟', '罗盘', '锚点', '残响', '冷焰', '铁锈',
    '回形针', '钝角', '哑铃', '低音', '雪盲', '引线'
  ];

  var TRAITS = [
    { id: 'steadyHand', name: '稳手', text: '长期的实弹训练让扣扳机的手几乎没有抖动。', tone: 'good', mods: { aim: 4, acc: 0.008 } },
    { id: 'fastLegs', name: '快手快脚', text: '换位与越障总比队友快半步。', tone: 'good', mods: { mobility: 4 } },
    { id: 'ironLung', name: '铁肺', text: '在烟雾与冷媒里也能保持呼吸节奏。', tone: 'good', mods: { endurance: 4 } },
    { id: 'tinker', name: '工兵脑', text: '看到门锁会先想结构，再想怎么拆。', tone: 'good', mods: { tech: 4 } },
    { id: 'coldBlood', name: '冷血', text: '污染读数上升时，心率反而更稳。', tone: 'good', mods: { will: 4 } },
    { id: 'quiet', name: '静默', text: '走路几乎不发出声音。', tone: 'good', mods: { exposure: -0.02 } },
    { id: 'nightEye', name: '夜眼', text: '弱光环境下仍能分辨轮廓。', tone: 'good', mods: { exposure: -0.025 } },
    { id: 'vanguard', name: '先锋', text: '习惯第一个跨过门槛。', tone: 'good', mods: { acc: 0.015 } },
    { id: 'hardShell', name: '硬壳', text: '旧伤结痂后的皮肤像一层薄甲。', tone: 'good', mods: { exposure: -0.015, endurance: 2 } },
    { id: 'precise', name: '精确', text: '短点射的弹着点总是很集中。', tone: 'good', mods: { acc: 0.02 } },
    { id: 'observer', name: '观察者', text: '会先记住房间，再记住人。', tone: 'good', mods: { aim: 2, acc: 0.01 } },
    { id: 'scavenger', name: '拾荒者', text: '从废墟里总能多翻出一点东西。', tone: 'good', mods: { tech: 2, will: 2 } },
    { id: 'oldWound', name: '旧伤', text: '左腿里还留着一块无法取出的弹片。', tone: 'bad', mods: { mobility: -4, exposure: 0.03 } },
    { id: 'tinnitus', name: '耳鸣', text: '爆炸后的高频蜂鸣从未完全消失。', tone: 'bad', mods: { aim: -3, acc: -0.015 } },
    { id: 'shaky', name: '手抖', text: '压力上来时，准星会轻微漂移。', tone: 'bad', mods: { aim: -3 } },
    { id: 'slow', name: '迟缓', text: '装备穿得比别人慢，进门前总要多吸一口气。', tone: 'bad', mods: { mobility: -4, exposure: 0.01 } }
  ];

  /* 技能 effect 由 engine.js 解释；power 会按品质与等级放大 */
  var SKILL_POOL = {
    scout: [
      {
        id: 'foldStep', name: '折界步', source: '收容物改造',
        short: '全队命中提升', effect: 'teamAcc', timing: 'combat', power: 0.05, duration: 2,
        desc: '把两步距离折成一步，抢占射界。全队命中短暂提升。'
      },
      {
        id: 'riftSight', name: '裂隙视觉', source: '异常生物素材',
        short: '敌方命中下降', effect: 'enemyAccDown', timing: 'combat', power: 0.06, duration: 2,
        desc: '透过裂隙薄层读取敌方动作，敌人首轮命中下降。'
      },
      {
        id: 'ghostStep', name: '静默步', source: '纯战术',
        short: '自身更难被命中', effect: 'selfExposureDown', timing: 'combat', power: 0.14, duration: 3,
        desc: '压低身形，沿掩体阴影移动。自身暴露显著降低。'
      },
      {
        id: 'snapShot', name: '瞬瞄', source: '纯战术',
        short: '自身命中提升', effect: 'selfAcc', timing: 'combat', power: 0.12, duration: 2,
        desc: '不经过完整瞄准流程，直接捕捉第一个暴露目标。'
      },
      {
        id: 'phaseNeedle', name: '相位针', source: '跨空间技术',
        short: '命中后追加伤害', effect: 'followUp', timing: 'combat', power: 0.40, duration: 2,
        desc: '弹头在命中瞬间短暂相位化，下一次命中更容易造成失能。'
      }
    ],
    breacher: [
      {
        id: 'phaseBreach', name: '相位破拆', source: '跨空间技术',
        short: '破门噪音降低', effect: 'breachQuiet', timing: 'breach', power: 2, duration: 1,
        desc: '门框被折成不存在的缝。破门噪音大幅降低，警戒上升减少。'
      },
      {
        id: 'shapedCharge', name: '定向装药', source: '纯战术',
        short: '入口敌人受创', effect: 'breachDamage', timing: 'breach', power: 1, duration: 1,
        desc: '装药沿门框切出一条安全破口，入口附近的收容体受到冲击。'
      },
      {
        id: 'shockRam', name: '震爆撞门', source: '纯战术',
        short: '入口敌人失能', effect: 'breachStun', timing: 'breach', power: 1, duration: 1,
        desc: '撞门锤配合震爆头，入口扇面的敌人短暂失去行动能力。'
      },
      {
        id: 'ghostLock', name: '幽灵锁匠', source: '收容物改造',
        short: '突入先手提升', effect: 'entrySurprise', timing: 'breach', power: 2.5, duration: 1,
        desc: '锁舌在无声中弹开。小队获得更高的突入先手。'
      },
      {
        id: 'breachInstinct', name: '破拆直觉', source: '异常生物素材',
        short: '全队命中提升', effect: 'teamAcc', timing: 'combat', power: 0.05, duration: 2,
        desc: '从门体材质判断室内结构，替全队指出更好的射界。'
      }
    ],
    assaulter: [
      {
        id: 'symbioteReflex', name: '共生反射', source: '异常生物素材',
        short: '命中后追加短点射', effect: 'followUp', timing: 'combat', power: 0.50, duration: 3,
        desc: '共生组织接管部分反射弧，命中后追加一次短点射。'
      },
      {
        id: 'adrenaline', name: '肾上腺素', source: '纯战术',
        short: '首次重伤被压下', effect: 'woundSave', timing: 'combat', power: 1, duration: 1,
        desc: '在重伤瞬间强行维持行动，本场第一次重伤转为轻伤。'
      },
      {
        id: 'surge', name: '突进', source: '纯战术',
        short: '自身命中提升并前压', effect: 'surge', timing: 'combat', power: 0.10, duration: 2,
        desc: '不等掩护就向前压一个掩体，自身命中提升。'
      },
      {
        id: 'doubleTap', name: '双连射', source: '纯战术',
        short: '射击弹数增加', effect: 'extraBurst', timing: 'combat', power: 2, duration: 2,
        desc: '把一次点射拆成两次快速连射，短时间内倾泻更多弹药。'
      },
      {
        id: 'predator', name: '猎手直觉', source: '收容物改造',
        short: '自身命中大幅提升', effect: 'selfAcc', timing: 'combat', power: 0.14, duration: 1,
        desc: '锁定最脆弱的移动轨迹，下一次射击几乎不会落空。'
      }
    ],
    gunner: [
      {
        id: 'crossFire', name: '交叉压制', source: '纯战术',
        short: '压制敌方推进', effect: 'suppression', timing: 'combat', power: 0.06, duration: 2,
        desc: '建立交叉压制扇面，敌人命中下降，推进被迟滞。'
      },
      {
        id: 'barrage', name: '弹幕壁', source: '纯战术',
        short: '敌方命中下降', effect: 'enemyAccDown', timing: 'combat', power: 0.08, duration: 2,
        desc: '用持续弹幕封住门口，敌人无法稳定瞄准。'
      },
      {
        id: 'anchor', name: '阵地锚定', source: '收容物改造',
        short: '自身更难被命中', effect: 'selfExposureDown', timing: 'combat', power: 0.15, duration: 3,
        desc: '把两脚钉在原地，弹链不断。自身暴露显著降低。'
      },
      {
        id: 'overdrive', name: '火力倾泻', source: '异常生物素材',
        short: '射击弹数大幅增加', effect: 'extraBurst', timing: 'combat', power: 3, duration: 2,
        desc: '异常素材让供弹机构超频，短时间内打出更长的点射。'
      },
      {
        id: 'coverFire', name: '掩护射击', source: '纯战术',
        short: '全队命中提升', effect: 'teamAcc', timing: 'combat', power: 0.045, duration: 2,
        desc: '用长点射压住敌人，替队友创造更干净的射界。'
      }
    ],
    /* 狙击手支援技能（步骤 4）：由 engine 的狙击支援逻辑读取 id 生效 */
    sniper: [
      {
        id: 'coldBore', name: '冷膛', source: '纯战术',
        short: '充能时间 −4 秒', effect: 'sniperCharge', timing: 'support', power: 4, duration: 0,
        desc: '恒温枪管与预压弹药让每一发的准备时间更短。狙击充能 20 → 16 秒。'
      },
      {
        id: 'weakPoint', name: '弱点标定', source: '异常生物素材',
        short: '重甲目标伤害提升', effect: 'sniperArmor', timing: 'support', power: 0.1, duration: 0,
        desc: '用裂隙残响读甲壳的应力线。甲壳/精英/BOSS 的狙击伤害从减半提升到 60%。'
      },
      {
        id: 'overwatchEye', name: '俯瞰之眼', source: '收容物改造',
        short: '优先处理看护与机枪手', effect: 'sniperPriority', timing: 'support', power: 0.5, duration: 0,
        desc: '从高点读取整层的移动轨迹，看护与机枪手的威胁权重进一步提高。'
      }
    ]
  };

  var HUES = [0, 22, 48, 96, 150, 200, 260, 310];

  /* 精英角色池
   * - 符合条件的候选批次判定一次 10%，命中后把 1 名候选替换为精英
   * - 精英全档唯一：招募后写入 meta.recruitedElites，不再出现
   * - 初始/应急批次只允许出现与批次职业相同的精英
   *
   */
  var ELITE_RATE = 0.10;
  var ELITE_POOL = [
    {
      id: 'whiteKnight', name: 'White Knight', codename: '白骑士', cls: 'breacher',
      portraitAsset: 'img/portrait_white_knight_px.png',
      hpMax: 200,
      stats: { aim: 55, mobility: 54, endurance: 56, tech: 64, will: 52 },
      bio: ['精英破门手。白骑士随队突入，以自身生命为其他出战队员提供保护。'],
      skill: {
        id: 'whiteKnightSacrifice', name: '舍己', source: '精英专属',
        short: '跨楼层代替队友承受生命伤害及其附带效果',
        desc: '白骑士在场且能行动时，代替出战队友承受结算后的生命伤害及其附带效果，不限楼层。' +
          '舍己先于队友的一次性保命效果结算，白骑士自身的保命效果仍可触发。' +
          '同一次手雷爆炸以引爆时的状态判定，即使白骑士途中倒地，也会承受其余转移伤害。' +
          '超出白骑士剩余生命的伤害不会回流。倒地或离场后停止保护，复苏后恢复。',
        effect: 'whiteKnightSacrifice', timing: 'passive', power: 0, duration: 0, cost: 0,
        quality: 'containment'
      }
    }
  ];

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function randInt(min, max) { return min + Math.floor(Math.random() * (max - min + 1)); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function round3(v) { return Math.round(v * 1000) / 1000; }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function classById(id) { return CLASS_BY_ID[id] || CLASSES[0]; }

  function qualityLabel(q) {
    var item = QUALITY[q];
    return item ? item.name : '普通';
  }

  function rollQuality() {
    var r = Math.random();
    if (r < QUALITY.containment.weight) return 'containment';
    if (r < QUALITY.containment.weight + QUALITY.rare.weight) return 'rare';
    return 'common';
  }

  function rollStat(range) { return randInt(range[0], range[1]); }

  function makeSkill(clsId, level) {
    var pool = SKILL_POOL[clsId] || SKILL_POOL.scout;
    var base = pick(pool);
    var q = rollQuality();
    var qdef = QUALITY[q];
    var lv = clamp(level || 1, 1, LAST_SKILL_LEVEL) - 1;
    return {
      id: base.id,
      name: base.name,
      source: base.source,
      short: base.short,
      desc: base.desc,
      effect: base.effect,
      timing: base.timing,
      power: round3(base.power * qdef.power * Math.pow(1.035, lv)),
      duration: base.duration,
      quality: q,
      qualityName: qdef.name,
      cost: qdef.cost
    };
  }

  function makeTraits() {
    var out = [];
    var used = {};
    var i;
    for (i = 0; i < 2; i++) {
      var negative = i > 0 && Math.random() < 0.18;
      var pool = TRAITS.filter(function (t) {
        if (used[t.id]) return false;
        return negative ? t.tone === 'bad' : t.tone === 'good';
      });
      if (!pool.length) pool = TRAITS.filter(function (t) { return !used[t.id]; });
      var trait = pick(pool);
      used[trait.id] = true;
      out.push({ id: trait.id, name: trait.name, text: trait.text, tone: trait.tone, mods: clone(trait.mods) });
    }
    return out;
  }

  function applyTraitStats(c) {
    c.traits.forEach(function (t) {
      var mods = t.mods || {};
      Object.keys(mods).forEach(function (k) {
        if (k === 'acc' || k === 'exposure') return;
        if (typeof c.stats[k] === 'number') c.stats[k] += mods[k];
      });
    });
  }

  function derive(c) {
    normalizeGrowth(c);
    var cls = classById(c.cls);
    var acc = cls.acc;
    var exposure = cls.exposure;
    acc += (c.stats.aim - 50) * 0.0022;
    exposure += (50 - c.stats.mobility) * 0.0018;
    // 旧档只保留迁移时已经获得的通用属性加成。
    acc += (c.legacyLevel - 1) * 0.004;
    exposure -= (c.legacyLevel - 1) * 0.002;
    c.traits.forEach(function (t) {
      var mods = t.mods || {};
      if (mods.acc) acc += mods.acc;
      if (mods.exposure) exposure += mods.exposure;
    });
    c.acc = round3(clamp(acc, 0.36, 0.86));
    c.exposure = round3(clamp(exposure, 0.82, 1.30));
    c.role = cls.role;
    c.weapon = cls.weapon;
    /* 普通队员基础上限固定 100；有建档血量的精英以档案为准。 */
    if (c.elite || c.eliteId) {
      var spec = c.eliteId && ELITE_POOL.filter(function (entry) { return entry.id === c.eliteId; })[0];
      if (spec && typeof spec.hpMax === 'number' && isFinite(spec.hpMax) && spec.hpMax > 0) {
        c.hpMax = spec.hpMax;
      } else if (!(typeof c.hpMax === 'number' && isFinite(c.hpMax) && c.hpMax > 0)) {
        c.hpMax = clamp(10 + Math.round((c.stats.endurance - 55) / 20), 9, 11);
      }
    } else c.hpMax = 100;
    return c;
  }

  function generateCharacter(meta, opts) {
    opts = opts || {};
    meta = meta || {};
    if (typeof meta.nextCharId !== 'number' || meta.nextCharId < 1) meta.nextCharId = 1;
    var cls = classById(opts.cls || pick(SQUAD_CLASSES).id);
    var usedName = opts.name;
    var name = usedName || (pick(SURNAMES) + pick(GIVEN_NAMES));
    var codename = opts.codename || pick(CODENAMES);

    var c = {
      id: opts.id || ('C' + (meta.nextCharId++)),
      name: name,
      codename: codename,
      cls: cls.id,
      role: cls.role,
      weapon: cls.weapon,
      stats: {
        aim: rollStat(cls.stats.aim),
        mobility: rollStat(cls.stats.mobility),
        endurance: rollStat(cls.stats.endurance),
        tech: rollStat(cls.stats.tech),
        will: rollStat(cls.stats.will)
      },
      traits: makeTraits(),
      level: isFinite(opts.level) ? Math.max(1, Math.floor(opts.level)) : 1,
      legacyLevel: 1,
      xp: 0,
      missions: 0,
      kills: 0,
      hue: pick(HUES),
      status: 'ok',
      injury: 0,
      pollution: 0,
      createdAt: Date.now()
    };
    c.skill = makeSkill(cls.id, c.level);
    applyTraitStats(c);
    derive(c);
    return c;
  }

  function findSkillBase(id) {
    var keys = Object.keys(SKILL_POOL);
    for (var i = 0; i < keys.length; i++) {
      var pool = SKILL_POOL[keys[i]] || [];
      for (var j = 0; j < pool.length; j++) {
        if (pool[j].id === id) return pool[j];
      }
    }
    return null;
  }

  function resolveEliteTrait(t) {
    if (!t) return null;
    if (typeof t === 'string') {
      for (var i = 0; i < TRAITS.length; i++) {
        if (TRAITS[i].id === t) return clone(TRAITS[i]);
      }
      return null;
    }
    if (typeof t !== 'object' || !t.name) return null;
    var out = clone(t);
    out.id = out.id || ('eliteTrait_' + out.name);
    out.text = out.text || '';
    out.tone = out.tone === 'bad' ? 'bad' : 'good';
    out.mods = out.mods || {};
    return out;
  }

  function resolveEliteSkill(spec) {
    var s = (typeof spec === 'string') ? { id: spec } : (spec && typeof spec === 'object' ? spec : {});
    var base = s.id ? findSkillBase(s.id) : null;
    var out = base ? clone(base) : {};
    Object.keys(s).forEach(function (k) { out[k] = s[k]; });
    out.id = out.id || 'eliteSkill';
    out.name = out.name || '精英技能';
    out.source = out.source || '精英';
    out.short = out.short || out.desc || '精英专属能力。';
    out.desc = out.desc || out.short;
    out.effect = out.effect || 'teamAcc';
    out.timing = out.timing === 'passive' || out.timing === 'breach' ? out.timing : 'combat';
    var isPassive = out.timing === 'passive';
    out.power = (typeof out.power === 'number' && isFinite(out.power)) ? out.power : (isPassive ? 0 : 0.06);
    out.duration = isPassive ? 0 : Math.max(1, Math.round(out.duration || 2));
    out.quality = QUALITY[out.quality] ? out.quality : 'containment';
    var q = QUALITY[out.quality];
    out.qualityName = q.name;
    out.cost = isPassive ? 0 : ((typeof out.cost === 'number' && out.cost >= 3) ? Math.round(out.cost) : q.cost);
    return out;
  }

  function makeEliteCharacter(meta, spec) {
    meta = meta || {};
    if (typeof meta.nextCharId !== 'number' || meta.nextCharId < 1) meta.nextCharId = 1;
    var cls = classById(spec.cls);
    var stats = {};
    ['aim', 'mobility', 'endurance', 'tech', 'will'].forEach(function (k) {
      var v = Number((spec.stats || {})[k]);
      stats[k] = isFinite(v) ? clamp(Math.round(v), 1, 99) : 60;
    });
    var traits = (Array.isArray(spec.traits) ? spec.traits : []).map(resolveEliteTrait).filter(Boolean);
    var c = {
      id: 'C' + (meta.nextCharId++),
      name: String(spec.name || '精英').slice(0, 12),
      codename: String(spec.codename || spec.name || '精英').slice(0, 12),
      cls: cls.id,
      role: cls.role,
      weapon: cls.weapon,
      stats: stats,
      traits: traits,
      level: 1,
      legacyLevel: 1,
      xp: 0,
      missions: 0,
      kills: 0,
      hue: (typeof spec.hue === 'number' && isFinite(spec.hue)) ? spec.hue : 0,
      status: 'ok',
      injury: 0,
      pollution: 0,
      createdAt: Date.now(),
      elite: true,
      eliteId: spec.id ? String(spec.id) : null
    };
    if (typeof spec.hpMax === 'number' && isFinite(spec.hpMax) && spec.hpMax > 0) c.hpMax = spec.hpMax;
    if (typeof spec.portrait === 'number' && spec.portrait >= 1 && spec.portrait <= 4) {
      c.portrait = Math.floor(spec.portrait);
    }
    c.skill = resolveEliteSkill(spec.skill);
    applyTraitStats(c);
    derive(c);
    return c;
  }

  function availableElites(meta, clsId, requireMatch, reserved) {
    meta = meta || {};
    var recruited = Array.isArray(meta.recruitedElites) ? meta.recruitedElites : [];
    var pending = {};
    var owned = {};
    (meta.recruitOffers || []).forEach(function (b) {
      (b.candidates || []).forEach(function (c) {
        if (c && c.eliteId) pending[c.eliteId] = true;
      });
    });
    (meta.characters || []).forEach(function (c) {
      if (c && c.eliteId) owned[c.eliteId] = true;
    });
    var targetCls = classById(clsId).id;
    return ELITE_POOL.filter(function (spec) {
      if (!spec || typeof spec.id !== 'string' || !spec.id || !spec.name || !spec.cls || !spec.skill) return false;
      if (!CLASS_BY_ID[spec.cls]) return false;
      if (recruited.indexOf(spec.id) >= 0 || pending[spec.id] || owned[spec.id]) return false;
      if (reserved && reserved[spec.id]) return false;
      if (requireMatch && classById(spec.cls).id !== targetCls) return false;
      return true;
    });
  }

  function tryElite(meta, clsId, tag, reserved) {
    /* 初始与应急批次必须保持职业，只有普通批次允许精英改变整批职业 */
    var requireMatch = tag === 'initial' || tag === 'emergency';
    var list = availableElites(meta, clsId, requireMatch, reserved);
    if (!list.length) return null;
    if (Math.random() >= ELITE_RATE) return null;
    return pick(list);
  }

  function makeBatch(meta, clsId, tag, reserved) {
    if (typeof meta.nextBatchId !== 'number' || meta.nextBatchId < 1) meta.nextBatchId = 1;
    var batchTag = tag || 'normal';
    var cls = classById(clsId);
    var eliteSpec = tryElite(meta, cls.id, batchTag, reserved);
    var batchCls = eliteSpec ? classById(eliteSpec.cls) : cls;
    var candidates = [];
    if (eliteSpec) candidates.push(makeEliteCharacter(meta, eliteSpec));
    while (candidates.length < 3) {
      candidates.push(generateCharacter(meta, { cls: batchCls.id }));
    }
    return {
      id: 'B' + (meta.nextBatchId++),
      cls: batchCls.id,
      tag: batchTag,
      elite: !!eliteSpec,
      eliteId: eliteSpec ? eliteSpec.id : null,
      candidates: candidates
    };
  }

  function makeInitialBatches(meta) {
    var reserved = {};
    return ['scout', 'breacher', 'assaulter', 'gunner'].map(function (id) {
      var batch = makeBatch(meta, id, 'initial', reserved);
      if (batch.eliteId) reserved[batch.eliteId] = true;
      return batch;
    });
  }

  /* 狙击候选批（步骤 4 · 决策 #22）：三选一，黑金主题标识；
     已有狙击手时不再产出（各槽缺员才可招）。 */
  function makeSniperBatch(meta, tag) {
    var candidates = [];
    while (candidates.length < 3) {
      candidates.push(generateCharacter(meta, { cls: 'sniper' }));
    }
    return {
      id: 'B' + (meta.nextBatchId++),
      cls: 'sniper',
      tag: tag || 'normal',
      elite: false,
      eliteId: null,
      sniper: true,
      candidates: candidates
    };
  }

  function hasSniper(meta) {
    if (meta && meta.sniperId) return true;
    return !!(meta && Array.isArray(meta.characters) && meta.characters.some(function (c) {
      return c && c.cls === 'sniper';
    }));
  }

  var SNIPER_BATCH_RATE = 0.4;

  function makeRecruitBatches(meta, count) {
    var out = [];
    var reserved = {};
    for (var i = 0; i < count; i++) {
      /* 每批 40% 概率为狙击候选批（无狙击手时才可能出） */
      if (!hasSniper(meta) && Math.random() < SNIPER_BATCH_RATE) {
        out.push(makeSniperBatch(meta, 'normal'));
        continue;
      }
      var batch = makeBatch(meta, pick(SQUAD_CLASSES).id, 'normal', reserved);
      if (batch.eliteId) reserved[batch.eliteId] = true;
      out.push(batch);
    }
    return out;
  }

  function makeEmergencyBatch(meta, squadIds) {
    var present = {};
    (squadIds || []).forEach(function (id) {
      var c = findCharacter(meta, id);
      if (c) present[c.cls] = true;
    });
    var missing = SQUAD_CLASSES.filter(function (c) { return !present[c.id]; });
    var cls = missing.length ? pick(missing).id : pick(SQUAD_CLASSES).id;
    return makeBatch(meta, cls, 'emergency');
  }

  function findCharacter(meta, id) {
    if (!meta || !Array.isArray(meta.characters)) return null;
    for (var i = 0; i < meta.characters.length; i++) {
      if (meta.characters[i].id === id) return meta.characters[i];
    }
    return null;
  }

  function normalizeGrowth(c) {
    if (typeof c.legacyLevel !== 'number' || !isFinite(c.legacyLevel)) c.legacyLevel = c.level;
    c.legacyLevel = clamp(Math.floor(c.legacyLevel), 1, c.level);
  }

  function xpToNext(level) {
    return 30 + Math.max(0, (level || 1) - 1) * 18;
  }

  function xpForMission(tier, success, hasProgress, multiplier) {
    var full = Math.round((16 + (tier || 1) * 8) * (multiplier || 1));
    return success ? full : hasProgress ? Math.round(full * FAILED_PROGRESS_XP) : 0;
  }

  function improveSkill(skill, level) {
    if (!skill || skill.timing === 'support' || skill.timing === 'passive') return;
    if (skill.timing === 'combat' && (level === 3 || level === 5)) {
      skill.cost = Math.max(3, (skill.cost || 6) - 1);
    }
    // 离散效果在 Lv.4 增加一个单位，避免连续乘法停在同一个取整值。
    if (['breachQuiet', 'breachDamage', 'breachStun', 'extraBurst'].indexOf(skill.effect) >= 0) {
      if (level === 4) skill.power = Math.round(skill.power) + 1;
    } else if (skill.effect !== 'woundSave') {
      skill.power = round3(skill.power * 1.06);
    }
  }

  function levelCost(firstCost, levels) {
    return levels ? levels * (firstCost + (levels - 1) * 9) : 0;
  }

  function earnedLevels(xp, firstCost) {
    if (xp < firstCost) return 0;
    // 升级需求每级增加 18 XP。二分查找可覆盖大额经验，免于逐级循环。
    var low = 1;
    var high = Math.floor(Math.sqrt(xp / 9));
    while (low < high) {
      var mid = low + Math.ceil((high - low) / 2);
      if (levelCost(firstCost, mid) <= xp) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  function grantXp(c, amount) {
    if (!c) return { gained: 0, levels: 0 };
    var gained = Math.floor(amount);
    var xp = (c.xp || 0) + gained;
    if (gained < 1 || !isFinite(xp) || xp > 9007199254740991) {
      return { gained: 0, levels: 0, level: c.level };
    }
    normalizeGrowth(c);
    var firstCost = xpToNext(c.level);
    var levels = earnedLevels(xp, firstCost);
    c.xp = xp - levelCost(firstCost, levels);
    if (levels) {
      var previousLevel = c.level;
      c.level += levels;
      (classById(c.cls).growth || []).forEach(function (k) {
        if (typeof c.stats[k] === 'number') c.stats[k] = Math.min(99, c.stats[k] + levels);
      });
      // 高等级继续积累经验和本职属性，技能保持原有强化幅度。
      for (var level = previousLevel + 1; level <= Math.min(c.level, LAST_SKILL_LEVEL); level++) {
        improveSkill(c.skill, level);
      }
      derive(c);
    }
    return { gained: gained, levels: levels, level: c.level };
  }

  function elitePortraitOf(c) {
    if (!c || !c.eliteId) return null;
    var spec = ELITE_POOL.filter(function (entry) { return entry.id === c.eliteId; })[0];
    return spec && spec.portraitAsset;
  }

  function portraitOf(c) {
    var elitePortrait = elitePortraitOf(c);
    if (elitePortrait) return elitePortrait;
    var cls = classById(c && c.cls);
    var portrait = (c && c.portrait) || cls.portrait;
    return 'img/portrait_a' + portrait + '_px.jpg';
  }

  function hueOf(c) {
    return (c && typeof c.hue === 'number' && !elitePortraitOf(c)) ? c.hue : 0;
  }

  /* v3.5.4：技能短句要带数值。
     旧版卡片只有「全队命中提升」这种六七个字的定性短语，玩家没法比两个技能
     谁更强。这里按 effect 把 power / duration 翻成人话——power 是角色实例上的
     最终值，所以每次渲染都重算，不做静态文案。 */
  function pctText(v) {
    var n = Math.round((v || 0) * 1000) / 10;
    return (n > 0 ? '+' : '') + n + '%';
  }

  function skillEffectLine(s) {
    if (!s) return '';
    var p = typeof s.power === 'number' && isFinite(s.power) ? s.power : 0;
    switch (s.effect) {
      case 'teamAcc': return '全队命中 ' + pctText(p);
      case 'enemyAccDown': return '敌方命中 −' + Math.round(p * 1000) / 10 + '%';
      case 'selfAcc': return '自身命中 ' + pctText(p);
      case 'selfExposureDown': return '自身暴露 −' + Math.round(p * 1000) / 10 + '%';
      case 'suppression': return '压制推进 · 敌命中 −' + Math.round(p * 1000) / 10 + '%';
      case 'extraBurst': return '每次射击 +' + Math.round(p) + ' 发';
      case 'followUp': return '命中后 ' + Math.round(p * 100) + '% 追加伤害';
      case 'woundSave': return '首次致命伤保留基础生命（普通 10／精英 1）';
      case 'surge': return '自身命中 ' + pctText(p) + ' · 前压一掩体';
      case 'breachQuiet': return '破门噪音 −' + Math.round(p);
      case 'entrySurprise': return '突入先手 +' + (Math.round(p * 10) / 10);
      case 'breachDamage': return '入口至多 2 名目标各受 ' + Math.max(1, Math.round(p)) + ' 点伤害';
      case 'breachStun': return '入口至多 2 名目标失能 ' + Math.max(1, Math.round(p)) + ' 拍';
      case 'sniperCharge': return '狙击充能 −' + Math.round(p) + ' 秒';
      /* 狙击支援两条（v3.5.4 补）：power 是「减伤从 50% 提到 60%」与
         「威胁权重 +0.5 档」，直接说结果比说系数有用。 */
      case 'sniperArmor': return '重甲减伤 50% → ' + Math.round(50 + p * 100) + '%';
      case 'sniperPriority': return '优先狙杀看护与机枪手';
      default: return s.short || s.desc || '';
    }
  }

  /* 时长单独给：卡片只放强度，弹层里才展开「持续几回合」 */
  function skillDurationText(s) {
    if (!s || s.timing === 'support' || s.timing === 'passive') return '';
    var d = Math.max(1, Math.round(s.duration || 1));
    return '持续 ' + d + ' 回合';
  }

  function skillLine(c) {
    if (!c || !c.skill) return '无专属技能';
    return skillEffectLine(c.skill) || '无专属技能';
  }

  function traitSummary(c) {
    if (!c || !c.traits) return '';
    return c.traits.map(function (t) { return t.name; }).join(' / ');
  }

  var api = {
    QUALITY: QUALITY,
    QUALITY_ORDER: QUALITY_ORDER,
    CLASSES: CLASSES,
    SQUAD_CLASSES: SQUAD_CLASSES,
    TRAITS: TRAITS,
    SKILL_POOL: SKILL_POOL,
    ELITE_RATE: ELITE_RATE,
    ELITE_POOL: ELITE_POOL,
    classById: classById,
    qualityLabel: qualityLabel,
    generateCharacter: generateCharacter,
    makeEliteCharacter: makeEliteCharacter,
    availableElites: availableElites,
    makeBatch: makeBatch,
    makeInitialBatches: makeInitialBatches,
    makeRecruitBatches: makeRecruitBatches,
    makeSniperBatch: makeSniperBatch,
    hasSniper: hasSniper,
    SNIPER_BATCH_RATE: SNIPER_BATCH_RATE,
    makeEmergencyBatch: makeEmergencyBatch,
    findCharacter: findCharacter,
    FAILED_PROGRESS_XP: FAILED_PROGRESS_XP,
    xpToNext: xpToNext,
    xpForMission: xpForMission,
    grantXp: grantXp,
    derive: derive,
    portraitOf: portraitOf,
    hueOf: hueOf,
    skillLine: skillLine,
    skillEffectLine: skillEffectLine,
    skillDurationText: skillDurationText,
    traitSummary: traitSummary
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBChars = api;
  }
})(typeof self !== 'undefined' ? self : this);
