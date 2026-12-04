/* 破门时刻 · 数据层 */
(function (root) {
  'use strict';

  /* 普通队员以 100 为基础上限；伤害计算先沿用旧刻度，最后按受击者换算。
     精英暂沿用自己的血量与旧刻度，不放大全局武器伤害或敌人血量。 */
  var OP_HP = 100;
  function operatorInjuryScale(o) { return o && (o.elite || o.eliteId) ? 1 : 10; }
  // 白骑士的承伤和治疗采用普通刻度，旧伤仍采用精英刻度。
  function operatorHpScale(o) { return o && o.eliteId === 'whiteKnight' ? 10 : operatorInjuryScale(o); }
  function operatorBaseHp(o) {
    if (o && o.eliteId === 'whiteKnight') return 200;
    if (operatorInjuryScale(o) === 10) return OP_HP;
    return o && typeof o.hpMax === 'number' && isFinite(o.hpMax) && o.hpMax > 0 ? o.hpMax : 10;
  }
  function operatorMaxHp(o, injury) {
    var scale = operatorInjuryScale(o);
    var wound = Math.max(0, Number(injury) || 0);
    return Math.max(6 * scale, operatorBaseHp(o) - wound * scale);
  }
  function hpText(hp, max) {
    function value(v) { return Math.round(Math.max(0, Number(v) || 0) * 10) / 10; }
    return value(hp) + '/' + value(max);
  }
  var WEAPON_DMG = {
    '步枪': 3, '冲锋枪': 3, '机枪': 3,
    '手枪': 2, '霰弹枪': 5, '狙击枪': 6,
    rifle: 3, smg: 3, mg: 3, lmg: 3,
    pistol: 2, shotgun: 5, dmr: 4, sniper: 6
  };

  var SQUAD = [
    { id: 'A1', callsign: 'ALPHA-1', role: '尖兵', weapon: '步枪', acc: 0.60, exposure: 1.00 },
    { id: 'A2', callsign: 'ALPHA-2', role: '破门手', weapon: '冲锋枪', acc: 0.55, exposure: 1.06 },
    { id: 'A3', callsign: 'ALPHA-3', role: '突击手', weapon: '步枪', acc: 0.58, exposure: 1.00 },
    { id: 'A4', callsign: 'ALPHA-4', role: '机枪手', weapon: '机枪', acc: 0.50, exposure: 1.15 }
  ];

  var ARSENAL = {
    breachTools: [
      {
        id: 'ram', name: '撞门锤', cost: 0, noise: 2, seconds: 2,
        desc: '标准配置。对木门有效，声音沉闷；对钢制门与砖墙无效。',
        short: '木门 · 中等噪音'
      },
      {
        id: 'pick', name: '静音开锁器', cost: 1, noise: 0, seconds: 5,
        desc: '无声开启木门，耗时更长；对钢制门与砖墙无效。',
        short: '木门 · 无声 · 慢'
      },
      {
        id: 'shotgun', name: '破门霰弹枪', cost: 1, noise: 3, seconds: 1,
        desc: '专用破门弹可快速打断木门锁舌与铰链；噪音高于撞门锤，对钢门与砖墙无效。',
        short: '木门 · 快速 · 较响'
      },
      {
        id: 'explosive', name: '定向爆破条', cost: 2, noise: 4, seconds: 0.5,
        desc: '瞬间破开木门、钢门或薄墙。巨响会惊动全场，靠近人质时风险极高。',
        short: '任意门墙 · 极响 · 极快'
      }
    ],
    gear: [
      {
        id: 'nvg', name: '四眼夜视仪', cost: 2,
        desc: '消除夜战和室内暗区的瞄准惩罚，恢复暗区视距。烟幕中的命中惩罚减半。',
        short: '夜战／暗区 · 恢复视距与命中'
      },
      {
        id: 'suppressor', name: '消音器', cost: 2,
        desc: '缩小实时交火中敌方可听见枪声的范围。观察手命中提高，本队命中略降。',
        short: '隐蔽 · 观察手增益'
      },
      {
        id: 'heavyArmor', name: '重型防弹插板', cost: 2,
        desc: '减轻交火伤害。实时观战的移动速度降低 6%，回合制增加少许暴露。',
        short: '中弹减伤 · 动作稍慢'
      },
      {
        id: 'extraMags', name: '备用弹匣', cost: 2,
        desc: '每名队员多带一个弹匣。持续交火时更从容。',
        short: '弹药 +1 匣/人'
      },
      {
        id: 'redDot', name: '红点瞄准镜', cost: 1,
        desc: '提升近距快速瞄准精度，适合室内交火。',
        short: '命中 +'
      },
      {
        id: 'ladder', name: '折叠梯', cost: 1,
        desc: '窗口进入时消除攀爬暴露，取消窗口停留的射击惩罚。',
        short: '窗口进入 · 安全'
      },
      {
        id: 'medkit', name: '单次急救包', cost: 2,
        desc: '全队共用一次。队员中弹后仍站立且血量不高于一半时自动使用（普通队员 +40，精英 +4）。',
        short: '半血急救 · 普通 +40／精英 +4'
      },
      {
        id: 'gasMask', name: '防毒面具', cost: 1,
        desc: '使用催泪瓦斯时不受浓度影响，保持我方命中。',
        short: '免疫催泪'
      },
      {
        id: 'breachShield', name: '破门防弹盾', cost: 1,
        desc: '突入后前 8 秒降低全队受弹概率和中弹伤害。回合制持续两个回合。',
        short: '入室短窗 · 受弹下降'
      },
      {
        id: 'thermal', name: '热成像仪', cost: 2,
        desc: '提早揭示潜伏型目标，抵消烟幕命中惩罚，减半夜战命中惩罚。室内暗区的视距与命中限制仍生效。',
        short: '烟幕／潜伏 · 部分夜战补偿'
      }
    ],
    throwables: [
      {
        id: 'flash', name: '闪光弹', cost: 1,
        desc: '暂时致盲目标深度区域，多枚或在突入前投掷可延长效果。对人质与目标无直接伤害。',
        short: '致盲 · 创造突入窗口'
      },
      {
        id: 'smoke', name: '烟雾弹', cost: 1,
        desc: '短时降低双方命中。夜视仪减轻己方惩罚，热成像仪免除己方惩罚。',
        short: '遮蔽 · 双向降准'
      },
      {
        id: 'teargas', name: '催泪瓦斯', cost: 1,
        desc: '在目标区形成刺激剂云，降低敌方命中；不致命。未配防毒面具时我方也受影响。',
        short: '非致命 · 降准'
      },
      {
        id: 'frag', name: '破片手雷', cost: 1,
        desc: '清除区域内的暴露敌人。人质或抓捕目标在场时可能致命。',
        short: '杀伤 · 高附带风险'
      },
      {
        id: 'emp', name: '电磁脉冲弹', cost: 2,
        desc: '非致命。使目标区敌人短时瘫痪。计划投掷可延长撤离计时。',
        short: '范围瘫痪 · 非致命'
      }
    ]
  };

  var FORMATIONS = [
    {
      id: 'file', name: '单列纵队',
      desc: '尖兵领头，队员沿门框鱼贯而入。通过最快，但首名队员承受第一轮火力。',
      tags: ['通过快', '正面火力弱'],
      exposure: 1.12, accuracy: 1.00
    },
    {
      id: 'wedge', name: '双人并进',
      desc: '两人同时进门，左右分区清理。控制面积大，但门口暴露时间最长。',
      tags: ['覆盖广', '暴露高'],
      exposure: 1.25, accuracy: 1.06
    },
    {
      id: 'bounding', name: '交替掩护',
      desc: '一人进、一人掩护，交替推进。中弹风险最低，但清场速度更慢。',
      tags: ['稳健', '推进慢'],
      exposure: 0.86, accuracy: 0.98
    }
  ];

  var TIMINGS = [
    {
      id: 'sync', name: '同步突入',
      desc: '主攻与支援同时破门。震慑最强，敌人难以判断主攻方向。',
      requiresSecondary: true
    },
    {
      id: 'main-first', name: '主攻先入',
      desc: '主攻先进入两秒，支援随后。稳妥，但支援方向的敌人可能先反应过来。',
      requiresSecondary: true
    },
    {
      id: 'diversion', name: '佯攻',
      desc: '支援方向先制造动静，吸引注意后主攻突入。会提前暴露，但主攻窗口更干净。',
      requiresSecondary: true
    },
    {
      id: 'wait', name: '等待时机',
      desc: '推迟约 15 秒，等待巡逻规律与更稳定的射界。提升隐蔽与狙击效果。',
      requiresSecondary: false
    }
  ];

  var AREA = {
    id: 'atrium',
    name: '07 号收容中庭',
    scene: 'img/scene_atrium_px.jpg',
    location: '异常管理部 · 07 号收容中庭',
    room: { x: 8, y: 8, w: 84, h: 46 },
    walls: [
      { x: 44, y: 8, w: 2, h: 14, kind: 'partition' },
      { x: 44, y: 36, w: 2, h: 18, kind: 'partition' },
      { x: 60, y: 26, w: 14, h: 2, kind: 'partition' }
    ],
    labels: [
      { x: 50, y: 5.4, text: '07 号收容中庭', cls: 'area' },
      { x: 66, y: 24.2, text: '内环', cls: 'area-small' }
    ],
    entries: [
      {
        id: 'main', code: 'A', label: '南侧主气闸', type: 'door', door: 'steel',
        x: 50, y: 54, arrow: 'up', zones: ['near', 'mid'],
        desc: '南侧钢制主气闸，唯一的开启方式是定向爆破。巨响会传遍整个中庭。',
        tags: ['钢制', '仅爆破', '主通道']
      },
      {
        id: 'side', code: 'B', label: '西侧检修门', type: 'door', door: 'wood',
        x: 8, y: 42, arrow: 'right', zones: ['near', 'mid'],
        desc: '西侧木制检修门，可直接进入中庭下层。门轴老旧，可以静音开启。',
        tags: ['木门', '静音', '下层']
      },
      {
        id: 'breach', code: 'C', label: '西侧薄墙', type: 'wall', door: 'drywall',
        x: 8, y: 18, arrow: 'right', zones: ['far', 'mid'],
        desc: '西侧夹层的轻质砖墙，只有定向爆破能开洞。破口正对中庭内环。',
        tags: ['仅爆破', '直达内环', '极响']
      },
      {
        id: 'window', code: 'D', label: '东侧观察窗', type: 'window', door: null,
        x: 92, y: 16, arrow: 'left', zones: ['far', 'mid'], exposed: true,
        desc: '东侧高处的观察窗，需要攀爬进入。可直接控制内环，但在窗口停留时非常暴露。',
        tags: ['攀爬', '高视角', '暴露']
      }
    ],
    overwatch: {
      available: true,
      label: '中庭桁架',
      x: 98, y: 8,
      note: '观察手占据中庭顶部桁架，可射击暴露在高台或观察窗附近的收容体。'
    },
    coverKinds: ['container', 'crate', 'console', 'barrier', 'tank', 'gurney'],
    anchors: {
      rescue: [
        { x: 34, y: 20 },
        { x: 72, y: 38 },
        { x: 24, y: 42 }
      ],
      capture: [
        { x: 76, y: 16 },
        { x: 30, y: 20 },
        { x: 70, y: 44 }
      ],
      clear: [
        { x: 52, y: 16 },
        { x: 80, y: 20 },
        { x: 26, y: 46 }
      ]
    }
  };

  var MISSIONS = [
    {
      id: 'belfry',
      op: '静默回收',
      codename: 'SILENT RECOVERY',
      scene: AREA.scene,
      type: 'rescue',
      typeLabel: '异常收容 · 救援',
      difficulty: 2,
      location: AREA.location,
      clock: '02:40',
      night: true,
      budget: 9,
      areaMode: true,
      objective: {
        title: '回收被困技师',
        text: '救出被困在收容架后的技师安娜，并清除中庭内全部空壳。',
        targetName: '安娜·维尔德'
      },
      intel: {
        confidence: '较高',
        notes: [
          '中庭内有一名被困技师；至少一名甲壳看护贴身看守。',
          '临时掩体与敌方站位每次行动不同，进入前只能确认大致分布。',
          '主气闸为钢制，西侧检修门可静音开启，观察窗可攀爬但暴露。',
          '潜伏型信号可能藏在移动掩体后，前两回合难以锁定。'
        ]
      },
      briefing: [
        '02:40。07 号收容中庭失去联络。一名技师被困，至少一名甲壳看护贴身看守。',
        '中庭被临时隔断与移动掩体切成多个火力区，每次行动的布防都不同。',
        '行动要求：技师生还，清除全部空壳，回收现场异常样本。'
      ],
      narrative: {
        approach: '02:40。BR-04 进入 07 号收容中庭。顶部桁架灯只亮一半，临时掩体在积水上映出长影。',
        room: '中庭中央的收容环仍在低鸣。技师蜷在收容架后，一名甲壳看护贴着她。更深处有东西在移动。',
        success: '技师生还。中庭内空壳信号清零，样本已封存，收容环逐渐停转。',
        fail: '技师未能生还，或中庭内仍有活动信号。'
      },
      hostageInfo: { label: '被困技师', name: '安娜·维尔德' },
      spawnCount: [3, 3],
      features: [
        { label: '甲壳看护', short: '甲壳看护', weapon: 'rifle', traits: ['armor'], alert: 2 }
      ],
      pool: [
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], weight: 2, alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], weight: 1.4, alert: 2 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], weight: 1, alert: 1 },
        { label: '中庭空壳', short: '中庭空壳', weapon: 'smg', weight: 3, alert: 1 },
        { label: '步枪空壳', short: '步枪空壳', weapon: 'rifle', weight: 2, alert: 1 }
      ]
    },
    {
      id: 'tinhouse',
      op: '冷链封存',
      codename: 'COLD LOCK',
      scene: AREA.scene,
      type: 'clear',
      typeLabel: '异常收容 · 样本回收',
      difficulty: 3,
      location: AREA.location,
      clock: '14:20',
      night: false,
      budget: 11,
      areaMode: true,
      objective: {
        title: '回收样本箱',
        text: '清除中庭内失控收容体，回收样本箱，阻止携带体从检修门撤离。',
        targetName: '样本箱'
      },
      intel: {
        confidence: '中等',
        notes: [
          '样本箱位于中庭内环，至少一名携带体会尝试带它从西侧检修门撤离。',
          '临时掩体与敌方站位每次行动不同，携带体的起始位置也不固定。',
          '主气闸为钢制，西侧薄墙可爆破，观察窗可攀爬。',
          '甲壳体与自爆体都可能混编在护卫中，近距离会拖长交火。'
        ]
      },
      briefing: [
        '14:20。07 号收容中庭的样本箱失去固定，携带体正在尝试带它离开。',
        '中庭布防每次不同；切断西侧检修门是阻止样本流失的关键。',
        '行动要求：清除全部收容体，回收样本箱，封锁撤离路线。'
      ],
      narrative: {
        approach: '14:20。小队抵达 07 号收容中庭。冷媒管仍在泄压，白雾从临时掩体之间漫出来。',
        room: '样本箱停在中庭内环。携带体贴着箱体移动，护卫分散在移动掩体后。西侧检修门是它唯一的退路。',
        success: '样本箱回收。中庭内收容体信号清零，冷媒系统重新接管。',
        fail: '样本箱未能回收，或携带体脱离中庭。'
      },
      caseInfo: { label: '样本箱' },
      escape: {
        label: '检修门撤离',
        entryId: 'side',
        timer: 3,
        carrier: 'E1'
      },
      spawnCount: [4, 4],
      features: [
        { label: '样本携带体', short: '携带体', weapon: 'smg', traits: [], alert: 2 }
      ],
      pool: [
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], weight: 2, alert: 1 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], weight: 1.4, alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], weight: 1, alert: 2 },
        { label: '中庭空壳', short: '中庭空壳', weapon: 'smg', weight: 3, alert: 1 },
        { label: '步枪空壳', short: '步枪空壳', weapon: 'rifle', weight: 2, alert: 1 }
      ]
    },
    {
      id: 'whitenoise',
      op: '白噪核心',
      codename: 'WHITE NOISE',
      scene: AREA.scene,
      type: 'capture',
      typeLabel: '异常收容 · 核心处置',
      difficulty: 3,
      location: AREA.location,
      clock: '23:10',
      night: true,
      budget: 10,
      areaMode: true,
      objective: {
        title: '控制裂隙核心',
        text: '控制裂隙核心载体，阻止核心完成扩张。',
        targetName: '裂隙核心载体'
      },
      intel: {
        confidence: '中等',
        notes: [
          '核心载体位于中庭内环，至少一名甲壳护卫贴身看守。',
          '临时掩体与敌方站位每次行动不同，载体的起始锚点也不固定。',
          '西侧薄墙与观察窗都能形成额外入口；观察手可封锁观察窗。',
          '破片手雷与薄墙定向爆破都可能直接杀死载体，导致行动失败。'
        ]
      },
      briefing: [
        '23:10。07 号收容中庭核心脉动增强。载体在场，至少一名甲壳护卫。',
        '中庭布防每次不同；切断观察窗退路可阻止载体逃离。',
        '行动要求：控制载体，阻止核心扩张。破片与薄墙爆破可能直接杀死载体。'
      ],
      narrative: {
        approach: '23:10。小队进入 07 号收容中庭。收容环的蓝光透过积水，观察窗上结了一层白霜。',
        room: '中庭内环被移动掩体围住。载体站在控制台前，甲壳护卫分散在掩体后。观察窗是它最后的退路。',
        success: '核心载体被控制。裂隙脉动停止，中庭重新接入异常管理部网络。',
        fail: '载体未被控制，核心继续扩张。行动失败。'
      },
      hvtInfo: { label: '裂隙核心载体', name: '载体 · 研究员' },
      blastRisk: true,
      escape: {
        label: '观察窗撤离',
        entryId: 'window',
        altEntryId: 'breach',
        timer: 3,
        sniperBlock: true,
        carrier: 'HVT'
      },
      spawnCount: [2, 2],
      features: [
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], alert: 2 }
      ],
      pool: [
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], weight: 2, alert: 1 },
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], weight: 2, alert: 1 },
        { label: '中庭空壳', short: '中庭空壳', weapon: 'smg', weight: 3, alert: 1 },
        { label: '步枪空壳', short: '步枪空壳', weapon: 'rifle', weight: 2, alert: 1 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], weight: 1, alert: 1 },
      ]
    },
    {
      id: 'drydock',
      op: '铁潮净化',
      codename: 'IRON TIDE',
      scene: AREA.scene,
      type: 'purge',
      typeLabel: '异常收容 · 区域净化',
      difficulty: 3,
      location: AREA.location,
      clock: '04:10',
      night: true,
      budget: 11,
      areaMode: true,
      objective: {
        title: '净化收容中庭',
        text: '清除中庭内全部收容体，封堵裂隙渗漏点。',
        targetName: '裂隙渗漏点'
      },
      intel: {
        confidence: '中等',
        notes: [
          '中庭积水带电，热成像读数在 3 到 6 之间波动，实际布防以现场为准。',
          '至少一名甲壳体；常规弹药会被甲壳吸收，需要额外命中才能破甲。',
          '存在潜伏型信号：前两回合可能完全锁定不到。',
          '积水会放大爆炸冲击，自爆体倒下时可能波及附近队员。'
        ]
      },
      briefing: [
        '04:10。07 号收容中庭积水带电，裂隙渗漏点正在扩大，多个收容体在移动掩体间活动。',
        '甲壳体与潜伏体混编。硬冲会被拖入近距离消耗，建议先破甲再推进。',
        '行动要求：清除全部收容体，净化渗漏点。本行动无人员救援目标。'
      ],
      narrative: {
        approach: '04:10。小队沿检修栈道进入 07 号收容中庭。积水没过脚踝，裂纹般的青光在地板格栅下流动。',
        room: '临时掩体在积水中投下长影。甲壳摩擦声和滴水声混在一起，某个信号在热成像里时隐时现。',
        success: '中庭内信号清零。渗漏点被封堵，积水中的裂光逐渐熄灭。',
        fail: '收容体仍在中庭内活动，渗漏点未能封堵。'
      },
      spawnCount: [3, 4],
      features: [
        { label: '甲壳监工', short: '甲壳监工', weapon: 'rifle', traits: ['armor'], alert: 1 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], alert: 2 }
      ],
      pool: [
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], weight: 2, alert: 1 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], weight: 1.2, alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], weight: 1, alert: 2 },
        { label: '中庭空壳', short: '中庭空壳', weapon: 'smg', weight: 3, alert: 1 },
        { label: '步枪空壳', short: '步枪空壳', weapon: 'rifle', weight: 2, alert: 1 }
      ]
    },
    {
      id: 'ward',
      op: '白塔看护',
      codename: 'PALE WARD',
      scene: AREA.scene,
      type: 'rescue',
      typeLabel: '异常收容 · 救援',
      difficulty: 3,
      location: AREA.location,
      clock: '01:20',
      night: true,
      budget: 11,
      areaMode: true,
      objective: {
        title: '救出值班护士',
        text: '救出被困护士林晓，并清除中庭内全部空壳。',
        targetName: '护士 · 林晓'
      },
      intel: {
        confidence: '较高',
        notes: [
          '中庭临时搭起了隔离帘，护士林晓被困在收容架后，一名甲壳看护贴身看守。',
          '临时掩体与敌方站位每次行动不同，人质锚点也会变化。',
          '潜伏型信号可能藏在帘幕后，前两回合难以锁定。',
          '西侧检修门为木门，西侧薄墙与观察窗为额外入口。'
        ]
      },
      briefing: [
        '01:20。07 号收容中庭被改成临时隔离区。值班护士林晓被困，至少一名甲壳看护贴身看守。',
        '隔离帘与移动掩体遮挡视线；中庭布防每次不同。',
        '行动要求：林晓生还，清除全部空壳。爆破与破片可能直接危及人质。'
      ],
      narrative: {
        approach: '01:20。小队进入 07 号收容中庭。应急灯只剩琥珀色，隔离帘在无风的中庭里轻轻摆动。',
        room: '中庭被隔离帘与移动掩体切成几个隔间。林晓蜷在收容架后，一名甲壳看护贴着她。帘幕后有东西在缓慢移动。',
        success: '林晓被带出中庭，全部空壳信号清除。隔离区恢复照明。',
        fail: '林晓未能生还，或中庭内仍有活动信号。'
      },
      hostageInfo: { label: '值班护士', name: '林晓' },
      blastRisk: true,
      spawnCount: [3, 4],
      features: [
        { label: '甲壳看护', short: '甲壳看护', weapon: 'rifle', traits: ['armor'], alert: 2 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], alert: 2 }
      ],
      pool: [
        { label: '甲壳护卫', short: '甲壳护卫', weapon: 'rifle', traits: ['armor'], weight: 2, alert: 1 },
        { label: '自爆空壳', short: '自爆空壳', weapon: 'pistol', traits: ['volatile'], weight: 1.2, alert: 1 },
        { label: '潜伏空壳', short: '潜伏空壳', weapon: 'smg', traits: ['lurker'], weight: 1, alert: 2 },
        { label: '中庭空壳', short: '中庭空壳', weapon: 'smg', weight: 3, alert: 1 },
        { label: '步枪空壳', short: '步枪空壳', weapon: 'rifle', weight: 2, alert: 1 }
      ]
    }
  ];
  var api = {
    SQUAD: SQUAD,
    ARSENAL: ARSENAL,
    FORMATIONS: FORMATIONS,
    TIMINGS: TIMINGS,
    AREA: AREA,
    OP_HP: OP_HP,
    operatorHpScale: operatorHpScale,
    operatorBaseHp: operatorBaseHp,
    operatorMaxHp: operatorMaxHp,
    hpText: hpText,
    WEAPON_DMG: WEAPON_DMG,
    MISSIONS: MISSIONS
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQB_DATA = api;
  }
})(typeof self !== 'undefined' ? self : this);
