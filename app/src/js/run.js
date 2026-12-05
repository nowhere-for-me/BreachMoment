/* 破门时刻 · 异常管理部行动层
 * 肉鸽路线、轻量继承、特殊装备与小队自动决策
 */
(function (root) {
  'use strict';

  var DATA = root.CQB_DATA || {};
  var CHARS = (typeof module === 'object' && module.exports)
    ? require('./characters.js')
    : (root.CQBChars || {});
  /* v3.0 随机行动：一次行动 = 一场生成器多层战斗（步骤 5 接入主流程） */
  var GEN = (typeof module === 'object' && module.exports)
    ? require('./generator.js')
    : (root.CQBGen || {});
  var TAC = (typeof module === 'object' && module.exports)
    ? require('./tactics.js')
    : root.CQBTactics;
  var SQUAD = DATA.SQUAD || [];
  var MISSIONS = DATA.MISSIONS || [];
  var ARSENAL = DATA.ARSENAL || { breachTools: [], gear: [], throwables: [] };
  var AREA = DATA.AREA || null;

  var META_KEY = 'breachMoment.meta.v1';

  var LORE = {
    org: '跨空间联合政府 · 异常管理部',
    shortOrg: '异常管理部',
    unit: 'BR-04 收容失败响应小队',
    intro: '裂隙在城区边缘撕开。收容失效，异常生物正在把建筑改造成自己的巢。你是 BR-04 的指挥官：选路线、配异常装备、下达行动方针，剩下的交给小队。'
  };

  var POSTURES = [
    {
      id: 'stealth',
      name: '隐蔽渗透',
      tag: 'STEALTH',
      desc: '压低噪音，优先侧翼与情报。小队会避开正面射界，用静音工具和烟幕建立窗口。',
      detail: '适合夜战、人质与样本未知的节点。'
    },
    {
      id: 'assault',
      name: '快速清剿',
      tag: 'ASSAULT',
      desc: '以最快速度破门压制。小队会选主入口、重火力与闪光，接受更高噪音和暴露。',
      detail: '适合敌情明确、需要抢在收容体扩散前结束的节点。'
    },
    {
      id: 'rescue',
      name: '救援保全',
      tag: 'RESCUE',
      desc: '优先人质、样本与退路。小队会选靠近目标的入口，使用非致命投掷物并切断撤离路线。',
      detail: '适合有人质、抓捕目标或样本需要完整回收的节点。'
    }
  ];

  /* ---------- 收容物（v3.6.0 重做） ----------
     设计口径：每件只回答一个问题——它改的是哪条规则。
     收容等级不是强度标签，而是「维持它要付什么」：
       stable   稳态：不通电就是块石头，无维持成本
       drifting 游移：会自己换位置/形态，每场固定扣一项
       active   活性：持续对外施加影响，污染累积快
       breaching 溃散：收容不住只能延缓，效果最强且阵亡必失
     measures / annex 是档案正文，annex 按携带场次解锁（meta.specialUse）。 */
  var ECHO = {
    id: 'echoShell', name: '回声壳', itemId: 'phaseClamp',
    hint: '近距离首次接触会失稳约 8 秒。可趁失稳封存，完成主目标后登记档案。'
  };
  var SPECIALS = [
    {
      id: ECHO.itemId, code: 'AM-112', name: '稳相夹', source: ECHO.name + '封存成果', theme: '封存',
      grade: 'stable', rarity: 2, costType: 'none', cost: 0, permanent: true,
      ability: '稳住封存', effect: 'phaseClamp',
      desc: '回声壳在接触观察者时骤然静止。稳相夹复现了这段相位，让封存装置在冲击中保持闭合。',
      short: '每场一次，携带者受伤时稳住即将中断的封存。照常承伤，倒地时失效。',
      measures: [ECHO.hint, '首次封存且任务胜利后永久开放配发。每场限配一件，占一个异常装备槽。']
    },
    {
      id: 'quietBell', code: 'AM-004', name: '静默钟', source: '收容物改造', theme: '时间',
      grade: 'stable', rarity: 1, costType: 'none', cost: 0,
      ability: '吸音',
      desc: '钟不走，钟面也没有指针。靠近它的一切声音都会被吃掉一截。',
      short: '缩小小队枪声的被听见范围',
      measures: [
        '存放于双层隔音柜，柜内不得放置任何计时器',
        '每次行动结束后静置六小时，期间禁止触碰',
        '不得与发声类收容物同箱运输'
      ],
      annex: [
        { at: 1, text: '首次行动后，随队录音器全程只有底噪。' },
        { at: 6, text: '第六次行动后，钟面出现划痕，数目与当次开枪次数一致。' }
      ],
      effect: 'quietStep'
    },
    {
      id: 'emptyCup', code: 'AM-011', name: '空杯', source: '收容物改造', theme: '感知',
      grade: 'stable', rarity: 1, costType: 'none', cost: 0,
      ability: '遮光',
      desc: '一只永远倒不空的杯子。光在杯口会被折进去，暗处的东西也就没那么模糊。',
      short: '室内暗区不再降低小队命中',
      measures: [
        '倒扣存放，杯口朝下，不得盛装任何液体',
        '仅限单次致盲事件，用后须重新倒扣静置',
        '携带者须通过基础光敏测试'
      ],
      annex: [
        { at: 1, text: '携带者在闪光弹爆炸中心三米内保持视觉。' },
        { at: 4, text: '第四次使用后，杯壁内侧出现一圈焦痕。' }
      ],
      effect: 'darkAim'
    },
    {
      id: 'coldPlate', code: 'AM-019', name: '冷光片', source: '跨空间技术', theme: '感知',
      grade: 'stable', rarity: 1, costType: 'none', cost: 0,
      ability: '恒亮',
      desc: '一片不发热的薄板，亮度恒定。它照亮的东西看起来比实际更近。',
      short: '室内暗区不再缩短小队视距',
      measures: [
        '以铅盒收纳，开盒时间每次不超过十分钟',
        '不得直视超过三十秒',
        '与夜视设备同时使用时须由第二名队员复核'
      ],
      annex: [
        { at: 1, text: '携带者在全暗走廊中完成射击，弹着点未见散布扩大。' },
        { at: 8, text: '第八次行动后，队员报告暗处出现了「比实际更近」的门。' }
      ],
      effect: 'darkSight'
    },
    {
      id: 'ironLung', code: 'AM-026', name: '铁肺', source: '异常生物素材', theme: '生物',
      grade: 'stable', rarity: 2, costType: 'injury', cost: 1,
      ability: '续息',
      desc: '取自某种不会溺水的东西。装在胸口时，它会替你多喘一口气。',
      short: '携带者首次致命枪伤保留少量生命',
      measures: [
        '植入后须每场行动前做一次气密检查',
        '携带者不得进入水下区域',
        '出现异响立即摘除并隔离观察'
      ],
      annex: [
        { at: 1, text: '携带者胸口中弹后仍完成整段推进，事后才报告「喘不上气」。' },
        { at: 5, text: '第五次行动后，X 光片显示肺叶纹理与佩戴前不同。' }
      ],
      effect: 'symbiote'
    },
    {
      id: 'foldPage', code: 'AM-033', name: '折页', source: '收容物改造', theme: '空间',
      grade: 'drifting', rarity: 2, costType: 'backlash', cost: 1,
      ability: '折角',
      desc: '一张从某本不存在的书里撕下的纸。沿它折过的方向走，门会少一道。',
      short: '降低破门惊动敌人的程度，抵消窗口暴露',
      measures: [
        '平铺存放，禁止折叠，折痕数量须每周登记',
        '携带者不得在行动中展开第二张',
        '使用后须重新测绘进入路线'
      ],
      annex: [
        { at: 1, text: '小队从观察窗进入，未触发预期的暴露判定。' },
        { at: 3, text: '第三次使用后，纸面多出一道不属于任何人的折痕。' }
      ],
      effect: 'foldEntry'
    },
    {
      id: 'regrowVine', code: 'AM-041', name: '逆生藤', source: '收容物改造', theme: '生物',
      grade: 'drifting', rarity: 2, costType: 'pollution', cost: 4,
      ability: '续命',
      desc: '它的生长方向永远指向最近的活体。缠上伤口后，血会流得慢一些。',
      short: '全队倒地救援窗口 +30 秒（回合制 +1 回合）',
      measures: [
        '存于无光干燥柜，柜门常闭',
        '每周称重，质量增加超过百分之三须上报',
        '携带者不得连续两次行动'
      ],
      annex: [
        { at: 1, text: '一次行动中，两名队员的失血窗口都延长了。' },
        { at: 5, text: '柜内出现第二株。来源不明，已单独封存。' }
      ],
      effect: 'bloodHold'
    },
    {
      id: 'doorPlate', code: 'AM-047', name: '门牌', source: '收容物改造', theme: '空间',
      grade: 'drifting', rarity: 2, costType: 'backlash', cost: 1,
      ability: '认门',
      desc: '一块写着「此处有门」的牌子。挂上去的地方，处理事情会快一些。',
      short: '实时封存耗时 −40%，回合制拖救也加快',
      measures: [
        '牌面朝向须与所在建筑的主入口一致',
        '不得挂在同一面墙上超过一次行动',
        '每次行动后核对牌面文字是否改变'
      ],
      annex: [
        { at: 1, text: '挂上门牌的房间，封存作业比标准流程快近一半。' },
        { at: 4, text: '第四次行动后，牌面文字变成「此处曾有门」。' }
      ],
      effect: 'containGear'
    },
    {
      id: 'tideTable', code: 'AM-052', name: '潮汐表', source: '跨空间技术', theme: '时间',
      grade: 'drifting', rarity: 2, costType: 'backlash', cost: 1,
      ability: '错潮',
      desc: '表上的潮位与任何一片海都对不上。它记录的是别处的时间。',
      short: '延长敌方撤离计时',
      measures: [
        '悬挂存放，表盘不得朝下',
        '每日核对一次潮位，与记录不符即上报',
        '不得在行动中翻到最后一页'
      ],
      annex: [
        { at: 1, text: '携带行动中，敌方撤离计时比预估晚了一轮。' },
        { at: 6, text: '最后一页写着当次行动的结束时间，与实际相差四秒。' }
      ],
      effect: 'backdoor'
    },
    {
      id: 'echoChamber', code: 'AM-058', name: '回声室', source: '收容物改造', theme: '感知',
      grade: 'active', rarity: 2, costType: 'pollution', cost: 8,
      ability: '预听',
      desc: '一只空房间的模型。贴近耳朵，能听见还没发生的脚步。',
      short: '提高开局先手优势',
      measures: [
        '存放于吸音棉内衬箱，箱内不得有空洞',
        '每次使用不超过二十秒，超时须轮换携带者',
        '出现第三组脚步声立即封箱'
      ],
      annex: [
        { at: 1, text: '战前标出的两个位置，进入后均有人。' },
        { at: 7, text: '第七次使用后，模型里多出一个房间，本设施图纸上没有。' }
      ],
      effect: 'riftEye'
    },
    {
      id: 'whiteNoise', code: 'AM-064', name: '白噪盒', source: '异常生物素材', theme: '感知',
      grade: 'active', rarity: 2, costType: 'pollution', cost: 6,
      ability: '掩声',
      desc: '盒子里始终有雨声。雨声盖住的东西，比雨本身多。',
      short: '降低破门噪音一级',
      measures: [
        '盒盖留一条缝，完全闭合会导致内部压力上升',
        '不得在静默条款行动中开启',
        '携带者听力测试每场一次'
      ],
      annex: [
        { at: 1, text: '定向爆破的声响被判定为「中等噪音」。' },
        { at: 9, text: '第九次行动后，盒内雨声变成了有人在数数。' }
      ],
      effect: 'echoEar'
    },
    {
      id: 'lagSand', code: 'AM-071', name: '迟滞砂', source: '跨空间技术', theme: '时间',
      grade: 'active', rarity: 3, costType: 'pollution', cost: 10,
      ability: '拖拍',
      desc: '一把永远在往下漏的砂。砂漏完之前，对面的动作会慢半拍。',
      short: '敌方首次反应延迟 1.2 秒',
      measures: [
        '沙漏须直立存放，倾倒即视为启用',
        '单场只允许翻转一次',
        '携带者不得同时携带第二件时间类收容物'
      ],
      annex: [
        { at: 1, text: '接敌瞬间，敌方抬枪动作明显迟了一拍。' },
        { at: 6, text: '第六次行动后，砂量比入库时多了约一成。' }
      ],
      effect: 'slowClock'
    },
    {
      id: 'archiveBox', code: 'AM-077', name: '归档匣', source: '收容物改造', theme: '空间',
      grade: 'active', rarity: 3, costType: 'pollution', cost: 8,
      ability: '多存',
      desc: '匣子比它的外壁大。放进去的东西，取出来时会多一份。',
      short: '每次收容额外 +1 样本',
      measures: [
        '匣内不得同时存放两件以上样本',
        '每次开匣须双人在场并登记',
        '取出物与放入物不一致时立即封存'
      ],
      annex: [
        { at: 1, text: '一只样本入匣，取出两只，编号相同。' },
        { at: 5, text: '第五次开匣后，匣底出现一张本设施未签发的收容单。' }
      ],
      effect: 'sampleBox'
    },
    {
      id: 'hollowVoid', code: 'AM-083', name: '空腔', source: '跨空间技术', theme: '空间',
      grade: 'breaching', rarity: 3, costType: 'backlash', cost: 2,
      ability: '让位',
      desc: '一块不该存在的空处。它所在的地方，别人看不见你，你也看不见自己。',
      short: '开局 3 秒敌方无法锁定',
      measures: [
        '以六面镜箱封存，任何一面镜面破损即视为失效',
        '不得在行动中打开镜箱',
        '携带者须每场行动后接受存在性确认'
      ],
      annex: [
        { at: 1, text: '进入后前三秒，敌方全员未做出反应。' },
        { at: 2, text: '第二次行动后，点名时多答了一声「到」。' }
      ],
      effect: 'voidPocket'
    },
    {
      id: 'twinMirror', code: 'AM-089', name: '双生镜', source: '收容物改造', theme: '感知',
      grade: 'breaching', rarity: 3, costType: 'pollution', cost: 15,
      ability: '复刻',
      desc: '镜子里的人比你慢半秒抬枪。第一轮交火时，它替你开了一枪。',
      short: '小队开局命中提高 8 个百分点（队形修正前）',
      measures: [
        '镜面朝墙存放，不得映出任何人形',
        '单场只允许照镜一次',
        '携带者须与镜中人保持动作一致'
      ],
      annex: [
        { at: 1, text: '首轮交火命中率高于该队员历史均值。' },
        { at: 3, text: '第三次使用后，镜中人的动作比携带者快了半秒。' }
      ],
      effect: 'metronome'
    },
    {
      id: 'namelessMouth', code: 'AM-094', name: '无名之口', source: '异常生物素材', theme: '生物',
      grade: 'breaching', rarity: 3, costType: 'pollution', cost: 20,
      ability: '留名',
      desc: '一张没有嘴唇的嘴。它吃掉的东西不会死，只会忘记自己是谁。',
      short: '击杀有 30% 转为可收容',
      measures: [
        '以铁笼悬吊存放，笼底距地不少于两米',
        '不得让它接触到已阵亡者',
        '每次启用后清点在场人数'
      ],
      annex: [
        { at: 1, text: '一名被击倒的收容体没有被判定死亡，而是跪在原地。' },
        { at: 4, text: '第四次行动后，笼底积了一层名字牌，均不属于本队。' }
      ],
      effect: 'breachBait'
    },
    {
      id: 'boneNail', code: 'AM-101', name: '骨钉', source: '异常生物素材', theme: '生物',
      grade: 'breaching', rarity: 3, costType: 'injury', cost: 1,
      ability: '钉住',
      desc: '一根不属于任何已知物种的骨钉。钉进什么，什么就暂时不能动。',
      short: '短时定住一名敌人，优先看护与撤离目标',
      measures: [
        '浸泡于生理盐水中存放，每周更换一次',
        '单场只允许钉入一次',
        '拔除后须登记钉孔位置与深度'
      ],
      annex: [
        { at: 1, text: '一名收容体在接敌后原地僵直了整个决策拍。' },
        { at: 5, text: '第五次拔除后，钉身多了一圈与携带者指骨相符的纹路。' }
      ],
      effect: 'vine'
    }
  ];

  /* 收容等级：按「失控方式」分，不按强度分。它决定的是维持成本，不是战力。 */
  var CONTAIN_GRADES = [
    { id: 'stable', name: '稳态', tag: 'STABLE', desc: '不通电就是块石头。无维持成本，可长期携带。' },
    { id: 'drifting', name: '游移', tag: 'DRIFTING', desc: '会自己换位置或改形态。每场固定扣一项资源。' },
    { id: 'active', name: '活性', tag: 'ACTIVE', desc: '持续对外施加影响。污染累积快，不宜连续上场。' },
    { id: 'breaching', name: '溃散', tag: 'BREACHING', desc: '收容不住，只能延缓。效果最强，阵亡必遗失。' }
  ];
  var GRADE_BY_ID = {};
  CONTAIN_GRADES.forEach(function (g) { GRADE_BY_ID[g.id] = g; });

  function gradeById(id) { return GRADE_BY_ID[id] || CONTAIN_GRADES[0]; }
  function gradeOfItem(sp) { return gradeById(sp && sp.grade); }

  /* 附录按携带场次解锁。用 meta 而不是单局 run，读到的是长期档案。 */
  function specialUseCount(meta, id) {
    if (!meta || !meta.specialUse) return 0;
    var n = Number(meta.specialUse[id]);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  var POSTURE_BY_ID = {};
  POSTURES.forEach(function (p) { POSTURE_BY_ID[p.id] = p; });
  var SPECIAL_BY_ID = {};
  SPECIALS.forEach(function (s) { SPECIAL_BY_ID[s.id] = s; });

  var DIFFICULTIES = [
    {
      id: 'standard', name: '标准', tag: 'STANDARD',
      desc: '常规收容流程。敌人数量、反应与现场压力处于基线。',
      detail: '适合首次行动或想稳定推进角色池。',
      enemyBonus: 0, alertBonus: 0, coverBonus: 0,
      enemyAcc: 0, dmgBonus: 0, woundMul: 1,
      /* v3.0 实时生成旋钮（步骤 6）：每层额外敌量 / 掩体密度偏置 /
         暗区概率 / 增援触发概率与放宽回合数 */
      darkChance: 0.35, reinforce: 0.66, reinforceRound: 5, genEnemyBonus: 1,
      accMul: 1.13, dmgMul: 1.13, cdMul: 0.89, timeMul: 1.0, crowdMul: 0.29, hpMul: 1.14,
      /* v3.8.4 行为分档：这三档不是三个倍率，而是三种对手。
         标准 = 各自为战：喊话慢、几乎不假动作、包抄各自找位；
         高压 = 有配合意识：通报快、假动作多；
         收容 = 成建制协同：双人配对包抄，情报传得最快。 */
      ai: { report: 1.35, feintP: 0.28, flankGate: 0.14, alertMul: 1.40, peekDown: 1.10, pincer: false },
      xp: 1, recovery: 0.5, supply: 1, backlash: 1
    },
    {
      id: 'high', name: '高压', tag: 'HIGH PRESSURE',
      desc: '设施更深、敌人更多，增援更早合围；命中、射速与血量全面提升。',
      detail: '夜间与暗区更常见；经验与装备风险提高，补给效率下降。',
      enemyBonus: 1, alertBonus: 1, coverBonus: 0.012,
      enemyAcc: 0.02, dmgBonus: 0.05, woundMul: 1.3,
      darkChance: 0.5, reinforce: 0.78, reinforceRound: 6, genEnemyBonus: 2,
      accMul: 1.31, dmgMul: 1.16, cdMul: 0.9, timeMul: 0.95, crowdMul: 0.25, hpMul: 1.14,
      ai: { report: 1.00, feintP: 0.44, flankGate: 0.58, alertMul: 1.55, peekDown: 0.96, pincer: false },
      xp: 1.4, recovery: 0.4, supply: 0.75, backlash: 1.5
    },
    {
      id: 'containment', name: '收容失效', tag: 'CONTAINMENT BREACH',
      desc: '现场已经失控。成倍增兵、密集掩体与大面积暗区，敌人压枪最紧、血最厚。',
      detail: '经验最高，装备回收率最低；旧伤累积速度是标准的 1.6 倍。',
      enemyBonus: 2, alertBonus: 2, coverBonus: 0.022,
      enemyAcc: 0.05, dmgBonus: 0.10, woundMul: 1.6,
      darkChance: 0.66, reinforce: 0.9, reinforceRound: 7, genEnemyBonus: 4,
      /* v3.8.4：包抄分支修好之后，收容档实际强度比原先高约 5pp。
         这里把命中与伤害各回调一点点，作为补偿而不是制造差异——
         档位之间的差距现在由行为（双人包抄、通报速度、敢不敢露头）承担。 */
      accMul: 1.40, dmgMul: 1.15, cdMul: 0.885, timeMul: 0.92, crowdMul: 0.27, hpMul: 1.12,
      ai: { report: 1.05, feintP: 0.34, flankGate: 0.62, alertMul: 1.45, peekDown: 1.04, pincer: true },
      xp: 1.9, recovery: 0.25, supply: 0.5, backlash: 2
    }
  ];
  var DIFFICULTY_BY_ID = {};
  DIFFICULTIES.forEach(function (d) { DIFFICULTY_BY_ID[d.id] = d; });

  function difficultyById(id) {
    return DIFFICULTY_BY_ID[id] || DIFFICULTIES[0];
  }

  var LAYER_PLAN = [
    { kind: 'battle', count: 1, tier: 1 },
    { kind: 'battle', count: 2, tier: 1 },
    { kind: 'support', count: 2, tier: 1 },
    { kind: 'battle', count: 2, tier: 2 },
    { kind: 'support', count: 2, tier: 2 },
    { kind: 'boss', count: 1, tier: 3 }
  ];

  function addIntel(meta, n) {
    meta.intel = Math.max(0, (meta.intel || 0) + n);
  }

  function taintOperative(run, pollution, injury) {
    var target = randomOperative(run);
    if (!target) return null;
    var st = run.squad[target.id];
    if (!st) return null;
    if (pollution) {
      st.pollution = clamp((st.pollution || 0) + pollution, 0, 100);
      if (st.pollution >= 100) st.status = 'wia';
    }
    if (injury) {
      /* injury 现在是「起始血量折扣」的点数，不是 0–3 的伤势等级 */
      st.injury = clamp((st.injury || 0) + injury, 0, 6);
    }
    return target;
  }

  function taintAll(run, pollution) {
    Object.keys(run.squad || {}).forEach(function (id) {
      var st = run.squad[id];
      if (!st || st.status === 'kia') return;
      st.pollution = clamp((st.pollution || 0) + pollution, 0, 100);
      if (st.pollution >= 100) st.status = 'wia';
    });
  }

  var EVENT_LIBRARY = [
    {
      id: 'whisper',
      title: '低语信号',
      tag: '异常源',
      body: '侦察到一个未登记的异常活动源。信号像低语一样重复，小队可以在不惊动核心的情况下做出选择。',
      options: [
        {
          id: 'sample', name: '回收异常样本', desc: '情报点 +3；一名随机队员污染 +15。',
          apply: function (run, meta) {
            addIntel(meta, 3);
            var t = taintOperative(run, 15, 0);
            return '样本被封存。情报点 +3；' + (t ? callsignOf(run, t) + ' 污染 +15。' : '无人受到影响。');
          }
        },
        {
          id: 'rescue', name: '救援被困人员', desc: '情报点 +1；一名随机队员伤势 +1。',
          apply: function (run, meta) {
            addIntel(meta, 1);
            var t = taintOperative(run, 0, 1);
            return '被困人员被带回。情报点 +1；' + (t ? callsignOf(run, t) + ' 伤势 +1。' : '无人受伤。');
          }
        },
        {
          id: 'bypass', name: '绕行', desc: '不接触异常源，无收益也无风险。',
          apply: function () {
            return '小队绕行，未接触异常源。';
          }
        }
      ]
    },
    {
      id: 'survivor',
      title: '幸存者',
      tag: '人员',
      body: '一名穿着病号服的幸存者躲在配电柜后。他能描述病区内的巡逻规律，但精神状态接近崩溃。',
      options: [
        {
          id: 'escort', name: '护送撤离', desc: '情报点 +2；一名随机队员伤势 +1。',
          apply: function (run, meta) {
            addIntel(meta, 2);
            var t = taintOperative(run, 0, 1);
            return '幸存者被送往后备接应点。情报点 +2；' + (t ? callsignOf(run, t) + ' 在护送中伤势 +1。' : '小队无人受伤。');
          }
        },
        {
          id: 'debrief', name: '现场询问', desc: '情报点 +3；区域警戒 +1。',
          apply: function (run, meta) {
            addIntel(meta, 3);
            run.alert = clamp((run.alert || 0) + 1, 0, 5);
            return '幸存者提供了巡逻表。情报点 +3；询问耽搁了时间，区域警戒 +1。';
          }
        },
        {
          id: 'leave', name: '留下补给后离开', desc: '无情报收益；区域警戒 -1。',
          apply: function (run) {
            run.alert = clamp((run.alert || 0) - 1, 0, 5);
            return '小队留下急救包与饮水，未暴露位置。区域警戒 -1。';
          }
        }
      ]
    },
    {
      id: 'cache',
      title: '军械缓存',
      tag: '物资',
      body: '一处被遗弃的前沿军械箱仍有电量。箱体上的部队编号已被刮掉，锁扣却完好。',
      options: [
        {
          id: 'strip', name: '拆走芯片与弹药', desc: '情报点 +3。',
          apply: function (run, meta) {
            addIntel(meta, 3);
            return '芯片与弹药被回收。情报点 +3。';
          }
        },
        {
          id: 'mark', name: '标记留给后续小队', desc: '情报点 +1；区域警戒 -1。',
          apply: function (run, meta) {
            addIntel(meta, 1);
            run.alert = clamp((run.alert || 0) - 1, 0, 5);
            return '缓存被标记并上锁。情报点 +1；后续小队将接替封锁，区域警戒 -1。';
          }
        },
        {
          id: 'bypass', name: '不碰', desc: '无收益也无风险。',
          apply: function () { return '小队没有碰军械箱。'; }
        }
      ]
    },
    {
      id: 'rift',
      title: '裂隙渗漏',
      tag: '污染',
      body: '墙缝里渗出青色的光。空气有金属味，盖革计数器在缓慢加速。渗漏还没形成稳定通道。',
      options: [
        {
          id: 'seal', name: '现场封堵', desc: '成功率约六成：成功情报点 +2；失败全队污染 +8，警戒 +1。',
          apply: function (run, meta) {
            if (Math.random() < 0.6) {
              addIntel(meta, 2);
              run.alert = clamp((run.alert || 0) + 1, 0, 5);
              return '封堵剂压住了渗漏。情报点 +2；作业惊动了附近区域，警戒 +1。';
            }
            taintAll(run, 8);
            run.alert = clamp((run.alert || 0) + 1, 0, 5);
            return '封堵失败，裂光反涌。全队污染 +8，区域警戒 +1。';
          }
        },
        {
          id: 'observe', name: '记录读数', desc: '情报点 +4；全队污染 +6，警戒 +1。',
          apply: function (run, meta) {
            addIntel(meta, 4);
            taintAll(run, 6);
            run.alert = clamp((run.alert || 0) + 1, 0, 5);
            return '读数记录完成。情报点 +4；全队污染 +6，区域警戒 +1。';
          }
        },
        {
          id: 'bypass', name: '绕行', desc: '不接触渗漏。',
          apply: function () { return '小队绕开渗漏，继续推进。'; }
        }
      ]
    },
    {
      id: 'defector',
      title: '叛逃研究员',
      tag: '人员',
      body: '一名研究员举着双手从阴影里走出来。他声称知道核心节点的排班，但追踪器还在他的颈环上闪。',
      options: [
        {
          id: 'take', name: '收留并获取情报', desc: '情报点 +2，招募批次 +1；区域警戒 +1。',
          apply: function (run, meta) {
            addIntel(meta, 2);
            var grants = CHARS.makeRecruitBatches(meta, 1);
            meta.recruitOffers = (meta.recruitOffers || []).concat(grants);
            run.alert = clamp((run.alert || 0) + 1, 0, 5);
            return '研究员提供了部分排班，并被送往后备点。情报点 +2，招募批次 +1；追踪信号使区域警戒 +1。';
          }
        },
        {
          id: 'handover', name: '移交后方', desc: '情报点 +1；区域警戒 -1。',
          apply: function (run, meta) {
            addIntel(meta, 1);
            run.alert = clamp((run.alert || 0) - 1, 0, 5);
            return '研究员被移交给后方审讯组。情报点 +1；颈环信号被关闭，区域警戒 -1。';
          }
        },
        {
          id: 'turnaway', name: '拒绝接触', desc: '无收益。',
          apply: function () { return '小队保持距离，绕过了研究员。'; }
        }
      ]
    },
    {
      id: 'signal',
      title: '求救信号',
      tag: '通讯',
      body: '短波里重复着一段求救坐标。信号源在任务区边缘，可能是被困小队，也可能是诱饵。',
      options: [
        {
          id: 'respond', name: '前往接应', desc: '情报点 +2；约四成概率一名随机队员伤势 +1。',
          apply: function (run, meta) {
            addIntel(meta, 2);
            if (Math.random() < 0.4) {
              var t = taintOperative(run, 0, 1);
              return '接应点只有一名受伤的通信兵。情报点 +2；' +
                (t ? callsignOf(run, t) + ' 在搬运设备时伤势 +1。' : '小队无人受伤。');
            }
            return '接应点只有一名受伤的通信兵。情报点 +2；小队安全返回。';
          }
        },
        {
          id: 'triangulate', name: '三角定位', desc: '情报点 +2；区域警戒 +1。',
          apply: function (run, meta) {
            addIntel(meta, 2);
            run.alert = clamp((run.alert || 0) + 1, 0, 5);
            return '信号源被定位并标记。情报点 +2；主动发射信号使区域警戒 +1。';
          }
        },
        {
          id: 'ignore', name: '保持静默', desc: '无收益也无风险。',
          apply: function () { return '小队保持无线电静默，继续原路线。'; }
        }
      ]
    }
  ];

  function eventById(id) {
    for (var i = 0; i < EVENT_LIBRARY.length; i++) {
      if (EVENT_LIBRARY[i].id === id) return EVENT_LIBRARY[i];
    }
    return EVENT_LIBRARY[0];
  }

  function eventFor(node) {
    var ev = eventById(node && node.eventId);
    return {
      id: ev.id,
      title: ev.title,
      tag: ev.tag,
      body: ev.body,
      options: ev.options.map(function (o) {
        return { id: o.id, name: o.name, desc: o.desc };
      })
    };
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function hashString(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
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

  function shuffle(rng, arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function specialById(id) { return SPECIAL_BY_ID[id] || null; }
  function postureById(id) { return POSTURE_BY_ID[id] || POSTURES[0]; }
  function callsignOf(run, o) {
    return (run && run.callsigns && run.callsigns[o.id]) || o.callsign || o.id;
  }

  function defaultMeta() {
    return {
      intel: 0,
      blueprints: ['quietBell', 'coldPlate'],
      runs: 0,
      wins: 0,
      bestLayer: 0,
      characters: [],
      squadIds: [],
      sniperId: null,
      recruitOffers: [],
      initialRecruitDone: false,
      emergencyUsed: false,
      nextCharId: 1,
      nextBatchId: 1,
      recruitedElites: [],
      armory: ['quietBell', 'coldPlate'],
      /* 累计携带场次（附录解锁依据）与累计样本 */
      specialUse: {},
      echoCapture: null,
      samples: 0,
      honorRoll: []
    };
  }

  var CAREER_TRAITS = [
    { id: 'contain', name: '熟练封存', event: '完成封存', threshold: 3, effect: '实时封存耗时 ×0.9' },
    { id: 'revive', name: '战地急救', event: '救起队友', threshold: 3, effect: '实时包扎耗时减 1 秒' },
    { id: 'downed', name: '受创迟疑', event: '倒地回归', threshold: 2, effect: '敌方对其命中率 +3 个百分点' }
  ];
  var CAREER_REST = 2;

  function normalizeCareer(c) {
    var source = c.career || {};
    var career = {};
    CAREER_TRAITS.forEach(function (def) {
      var saved = source[def.id];
      if (!saved || !Array.isArray(saved.sources)) return;
      var sources = [];
      saved.sources.forEach(function (entry) {
        if (!entry || typeof entry.action !== 'string' || !entry.action || sources.length >= def.threshold) return;
        var action = entry.action.slice(0, 96);
        if (sources.some(function (old) { return old.action === action; })) return;
        sources.push({
          action: action,
          title: typeof entry.title === 'string' ? entry.title.slice(0, 60) : '',
          target: typeof entry.target === 'string' ? entry.target.slice(0, 32) : '',
          time: Math.max(0, Math.min(86400, Math.floor(Number(entry.time) || 0)))
        });
      });
      if (!sources.length) return;
      career[def.id] = { sources: sources };
      if (def.id === 'downed') {
        career[def.id].rests = sources.length === def.threshold && Array.isArray(saved.rests)
          ? saved.rests.filter(function (id, i, all) {
            return typeof id === 'string' && id.length > 0 && id.length <= 96 && all.indexOf(id) === i;
          }).slice(0, CAREER_REST) : [];
      }
    });
    return career;
  }

  function careerActive(c, def) {
    var track = c.career && c.career[def.id];
    return !!track && track.sources.length >= def.threshold &&
      (def.id !== 'downed' || track.rests.length < CAREER_REST);
  }

  function careerEffects(c) {
    var effects = {};
    CAREER_TRAITS.forEach(function (def) {
      if (careerActive(c, def)) effects[def.id] = true;
    });
    return effects;
  }

  function normalizeCharacter(c) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    if (typeof c.id !== 'string' || !c.id) return null;
    if (typeof c.cls !== 'string' || !CHARS.classById) return null;
    var cls = CHARS.classById(c.cls);
    c.name = String(c.name || '未命名').slice(0, 12);
    c.codename = String(c.codename || '无名').slice(0, 12);
    c.cls = cls.id;
    c.role = cls.role;
    c.weapon = cls.weapon;
    if (!c.stats || typeof c.stats !== 'object' || Array.isArray(c.stats)) c.stats = {};
    ['aim', 'mobility', 'endurance', 'tech', 'will'].forEach(function (k) {
      var v = Number(c.stats[k]);
      if (!isFinite(v)) v = 50;
      c.stats[k] = clamp(Math.round(v), 1, 99);
    });
    if (!Array.isArray(c.traits)) c.traits = [];
    c.traits = c.traits.filter(function (t) { return t && typeof t.name === 'string'; });
    c.level = (typeof c.level === 'number' && isFinite(c.level) && c.level >= 1) ? Math.floor(c.level) : 1;
    c.xp = (typeof c.xp === 'number' && isFinite(c.xp) && c.xp >= 0) ? Math.floor(c.xp) : 0;
    c.missions = (typeof c.missions === 'number' && c.missions >= 0) ? Math.floor(c.missions) : 0;
    c.kills = (typeof c.kills === 'number' && c.kills >= 0) ? Math.floor(c.kills) : 0;
    c.hue = (typeof c.hue === 'number' && isFinite(c.hue)) ? c.hue : 0;
    c.eliteId = (typeof c.eliteId === 'string' && c.eliteId) ? c.eliteId : null;
    c.elite = !!c.elite || !!c.eliteId;
    if (typeof c.portrait === 'number' && c.portrait >= 1 && c.portrait <= 4) {
      c.portrait = Math.floor(c.portrait);
    } else {
      delete c.portrait;
    }
    c.status = (c.status === 'wia' || c.status === 'kia') ? c.status : 'ok';
    c.injury = clamp(Math.round(Number(c.injury) || 0), 0, 6);
    /* 普通新旧角色统一为 100；精英缺值时才沿旧耐力公式补全。 */
    if (!c.elite) c.hpMax = DATA.OP_HP;
    else if (typeof c.hpMax !== 'number' || !isFinite(c.hpMax) || c.hpMax <= 0) {
      var endu = (c.stats && typeof c.stats.endurance === 'number') ? c.stats.endurance : 55;
      c.hpMax = clamp(Math.round(10 + (endu - 55) / 20), 9, 11);
    }
    c.pollution = clamp(Math.round(Number(c.pollution) || 0), 0, 100);
    if (c.skill && typeof c.skill === 'object' && c.skill.name) {
      c.skill.name = String(c.skill.name).slice(0, 16);
      if (typeof c.skill.power !== 'number' || !isFinite(c.skill.power)) c.skill.power = 0.05;
      if (c.skill.timing === 'passive') {
        c.skill.duration = 0;
        c.skill.cost = 0;
      } else {
        if (typeof c.skill.duration !== 'number' || c.skill.duration < 1) c.skill.duration = 2;
        if (typeof c.skill.cost !== 'number' || c.skill.cost < 3) c.skill.cost = 6;
      }
      c.skill.quality = c.skill.quality || 'common';
    } else {
      c.skill = null;
    }
    c.career = normalizeCareer(c);
    if (CHARS.derive) CHARS.derive(c);
    return c;
  }

  function normalizeBatch(b) {
    if (!b || typeof b !== 'object' || !Array.isArray(b.candidates)) return null;
    if (typeof b.id !== 'string' || !b.id) return null;
    b.cls = (b.cls && CHARS.classById) ? CHARS.classById(b.cls).id : 'scout';
    b.tag = b.tag === 'initial' || b.tag === 'emergency' ? b.tag : 'normal';
    b.candidates = b.candidates.map(normalizeCharacter).filter(Boolean).slice(0, 3);
    if (!b.candidates.length) return null;
    var eliteCandidate = null;
    b.candidates.forEach(function (c) { if (c.eliteId) eliteCandidate = c; });
    b.elite = !!eliteCandidate;
    b.eliteId = eliteCandidate ? eliteCandidate.eliteId : null;
    return b;
  }

  function normalizeMeta(m) {
    m = (m && typeof m === 'object') ? m : {};
    if (typeof m.intel !== 'number' || m.intel < 0) m.intel = 0;
    if (!Array.isArray(m.blueprints)) m.blueprints = ['quietBell', 'coldPlate'];
    m.blueprints = m.blueprints.filter(function (id) { return !!SPECIAL_BY_ID[id]; });
    if (!m.blueprints.length) m.blueprints = ['quietBell', 'coldPlate'];
    m.blueprints = m.blueprints.filter(function (id, i, a) { return a.indexOf(id) === i; });
    if (typeof m.runs !== 'number') m.runs = 0;
    if (typeof m.wins !== 'number') m.wins = 0;
    if (typeof m.bestLayer !== 'number') m.bestLayer = 0;

    if (!Array.isArray(m.armory)) m.armory = m.blueprints.slice();
    m.armory = m.armory.filter(function (id) { return !!SPECIAL_BY_ID[id]; });
    m.armory = m.armory.filter(function (id, i, a) { return a.indexOf(id) === i; });
    m.echoCapture = normalizeEchoCapture(m.echoCapture);
    if (m.echoCapture) {
      unlockBlueprint(m, ECHO.itemId);
      if (m.armory.indexOf(ECHO.itemId) < 0) m.armory.push(ECHO.itemId);
    } else {
      m.armory = m.armory.filter(function (id) { return id !== ECHO.itemId; });
      m.blueprints = m.blueprints.filter(function (id) { return id !== ECHO.itemId; });
    }
    m.armory.forEach(function (id) {
      if (m.blueprints.indexOf(id) < 0) m.blueprints.push(id);
    });

    if (typeof m.samples !== 'number' || !isFinite(m.samples) || m.samples < 0) m.samples = 0;
    if (!m.specialUse || typeof m.specialUse !== 'object' || Array.isArray(m.specialUse)) m.specialUse = {};
    Object.keys(m.specialUse).forEach(function (id) {
      if (!SPECIAL_BY_ID[id]) { delete m.specialUse[id]; return; }
      var n = Number(m.specialUse[id]);
      m.specialUse[id] = isFinite(n) && n > 0 ? Math.floor(n) : 0;
    });

    /* v3.5.2 荣誉榜：老存档没有这个字段，补空数组即可。
       清洗只信字符串——脏档里一个数字或对象就能让渲染层抛异常。 */
    if (!Array.isArray(m.honorRoll)) m.honorRoll = [];
    m.honorRoll = m.honorRoll.map(function (r) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
      var hName = typeof r.name === 'string' ? r.name.trim().slice(0, 12) : '';
      if (!hName) return null;
      return {
        name: hName,
        codename: typeof r.codename === 'string' ? r.codename.trim().slice(0, 12) : '',
        role: typeof r.role === 'string' ? r.role.slice(0, 12) : '',
        cause: typeof r.cause === 'string' && r.cause ? r.cause.slice(0, 60) : '失血过多',
        by: typeof r.by === 'string' ? r.by.slice(0, 20) : '',
        floor: typeof r.floor === 'number' && isFinite(r.floor) ? r.floor : null,
        at: typeof r.at === 'number' && isFinite(r.at) ? r.at : null
      };
    }).filter(Boolean).slice(0, 120);

    if (!Array.isArray(m.characters)) m.characters = [];
    var seen = {};
    m.characters = m.characters.map(normalizeCharacter).filter(function (c) {
      if (!c || seen[c.id]) return false;
      seen[c.id] = true;
      return true;
    });

    if (!Array.isArray(m.recruitedElites)) m.recruitedElites = [];
    m.recruitedElites = m.recruitedElites.filter(function (id, i, a) {
      return typeof id === 'string' && id && a.indexOf(id) === i;
    });
    m.characters.forEach(function (c) {
      if (c.eliteId && m.recruitedElites.indexOf(c.eliteId) < 0) {
        m.recruitedElites.push(c.eliteId);
      }
    });

    if (!Array.isArray(m.squadIds)) m.squadIds = [];
    m.squadIds = m.squadIds.filter(function (id, i, a) {
      return seen[id] && a.indexOf(id) === i && !isSupportChar(findMetaCharacter(m, id));
    }).slice(0, 4);
    if (!m.squadIds.length && m.characters.length) {
      m.squadIds = m.characters.filter(function (c) { return !isSupportChar(c); })
        .slice(0, 4).map(function (c) { return c.id; });
    }

    /* 狙击手独立槽（4+1）：指向的角色必须存在且是支援职业，否则清空 */
    if (typeof m.sniperId !== 'string' || !m.sniperId) {
      m.sniperId = null;
    } else {
      var sniperChar = findMetaCharacter(m, m.sniperId);
      if (!sniperChar || !isSupportChar(sniperChar)) m.sniperId = null;
    }

    if (!Array.isArray(m.recruitOffers)) m.recruitOffers = [];
    m.recruitOffers = m.recruitOffers.map(normalizeBatch).filter(Boolean);

    m.initialRecruitDone = !!m.initialRecruitDone;
    if (m.characters.length >= 4) m.initialRecruitDone = true;
    if (m.initialRecruitDone) {
      m.recruitOffers = m.recruitOffers.filter(function (b) { return b.tag !== 'initial'; });
    }
    m.emergencyUsed = !!m.emergencyUsed;
    if (m.characters.length >= 4) m.emergencyUsed = false;

    var maxChar = 0;
    m.characters.forEach(function (c) {
      var n = parseInt(String(c.id).replace(/[^0-9]/g, ''), 10);
      if (isFinite(n) && n > maxChar) maxChar = n;
    });
    m.recruitOffers.forEach(function (b) {
      b.candidates.forEach(function (c) {
        var n = parseInt(String(c.id).replace(/[^0-9]/g, ''), 10);
        if (isFinite(n) && n > maxChar) maxChar = n;
      });
    });
    if (typeof m.nextCharId !== 'number' || m.nextCharId <= maxChar) m.nextCharId = maxChar + 1;

    var maxBatch = 0;
    m.recruitOffers.forEach(function (b) {
      var n = parseInt(String(b.id).replace(/[^0-9]/g, ''), 10);
      if (isFinite(n) && n > maxBatch) maxBatch = n;
    });
    if (typeof m.nextBatchId !== 'number' || m.nextBatchId <= maxBatch) m.nextBatchId = maxBatch + 1;

    return m;
  }

  function loadMeta() {
    try {
      var raw = root.localStorage && root.localStorage.getItem(META_KEY);
      if (raw) return normalizeMeta(JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return defaultMeta();
  }

  function saveMeta(meta) {
    /* 写入路径已由调用方维护结构；每次保存都全量归一化会在招募批次很多时变慢 */
    try { root.localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch (e) { /* ignore */ }
  }

  function normalizeEchoCapture(entry) {
    if (!entry || typeof entry.action !== 'string' || !entry.action) return null;
    return {
      action: entry.action.slice(0, 96),
      title: typeof entry.title === 'string' ? entry.title.slice(0, 60) : '',
      operator: typeof entry.operator === 'string' ? entry.operator.slice(0, 48) : '',
      floor: clamp(Math.floor(Number(entry.floor) || 0), 0, 20),
      time: clamp(Math.floor(Number(entry.time) || 0), 0, 86400)
    };
  }

  function unlockBlueprint(meta, id) {
    if (!meta || !SPECIAL_BY_ID[id]) return false;
    if (meta.blueprints.indexOf(id) >= 0) return false;
    meta.blueprints.push(id);
    return true;
  }

  function removeArmoryItem(meta, id) {
    if (!meta || !Array.isArray(meta.armory)) return;
    var i = meta.armory.indexOf(id);
    if (i >= 0) meta.armory.splice(i, 1);
  }

  function initSquad(meta, roster) {
    meta = meta || defaultMeta();
    var list = roster ? roster : SQUAD;
    var squad = {};
    list.forEach(function (o) {
      /* v3.15.0：从角色档案继承旧伤/污染/状态。
         写死 0 会让「跨行动保留」在开局第一步就断掉——
         上一局结算得再准，新一局也归零。 */
      var inj = clamp(Math.round(Number(o.injury) || 0), 0, 6);
      var pol = clamp(Math.round(Number(o.pollution) || 0), 0, 100);
      var st = (o.status === 'wia' || o.status === 'kia') ? o.status : 'ok';
      squad[o.id] = { special: null, pollution: pol, injury: inj, status: st };
    });
    var inventory = [];
    (meta.armory || meta.blueprints || []).forEach(function (id) {
      if (SPECIAL_BY_ID[id] && inventory.indexOf(id) < 0) inventory.push(id);
    });
    return { squad: squad, inventory: inventory };
  }

  function makeNode(layer, index, kind, tier, missionId, rng) {
    var id = 'L' + layer + 'N' + index;
    var node = {
      id: id,
      layer: layer,
      index: index,
      kind: kind,
      tier: tier,
      missionId: missionId || null,
      status: 'locked',
      completed: false,
      lootTier: tier,
      title: '',
      subtitle: '',
      mods: { enemyBonus: 0, alertBonus: 0, label: '', desc: '' }
    };

    if (kind === 'battle') {
      node.mods.enemyBonus = tier >= 2 ? 1 : (rng() < 0.35 ? 1 : 0);
      node.mods.alertBonus = tier >= 2 ? 1 : 0;
      node.mods.label = tier >= 2 ? '异常增援' : (rng() < 0.5 ? '裂隙渗漏' : '收容体活跃');
      node.mods.desc = tier >= 2
        ? '热成像出现重复信号：增援可能从裂隙边缘进入。'
        : '现场异常浓度高于基线，敌情存在波动。';
      node.title = '遭遇战';
    } else if (kind === 'elite') {
      node.mods.enemyBonus = 2;
      node.mods.alertBonus = 2;
      node.mods.label = '强化收容体';
      node.mods.desc = '一名收容体出现甲壳增生，常规弹药效果下降。';
      node.title = '精英收容';
    } else if (kind === 'boss') {
      node.mods.enemyBonus = 2;
      node.mods.alertBonus = 2;
      node.mods.label = '核心脉动';
      node.mods.desc = '裂隙核心正在扩张，所有收容体进入活跃状态。';
      node.title = '核心收容';
    } else if (kind === 'supply') {
      node.mods.label = '部属补给';
      node.mods.desc = '前沿补给点仍可使用，但异常污染正在渗入。';
      node.title = '补给点';
    } else {
      node.mods.label = '异常事件';
      node.mods.desc = '侦察到未登记的异常活动，可能是机会，也可能是陷阱。';
      node.title = '异常事件';
    }

    var m = missionById(missionId);
    node.subtitle = m ? m.op : (kind === 'supply' ? '物资与净化' : '风险与抉择');
    return node;
  }

  function missionById(id) {
    for (var i = 0; i < MISSIONS.length; i++) if (MISSIONS[i].id === id) return MISSIONS[i];
    return null;
  }

  function buildMap(seed) {
    var rng = mulberry32(hashString(String(seed)));
    var layers = [];
    var missionOrder = shuffle(rng, MISSIONS.filter(function (m) {
      return m.id !== 'whitenoise';
    }).map(function (m) { return m.id; }));
    if (missionOrder.indexOf('belfry') >= 0) {
      missionOrder = ['belfry'].concat(missionOrder.filter(function (id) { return id !== 'belfry'; }));
    }
    var usedEvents = {};
    var missionUse = {};
    missionOrder.forEach(function (id) { missionUse[id] = 0; });

    function pickMission() {
      var min = Infinity;
      missionOrder.forEach(function (id) {
        min = Math.min(min, missionUse[id] || 0);
      });
      var pool = missionOrder.filter(function (id) { return (missionUse[id] || 0) === min; });
      var id = pool[Math.floor(rng() * pool.length)];
      missionUse[id] = (missionUse[id] || 0) + 1;
      return id;
    }

    for (var li = 0; li < LAYER_PLAN.length; li++) {
      var spec = LAYER_PLAN[li];
      var nodes = [];
      if (spec.kind === 'support') {
        nodes.push(makeNode(li, 0, 'supply', spec.tier, null, rng));
        var eventNode = makeNode(li, 1, 'event', spec.tier, null, rng);
        var eventPool = EVENT_LIBRARY.filter(function (item) { return !usedEvents[item.id]; });
        if (!eventPool.length) eventPool = EVENT_LIBRARY;
        var ev = eventPool[Math.floor(rng() * eventPool.length)];
        usedEvents[ev.id] = true;
        eventNode.eventId = ev.id;
        eventNode.title = ev.title;
        eventNode.subtitle = ev.tag;
        nodes.push(eventNode);
        if (rng() < 0.5) nodes.reverse();
      } else if (spec.kind === 'boss') {
        nodes.push(makeNode(li, 0, 'boss', spec.tier, 'whitenoise', rng));
      } else {
        for (var i = 0; i < spec.count; i++) {
          var id = li === 0 ? 'belfry' : pickMission();
          if (li === 0) missionUse[id] = (missionUse[id] || 0) + 1;
          var kind = (li === 3 && i === 1) ? 'elite' : 'battle';
          nodes.push(makeNode(li, i, kind, kind === 'elite' ? 3 : spec.tier, id, rng));
        }
      }
      layers.push(nodes);
    }
    return layers;
  }

  /* ---------- v3.0 单场行动 ----------
     一次「开始行动」= 一场随机生成的多层实时战斗（决策 #1）。
     旧 6 层路线结构仍保留给 buildMap 与回归测试，主流程走 single 模式。 */

  function makeRunMission(seedStr, diff, content) {
    if (!GEN || !GEN.generate) return null;
    /* 生成器偶尔会因「敌方连通」校验连续 5 次失败而抛错（实测 <1/300）。
       主流程不能因为一次坏布局崩掉：换盐重试 3 次，仍失败则退回带时间戳的种子。 */
    var d0 = diff || difficultyById('standard');
    var tune = {
      enemyPerLayer: d0.genEnemyBonus || 0,
      coverBias: d0.coverBonus || 0,
      darkChance: d0.darkChance == null ? 0.35 : d0.darkChance,
      alertBonus: d0.alertBonus || 0
    };
    var options = { tune: tune, objectiveWeights: content && content.weights, content: content };
    var m = null;
    var salts = ['', '-b', '-c'];
    for (var i = 0; i < salts.length && !m; i++) {
      try { m = GEN.generate(String(seedStr) + salts[i], options); } catch (e) { m = null; }
    }
    if (!m) {
      try { m = GEN.generate('fb-' + Date.now(), options); } catch (e2) { m = null; }
    }
    if (!m) return null;
    /* 威胁等级 = 楼层深度 + 难度增兵，大厅/简报共用同一口径 */
    var d = d0;
    m.runDifficulty = d.id;
    m.threat = clamp(1 + Math.round((m.floors ? m.floors.length : 2) / 2) + (d.enemyBonus || 0), 1, 5);
    m.difficultyLabel = d.name;
    return m;
  }

  function makeRunNode(mission, diff, runId) {
    var tier = clamp(Math.round(mission.difficulty || 2), 1, 3);
    return {
      id: 'OP' + (runId || 1) + '-1',
      layer: 0,
      index: 0,
      kind: 'battle',
      tier: tier,
      missionId: mission.id,
      status: 'active',
      completed: false,
      lootTier: tier,
      title: mission.op,
      subtitle: mission.codename,
      gen: true,
      mods: {
        enemyBonus: 0,
        alertBonus: 0,
        label: mission.typeLabel || '随机行动',
        desc: (mission.objective && mission.objective.text) || ''
      }
    };
  }

  function placeEchoShell(mission, seed) {
    if (hashString(String(seed) + '|echo-shell') % 3 !== 0) return;
    var target = null;
    mission.enemies.forEach(function (e) {
      if (e.behavior !== 'standard' || e.isBoss || (e.traits && e.traits.length)) return;
      if (!target || e.floor >= target.floor) target = e;
    });
    if (!target) return;
    target.label = ECHO.name;
    target.short = ECHO.name;
    target.anomalyId = ECHO.id;
    mission.echoFloor = target.floor || 0;
  }

  function changeRunDifficulty(run, difficultyId, content) {
    var node = run && run.node;
    if (!run || !run.single || run.status !== 'active' || !node || !node.gen ||
        node.completed || run.pendingLoot || (run.preparation && run.preparation.expired) ||
        (run.records && run.records[node.id])) return false;
    var diff = difficultyById(difficultyId);
    if (diff.id === run.difficulty) return true;
    var mission = makeRunMission(run.seed, diff, content);
    if (!mission) return false;
    placeEchoShell(mission, run.seed);
    var nextNode = makeRunNode(mission, diff, run.id);
    nextNode.id = node.id;
    run.difficulty = diff.id;
    run.mission = mission;
    run.node = nextNode;
    run.layers = [[nextNode]];
    return true;
  }

  function createRun(meta, id, roster, difficulty, opts) {
    meta = meta || defaultMeta();
    var diff = difficultyById(difficulty);
    /* det: 前缀 = 测试用确定性 seed：跳过时间戳/随机混合，同 id 同布防 */
    var seed = (typeof id === 'string' && id.indexOf('det:') === 0)
      ? id.slice(4)
      : 'run-' + id + '-' + Date.now() + '-' + Math.random();
    var list = roster ? roster : SQUAD;
    var init = initSquad(meta, list);
    var callsigns = {};
    list.forEach(function (o, i) {
      callsigns[o.id] = o.callsign || ('BR-04-' + (i + 1));
    });

    /* v3.0 主流程：单场随机行动 */
    var singleMission = (opts && opts.single) ? makeRunMission(seed, diff, opts.content) : null;
    if (singleMission) {
      placeEchoShell(singleMission, seed);
      var opNode = makeRunNode(singleMission, diff, id);
      return {
        id: id,
        seed: seed,
        startedAt: Date.now(),
        status: 'active',
        difficulty: diff.id,
        layer: 0,
        path: [],
        single: true,
        mission: singleMission,
        node: opNode,
        layers: [[opNode]],
        squad: init.squad,
        callsigns: callsigns,
        inventory: init.inventory,
        alert: 0,
        records: {},
        pendingLoot: null,
        lastEvent: null,
        result: null
      };
    }

    return {
      id: id,
      seed: seed,
      startedAt: Date.now(),
      status: 'active',
      difficulty: diff.id,
      layer: 0,
      path: [],
      layers: buildMap(seed),
      squad: init.squad,
      callsigns: callsigns,
      inventory: init.inventory,
      alert: 0,
      records: {},
      pendingLoot: null,
      lastEvent: null,
      result: null
    };
  }

  function nodesAt(run, layer) {
    return (run && run.layers && run.layers[layer]) || [];
  }

  function availableNodes(run) {
    if (!run || run.status !== 'active') return [];
    return nodesAt(run, run.layer);
  }

  function nodeById(run, id) {
    if (!run || !run.layers) return null;
    for (var i = 0; i < run.layers.length; i++) {
      for (var j = 0; j < run.layers[i].length; j++) {
        if (run.layers[i][j].id === id) return run.layers[i][j];
      }
    }
    return null;
  }

  function randInt(rng, a, b) {
    return a + Math.floor(rng() * (b - a + 1));
  }

  function dist(ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    return Math.sqrt(dx * dx + dy * dy);
  }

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

  function pointSegDist(px, py, ax, ay, bx, by) {
    var vx = bx - ax, vy = by - ay;
    var len = vx * vx + vy * vy;
    var t = len ? ((px - ax) * vx + (py - ay) * vy) / len : 0;
    t = clamp(t, 0, 1);
    return dist(px, py, ax + vx * t, ay + vy * t);
  }

  function depthOfY(y) {
    var room = AREA.room;
    if (y <= room.y + 16) return 'far';
    if (y >= room.y + 28) return 'near';
    return 'mid';
  }

  function coverValueAt(x, y, covers) {
    var best = 999;
    covers.forEach(function (c) { best = Math.min(best, pointRectDist(x, y, c)); });
    if (best <= 2.5) return 0.24;
    if (best <= 5) return 0.16;
    if (best <= 8) return 0.1;
    return 0.06;
  }

  function generateCovers(rng, node, anchor, escapeEntry) {
    var room = AREA.room;
    var slots = [];
    for (var sx = room.x + 6; sx <= room.x + room.w - 6; sx += 6) {
      for (var sy = room.y + 6; sy <= room.y + room.h - 6; sy += 5) {
        slots.push({ x: sx, y: sy });
      }
    }
    slots = shuffle(rng, slots);
    var target = 6 + (node.tier >= 2 ? 1 : 0) + randInt(rng, 0, 1);
    var covers = [];
    var mainEntry = AREA.entries[0];
    var focus = anchor || { x: room.x + room.w / 2, y: room.y + room.h / 2 };

    function valid(r, relaxed) {
      if (r.x < room.x + 1.5 || r.y < room.y + 1.5 ||
          r.x + r.w > room.x + room.w - 1.5 || r.y + r.h > room.y + room.h - 1.5) return false;
      for (var i = 0; i < AREA.walls.length; i++) {
        if (rectOverlap(r, AREA.walls[i], relaxed ? 1 : 2)) return false;
      }
      for (var j = 0; j < AREA.entries.length; j++) {
        if (pointRectDist(AREA.entries[j].x, AREA.entries[j].y, r) < (relaxed ? 4 : 7)) return false;
      }
      if (anchor && pointRectDist(anchor.x, anchor.y, r) < (relaxed ? 3.5 : 6)) return false;
      if (escapeEntry && pointRectDist(escapeEntry.x, escapeEntry.y, r) < (relaxed ? 4 : 6)) return false;
      for (var k = 0; k < covers.length; k++) {
        if (rectOverlap(r, covers[k], relaxed ? 1 : 2.5)) return false;
      }
      if (!relaxed) {
        var midDist = pointSegDist(r.x + r.w / 2, r.y + r.h / 2,
          mainEntry.x, mainEntry.y, focus.x, focus.y);
        if (midDist < 3.2 + Math.min(r.w, r.h) / 2) return false;
        if (anchor && escapeEntry) {
          var escapeDist = pointSegDist(r.x + r.w / 2, r.y + r.h / 2,
            anchor.x, anchor.y, escapeEntry.x, escapeEntry.y);
          if (escapeDist < 3 + Math.min(r.w, r.h) / 2) return false;
        }
      }
      return true;
    }

    function place(relaxed) {
      for (var i = 0; i < slots.length && covers.length < target; i++) {
        var p = slots[i];
        var w = relaxed ? randInt(rng, 5, 8) : randInt(rng, 7, 12);
        var h = relaxed ? randInt(rng, 3, 5) : randInt(rng, 4, 8);
        var r = {
          x: clamp(p.x - w / 2, room.x + 2, room.x + room.w - w - 2),
          y: clamp(p.y - h / 2, room.y + 2, room.y + room.h - h - 2),
          w: w, h: h,
          kind: AREA.coverKinds[Math.floor(rng() * AREA.coverKinds.length)]
        };
        if (!valid(r, relaxed)) continue;
        covers.push(r);
      }
    }

    place(false);
    if (covers.length < target) place(true);
    return covers;
  }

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

  function generateEnemies(rng, m, node, extra, anchor, covers) {
    var room = AREA.room;
    /* 人数上限维持原设计的 7 人。此前真正的问题不是上限，
       而是 missionForNode 先把 extra 截到 2，导致精英与最终节点的三档难度完全同质。 */
    var maxCount = 7;
    var count = clamp(randInt(rng, m.spawnCount[0], m.spawnCount[1]) + extra, 3, maxCount);
    var variants = (m.features || []).slice();
    while (variants.length < count) variants.push(pickWeighted(rng, m.pool || []));
    variants = variants.slice(0, count);

    var slots = [];
    for (var sx = room.x + 5; sx <= room.x + room.w - 5; sx += 4) {
      for (var sy = room.y + 5; sy <= room.y + room.h - 5; sy += 4) {
        slots.push({ x: sx, y: sy });
      }
    }
    slots = shuffle(rng, slots);
    var enemies = [];
    var used = [];

    function clearOf(pos, minDist) {
      for (var i = 0; i < used.length; i++) {
        if (dist(used[i].x, used[i].y, pos.x, pos.y) < minDist) return false;
      }
      return true;
    }

    function spawnFor(variant, index) {
      var role = index === 0 && m.type === 'rescue' ? 'guard'
        : (index === 0 && m.type === 'clear' ? 'escape' : 'standard');
      var nearObjective = role === 'guard' || role === 'escape' ||
        (index === 0 && m.type === 'capture');
      var pattern = ['far', 'mid', 'near', 'mid', 'far', 'near', 'mid'];
      var desired = (role === 'guard' || role === 'escape')
        ? (anchor ? depthOfY(anchor.y) : 'far')
        : pattern[index % pattern.length];

      function baseFilter(p, strict) {
        if (p.x < room.x + 4 || p.y < room.y + 4 ||
            p.x > room.x + room.w - 4 || p.y > room.y + room.h - 4) return false;
        for (var w = 0; w < AREA.walls.length; w++) {
          if (pointRectDist(p.x, p.y, AREA.walls[w]) < (strict ? 3 : 2.5)) return false;
        }
        for (var c = 0; c < covers.length; c++) {
          if (pointRectDist(p.x, p.y, covers[c]) < (strict ? 1.8 : 1.4)) return false;
        }
        for (var e = 0; e < AREA.entries.length; e++) {
          if (dist(AREA.entries[e].x, AREA.entries[e].y, p.x, p.y) < (strict ? 7 : 5.5)) return false;
        }
        if (!clearOf(p, strict ? 4.6 : 4)) return false;
        if (anchor) {
          var ad = dist(anchor.x, anchor.y, p.x, p.y);
          if (nearObjective) {
            if (ad < 3.2 || ad > 9) return false;
          } else if (ad < 4.5) {
            return false;
          }
        }
        return strict ? depthOfY(p.y) === desired : true;
      }

      var candidates = slots.filter(function (p) { return baseFilter(p, true); });
      if (!candidates.length) candidates = slots.filter(function (p) { return baseFilter(p, false); });
      var pos = candidates.length
        ? candidates[Math.floor(rng() * candidates.length)]
        : { x: room.x + room.w / 2, y: room.y + room.h / 2 };
      used.push(pos);
      return {
        id: 'E' + (index + 1),
        label: variant.label,
        short: variant.short,
        depth: depthOfY(pos.y),
        x: Math.round(pos.x * 10) / 10,
        y: Math.round(pos.y * 10) / 10,
        cover: coverValueAt(pos.x, pos.y, covers),
        weapon: variant.weapon,
        alert: variant.alert || 1,
        behavior: role,
        exposed: false,
        traits: (variant.traits || []).slice()
      };
    }

    for (var i = 0; i < variants.length; i++) enemies.push(spawnFor(variants[i], i));

    if (!enemies.some(function (e) { return e.exposed; })) {
      var exposedPool = enemies.filter(function (e) {
        return e.behavior === 'standard' && (!e.traits || e.traits.indexOf('armor') < 0);
      });
      exposedPool.sort(function (a, b) { return a.cover - b.cover; });
      if (exposedPool.length && exposedPool[0].cover <= 0.12) exposedPool[0].exposed = true;
    }
    return enemies;
  }

  function generateField(m, node, rng, extra) {
    m.layout = {
      room: JSON.parse(JSON.stringify(AREA.room)),
      walls: JSON.parse(JSON.stringify(AREA.walls)),
      covers: [],
      labels: JSON.parse(JSON.stringify(AREA.labels))
    };
    m.entries = JSON.parse(JSON.stringify(AREA.entries));
    m.overwatch = JSON.parse(JSON.stringify(AREA.overwatch));

    var anchorList = AREA.anchors[m.type] || [];
    var anchor = anchorList.length ? anchorList[Math.floor(rng() * anchorList.length)] : null;
    var escapeEntry = null;
    if (m.escape) {
      for (var i = 0; i < m.entries.length; i++) {
        if (m.entries[i].id === m.escape.entryId) escapeEntry = m.entries[i];
      }
    }

    var covers = generateCovers(rng, node, anchor, escapeEntry);
    m.layout.covers = covers;

    if (anchor) {
      if (m.hostageInfo) {
        m.hostage = {
          label: m.hostageInfo.label, name: m.hostageInfo.name,
          x: anchor.x, y: anchor.y, depth: depthOfY(anchor.y)
        };
      }
      if (m.hvtInfo) {
        m.hvt = {
          label: m.hvtInfo.label, name: m.hvtInfo.name,
          x: anchor.x, y: anchor.y, depth: depthOfY(anchor.y)
        };
      }
      if (m.caseInfo) {
        m.case = {
          label: m.caseInfo.label,
          x: anchor.x, y: anchor.y, depth: depthOfY(anchor.y)
        };
      }
    }

    m.enemies = generateEnemies(rng, m, node, extra, anchor, covers);
    if (m.escape && m.type === 'clear') m.escape.carrier = 'E1';

    m.intel.armedMin = m.enemies.length;
    m.intel.armedMax = m.enemies.length;
    m.intel.notes = (m.intel.notes || []).slice();
    m.intel.notes.unshift('【现场布防】本次行动生成 ' + m.enemies.length +
      ' 个信号、' + covers.length + ' 处临时掩体；障碍与敌方站位每次行动不同。');
  }

  /* 生成任务的简报只发布目标楼层和较可信的半层区域。规划器只读发布后的区域。 */
  function prepareAutonomousMission(m) {
    if (!m || (m.type || (m.objective && m.objective.kind)) !== 'rescue') return m;
    var areas = m.briefingAreas;
    if (!areas || !areas.length) {
      if (!m.gen || !m.floors || !Array.isArray(m.briefing)) return m;
      var floor = -1;
      m.briefing.some(function (line) {
        var match = typeof line === 'string' && /^侦察确认目标位于 F(\d+) 层/.exec(line);
        if (!match) return false;
        floor = Number(match[1]) - 1;
        return true;
      });
      var layer = m.floors[floor];
      var room = layer && layer.layout && layer.layout.room;
      if (!room) return m;
      var mid = room.x + room.w / 2;
      var lead = m.hostage && Number.isFinite(m.hostage.x) ? (m.hostage.x < mid ? 'west' : 'east') : null;
      areas = [
        { id: 'west', label: 'F' + (floor + 1) + ' 西区', floor: floor, x: room.x, y: room.y, w: room.w / 2, h: room.h, lead: lead === 'west' },
        { id: 'east', label: 'F' + (floor + 1) + ' 东区', floor: floor, x: mid, y: room.y, w: room.w / 2, h: room.h, lead: lead === 'east' }
      ];
    }
    return Object.assign({}, m, { rescueObjective: true, briefingAreas: areas });
  }

  function missionForNode(run, node, opts) {
    /* v3.0 单场行动：任务在 createRun 时已生成，出击时深拷贝一份交给引擎
       （引擎会改写 hostage/hvt 状态，不能污染 run.mission 本体） */
    if (node && node.gen && run && run.mission) {
      var gm = JSON.parse(JSON.stringify(run.mission));
      gm.nodeId = node.id;
      gm.nodeType = node.kind;
      gm.nodeTier = node.tier;
      gm.nodeLabel = node.mods && node.mods.label;
      return opts && opts.autonomy ? prepareAutonomousMission(gm) : gm;
    }
    if (!node || !node.missionId) return null;
    var base = missionById(node.missionId);
    if (!base) return null;
    var m = JSON.parse(JSON.stringify(base));
    var mods = node.mods || {};
    var diff = difficultyById(run.difficulty);

    m.nodeId = node.id;
    m.nodeType = node.kind;
    m.nodeTier = node.tier;
    m.nodeLabel = mods.label;
    m.difficulty = clamp((m.difficulty || 2) + (node.tier >= 2 ? 1 : 0), 1, 3);
    m.budget = (m.budget || 9) + (node.tier >= 3 ? 1 : 0);

    if (node.kind === 'boss') {
      m.typeLabel = '核心收容 · 最终节点';
    }

    var extra = (mods.enemyBonus || 0) + (diff.enemyBonus || 0);
    if (m.areaMode && AREA) {
      var genRng = mulberry32(hashString(String(run.seed || 'run') + '|' + node.id + '|' +
        m.id + '|' + node.kind + '|' + node.tier));
      /* 难度与节点的敌人加成本应叠加生效；此前对 extra 再取 min，
         导致精英与最终节点的三档难度完全同质。 */
      generateField(m, node, genRng, extra);
    } else {
      for (var i = 0; i < extra; i++) addExtraEnemy(m, i, node);
      m.intel.armedMax = clamp((m.intel.armedMax || m.enemies.length) + extra, 1, m.enemies.length);
      m.intel.armedMin = clamp((m.intel.armedMin || 1) + Math.min(1, extra), 1, m.intel.armedMax);
    }

    (m.enemies || []).forEach(function (e) {
      e.alert = clamp((e.alert || 1) + (mods.alertBonus || 0) + (diff.alertBonus || 0), 1, 6);
      e.cover = clamp((e.cover || 0) + (diff.coverBonus || 0), 0, 0.5);
      if (node.kind === 'elite' && e.behavior !== 'guard') {
        e.cover = clamp((e.cover || 0) + 0.04, 0, 0.5);
      }
      if (node.kind === 'boss' && e.behavior !== 'guard') {
        e.hp = Math.max(e.hp || 2, 3);
      }
    });

    m.intel.notes = (m.intel.notes || []).slice();
    m.intel.notes.unshift('【' + mods.label + '】' + mods.desc);
    m.intel.notes.unshift('【难度 · ' + diff.name + '】' + diff.desc);
    m.intel.notes.push('当前区域警戒等级：' + (run.alert || 0) + '。异常装备的代价会实时改变这个数字。');
    return opts && opts.autonomy ? prepareAutonomousMission(m) : m;
  }

  function addExtraEnemy(m, i, node) {
    if (!m.enemies || !m.enemies.length) return;
    var base = null;
    for (var j = 0; j < m.enemies.length; j++) {
      if (m.enemies[j].behavior !== 'guard' && m.enemies[j].behavior !== 'escape') { base = m.enemies[j]; break; }
    }
    base = base || m.enemies[0];
    var e = JSON.parse(JSON.stringify(base));
    e.id = 'X' + (i + 1);
    e.label = node.kind === 'boss' ? '核心护卫' : '异常增援';
    e.short = node.kind === 'boss' ? '核心护卫' : '增援';
    e.x = clamp((e.x || 50) + (i % 2 ? 5 : -5), 6, 94);
    e.y = clamp((e.y || 30) + (i % 2 ? 4 : -3), 6, 54);
    e.cover = clamp((e.cover || 0.1) + 0.02, 0, 0.5);
    e.weapon = 'rifle';
    e.alert = 2;
    e.behavior = 'standard';
    e.exposed = false;
    e.pinned = false;
    e.hp = node.kind === 'boss' ? 3 : 2;
    m.enemies.push(e);
  }

  function deployRoster(roster, run) {
    return (roster || SQUAD).filter(function (o) {
      var st = run && run.squad && run.squad[o.id];
      return !st || st.status === 'ok';
    });
  }

  function effectsFor(run, roster) {
    var fx = {};
    if (!run || !run.squad) return fx;
    var ids = roster
      ? roster.map(function (o) { return o.id; })
      : Object.keys(run.squad);
    ids.forEach(function (opId) {
      var st = run.squad[opId];
      if (!st || st.status !== 'ok' || !st.special) return;
      var sp = specialById(st.special);
      if (!sp) return;
      var entry = { opId: opId, itemId: sp.id, name: sp.name };
      if (sp.costType === 'pollution') entry.pollution = sp.cost;
      if (sp.costType === 'injury') entry.injury = sp.cost;
      if (sp.costType === 'backlash') entry.backlash = sp.cost;
      fx[sp.effect] = entry;
    });
    return fx;
  }

  function toolCost(id) {
    for (var i = 0; i < ARSENAL.breachTools.length; i++) if (ARSENAL.breachTools[i].id === id) return ARSENAL.breachTools[i].cost;
    return 0;
  }

  function gearCost(id) {
    for (var i = 0; i < ARSENAL.gear.length; i++) if (ARSENAL.gear[i].id === id) return ARSENAL.gear[i].cost;
    return 0;
  }

  function throwCost(id) {
    for (var i = 0; i < ARSENAL.throwables.length; i++) if (ARSENAL.throwables[i].id === id) return ARSENAL.throwables[i].cost;
    return 1;
  }

  function costOf(loadout) {
    var total = toolCost(loadout.breachTool);
    Object.keys(loadout.gear || {}).forEach(function (id) { if (loadout.gear[id]) total += gearCost(id); });
    Object.keys(loadout.throwables || {}).forEach(function (id) { total += (loadout.throwables[id] || 0) * throwCost(id); });
    /* 标准战术配发的那 1 枚不计装备点：否则预算吃满时自动配装会「超 1 点」，
       强攻/救援方针直接无法出击（实测 91% 的 assault 局卡在校验） */
    if (loadout.bonusThrow && (loadout.throwables || {})[loadout.bonusThrow] > 0) {
      total -= throwCost(loadout.bonusThrow);
    }
    return Math.max(0, total);
  }

  function compatible(entry, toolId) {
    if (!entry) return false;
    if (entry.type === 'window') return true;
    if (entry.type === 'wall' || entry.door === 'steel') return toolId === 'explosive';
    return true;
  }

  function hasHardEntry(m) {
    return (m.entries || []).some(function (e) { return e.type === 'wall' || e.door === 'steel'; });
  }

  function chooseTool(m, posture) {
    var preferred = posture === 'stealth' ? 'pick' : posture === 'assault'
      ? (hasHardEntry(m) ? 'explosive' : 'shotgun') : 'ram';
    var budget = typeof m.budget === 'number' ? m.budget : 9;
    // Prefer the posture tool only when at least one reachable entrance can use it.
    // A steel-only site requires explosives even under a stealth posture.
    var candidates = [preferred, 'ram', 'pick', 'shotgun', 'explosive'];
    for (var i = 0; i < candidates.length; i++) {
      var tool = candidates[i];
      if (toolCost(tool) <= budget && (m.entries || []).some(function (e) { return compatible(e, tool); })) return tool;
    }
    return preferred; // Impossible sites fail the normal plan validator, never bypass it.
  }

  function autoLoadout(m, posture, deployed) {
    var tool = chooseTool(m, posture);
    var loadout = { breachTool: tool, gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
    var budget = typeof m.budget === 'number' ? m.budget : 9;
    var notes = [];
    var hasLurker = m.rescueObjective === true ? !!(m.intel && m.intel.lurkerRisk) : (m.enemies || []).some(function (e) {
      return e.traits && e.traits.indexOf('lurker') >= 0;
    });
    var reserveType = posture === 'stealth' ? 'smoke' : (m.escape ? 'emp' : 'flash');
    var gearBudget = Math.max(0, budget - throwCost(reserveType));

    function addGear(id) {
      if (loadout.gear[id]) return false;
      var c = gearCost(id);
      if (costOf(loadout) + c > gearBudget) return false;
      loadout.gear[id] = true;
      return true;
    }

    var preferNightVision = m.night && (posture === 'stealth' || !hasLurker);
    if (preferNightVision && addGear('nvg')) {
      notes.push('四眼夜视仪恢复夜战与暗区的视距和命中。');
    } else if (hasLurker && addGear('thermal')) {
      notes.push('热成像仪提早揭示潜伏目标，并抵消烟幕命中惩罚。');
    }
    var entry = chooseEntry(m, posture, tool, null);
    if (entry && entry.type === 'window' && addGear('ladder')) {
      notes.push('主入口为窗口，折叠梯抵消该入口的暴露惩罚。');
    }
    if (posture === 'stealth') {
      if (addGear('suppressor')) notes.push('隐蔽方针：消音器压低枪声。');
      if (addGear('redDot')) notes.push('红点镜提高本队命中。');
    } else if (posture === 'assault') {
      if (addGear('breachShield')) notes.push('强攻方针：破门盾压低入室阶段受弹概率。');
      if (addGear('heavyArmor')) notes.push('重型插板减轻中弹伤害，实时移动速度降低 6%。');
      if (addGear('extraMags')) notes.push('强攻方针：额外弹匣支撑持续交火。');
      if (addGear('redDot')) notes.push('红点镜提高本队命中。');
    } else {
      if (addGear('medkit')) notes.push('急救包为首名中弹后仍站立的半血队员补血。');
      if (addGear('breachShield')) notes.push('破门盾在突入短窗保护小队。');
      if (addGear('heavyArmor')) notes.push('救援方针：护甲提高队员存活率。');
      if (addGear('redDot')) notes.push('红点镜提高命中。');
    }

    if (m.escape && posture !== 'stealth' && costOf(loadout) + throwCost('emp') <= budget) {
      loadout.throwables.emp = 1;
      notes.push('存在撤离计时：携带 1 枚电磁脉冲弹争取拦截窗口。');
    }

    var throwType = posture === 'stealth' ? 'smoke' : 'flash';
    var wanted = posture === 'rescue' ? 2 : 1;
    for (var i = 0; i < wanted; i++) {
      var c = throwCost(throwType);
      if (costOf(loadout) + c > budget) break;
      loadout.throwables[throwType] = (loadout.throwables[throwType] || 0) + 1;
    }
    if (loadout.throwables[throwType]) {
      notes.push('小队携带 ' + loadout.throwables[throwType] + ' 枚' + (throwType === 'flash' ? '闪光弹' : '烟雾弹') + '。');
    }
    /* v3.0 标准战术配发（步骤 5）：每场额外携带 1 枚基础投掷，不计装备点。
       否则预算被装备吃满时，战斗中宏观指令的「道具」永远是空的。 */
    if (!loadout.throwables[throwType]) {
      loadout.throwables[throwType] = 1;
      loadout.bonusThrow = throwType;
      notes.push('标准战术配发：' + (throwType === 'flash' ? '闪光弹' : '烟雾弹') + ' ×1（不计装备点）。');
    }

    // 剩余点数优先补夜视/护甲/急救
    if (!m.night && !loadout.gear.thermal && !loadout.gear.heavyArmor && posture !== 'stealth') addGear('heavyArmor');
    if (!loadout.gear.medkit && posture !== 'assault') addGear('medkit');

    return { loadout: loadout, notes: notes };
  }

  function entryScore(m, e, posture, tool) {
    var score = 0;
    if (!compatible(e, tool)) return -999;
    if (e.type === 'window') score -= 1.5;
    if (e.exposed) score -= 3;
    score += (e.zones || []).length * 0.6;
    if (posture === 'stealth') {
      if (e.id === 'main') score -= 1.2;
      if (e.door === 'wood' && tool === 'pick') score += 1.2;
      if (e.type === 'window') score -= 1;
    } else if (posture === 'assault') {
      if (e.id === 'main') score += 2.6;
      if (e.door === 'steel' && tool === 'explosive') score += 1.8;
      if (e.type === 'wall' && tool === 'explosive') score += 1.2;
    } else {
      var target = m.rescueObjective === true ? null : (m.hostage || m.hvt);
      if (target && (e.zones || []).indexOf(target.depth) >= 0) score += 3.2;
      if (e.id === 'main') score -= 0.8;
      if (m.escape && (e.id === m.escape.entryId || e.id === m.escape.altEntryId)) score += 2.2;
    }
    return score;
  }

  function chooseEntry(m, posture, tool, excludeId) {
    var best = null, bestScore = -1e9;
    (m.entries || []).forEach(function (e) {
      if (excludeId && e.id === excludeId) return;
      var s = entryScore(m, e, posture, tool);
      if (s > bestScore) { best = e; bestScore = s; }
    });
    return best;
  }

  function rescueDirections(m, posture, loadout) {
    if (m.rescueObjective !== true || !Array.isArray(m.briefingAreas) || !loadout) return [];
    var floors = m.floors && m.floors.length ? m.floors : [{ layout: m.layout || m.tactical }];
    var tactics = TAC || root.CQBTactics;
    if (!tactics) return [];
    var nav = floors.map(function (f) { return tactics.createSpace(f.layout); });
    var entries = (m.entries || []).filter(function (e) { return !e.disabled && compatible(e, loadout.breachTool); });

    function travel(from, to, level, dest) {
      var sp = nav[level];
      if (!sp) return Infinity;
      function distance(point) {
        var path = sp.findPath(from.x, from.y, point.x, point.y);
        if (!path) return Infinity;
        var last = from;
        return path.reduce(function (sum, step) {
          var length = tactics.dist(last.x, last.y, step.x, step.y);
          last = step;
          return sum + length;
        }, 0);
      }
      if (level === dest) return distance(to);
      var next = level + (dest > level ? 1 : -1);
      return (floors[level].stairs || []).reduce(function (best, stair) {
        if ((stair.toFloors || []).indexOf(next) < 0) return best;
        var point = { x: stair.x + stair.w / 2, y: stair.y + stair.h / 2 };
        var approach = distance(point);
        return Number.isFinite(approach) ? Math.min(best, approach + 15 + travel(point, to, next, dest)) : best;
      }, Infinity);
    }

    return m.briefingAreas.map(function (area) {
      if (!area || !area.id || !nav[area.floor] || !(area.w > 0 && area.h > 0)) return null;
      var center = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
      var choices = entries.map(function (entry) {
        var distance = travel(entry, center, entry.floor || 0, area.floor);
        return { entry: entry, distance: distance, score: distance - 2 * entryScore(m, entry, posture, loadout.breachTool) };
      }).filter(function (choice) { return Number.isFinite(choice.distance); });
      choices.sort(function (a, b) { return a.score - b.score; });
      var first = choices[0];
      if (!first) return null;
      return {
        id: area.id, label: area.label || area.id, floor: area.floor,
        primaryEntry: first.entry.id,
        secondaryEntry: choices[1] ? choices[1].entry.id : null,
        distance: Math.round(first.distance), exposed: !!first.entry.exposed, lead: area.lead === true,
        // A published lead is worth a modest detour. Players can still choose the alternative.
        score: Math.round(first.score - (area.lead === true ? 40 : 0))
      };
    }).filter(Boolean).slice(0, 2);
  }

  function autoPlan(m, posture, loadout, deployed, directionId) {
    var tool = loadout.breachTool;
    var directions = rescueDirections(m, posture, loadout);
    var direction = directions.find(function (d) { return d.id === directionId; }) || directions.reduce(function (best, d) {
      return !best || d.score < best.score ? d : best;
    }, null);
    var primary = direction ? (m.entries || []).find(function (e) { return e.id === direction.primaryEntry; }) :
      chooseEntry(m, posture, tool, null);
    if (!primary && m.entries && m.entries.length) primary = m.entries[0];
    var secondary = null;
    var reasons = [];

    var canSupport = (deployed || []).length >= 3 && (m.entries || []).length >= 2;
    if (canSupport && posture !== 'stealth') {
      secondary = direction ? (m.entries || []).find(function (e) { return e.id === direction.secondaryEntry; }) :
        chooseEntry(m, posture, tool, primary ? primary.id : null);
      if (secondary && entryScore(m, secondary, posture, tool) < -100) secondary = null;
    }

    var formation = posture === 'assault' ? 'wedge' : (posture === 'stealth' ? 'file' : 'bounding');
    var timing = secondary ? (posture === 'assault' ? 'sync' : (posture === 'rescue' ? 'diversion' : 'main-first')) : 'wait';
    var sniper = !!(m.overwatch && m.overwatch.available) &&
      (posture !== 'assault' || !!(m.escape && m.escape.sniperBlock));
    var suppression = posture !== 'stealth' && (deployed || []).length >= 3 && (deployed || []).some(function (o) {
      return o.cls === 'gunner' || o.role === '机枪手';
    });
    var throwable = null;

    var throwType = posture === 'stealth'
      ? 'smoke'
      : ((loadout.throwables && loadout.throwables.emp) ? 'emp' : 'flash');
    var qty = (loadout.throwables && loadout.throwables[throwType]) || 0;
    if (qty > 0) {
      throwable = {
        type: throwType,
        count: Math.min(qty, posture === 'rescue' ? 2 : 1),
        depth: throwableDepthFor(m, throwType),
        timing: 'pre'
      };
    }

    if (primary) {
      if (direction) reasons.push('从 ' + primary.code + ' ' + primary.label + ' 前往简报疑似区域「' + direction.label + '」，沿途确认情况。');
      else if (posture === 'stealth') reasons.push('选择 ' + primary.code + ' ' + primary.label + '：避开正面射界，优先静音进入。');
      else if (posture === 'assault') reasons.push('选择 ' + primary.code + ' ' + primary.label + '：主入口距离威胁最近，适合快速压制。');
      else reasons.push('选择 ' + primary.code + ' ' + primary.label + '：更靠近人质/目标，便于建立保护面。');
    }
    if (secondary) reasons.push('支援组走 ' + secondary.code + ' ' + secondary.label + '：形成交叉射界并尝试切断退路。');
    else if (posture === 'stealth') reasons.push('不设支援入口：减少一次破门噪音，保持隐蔽。');
    reasons.push('队形：' + ({ file: '单列纵队', wedge: '双人并进', bounding: '交替掩护' }[formation]) + '；由小队按入口宽度自动展开。');
    reasons.push('破门工具：' + toolName(tool) + '；小队已按门体材质选择。');
    if (throwable) reasons.push('投掷物：' + throwableName(throwable.type) + ' ×' + throwable.count + '，由小队在进入前投掷。');
    if (sniper) reasons.push('观察手提供外部射界，优先压制暴露目标。');
    if (suppression) reasons.push('机枪手在门外建立短点压制，掩护第一波进入。');

    var proposal = {
      plan: {
        primaryEntry: primary ? primary.id : null,
        secondaryEntry: secondary ? secondary.id : null,
        formation: formation,
        sniper: sniper,
        suppression: suppression,
        throwable: throwable,
        timing: timing,
        posture: posture
      },
      reasons: reasons
    };
    if (direction) {
      proposal.plan.rescueObjective = true;
      proposal.plan.rescueDirection = direction.id;
      proposal.rescueDirections = directions;
    }
    return proposal;
  }

  function toolName(id) {
    for (var i = 0; i < ARSENAL.breachTools.length; i++) if (ARSENAL.breachTools[i].id === id) return ARSENAL.breachTools[i].name;
    return id;
  }

  function throwableName(id) {
    for (var i = 0; i < ARSENAL.throwables.length; i++) if (ARSENAL.throwables[i].id === id) return ARSENAL.throwables[i].name;
    return id;
  }

  /* 投掷物的合理落点由保护对象位置决定。
     否决后重新选择时必须复用同一规则，否则玩家点回原选项会得到不同方案。 */
  function throwableDepthFor(m, type) {
    if (m && m.rescueObjective === true) return 'near';
    var target = m && (m.hostage || m.hvt);
    if (!target) return 'near';
    if (type === 'emp') return target.depth;
    return target.depth === 'far' ? 'far' : 'near';
  }

  function throwableCountFor(loadout, plan, type) {
    var qty = (loadout.throwables && loadout.throwables[type]) || 0;
    var cap = plan && plan.posture === 'rescue' ? 2 : 1;
    return Math.min(qty, cap);
  }

  function applyEntryVeto(m, plan, loadout, entryId, posture) {
    var entry = null;
    (m.entries || []).forEach(function (e) { if (e.id === entryId) entry = e; });
    if (!entry || !compatible(entry, loadout.breachTool)) return false;
    var hadSecondary = !!plan.secondaryEntry;
    plan.primaryEntry = entryId;
    /* 界面承诺「否决入口会重新计算支援入口」：此处按新主入口重选，
       而不是仅在冲突时把它清空。 */
    if (hadSecondary && posture) {
      var alt = chooseEntry(m, posture, loadout.breachTool, entryId);
      plan.secondaryEntry = (alt && entryScore(m, alt, posture, loadout.breachTool) > -100) ? alt.id : null;
    } else if (plan.secondaryEntry === entryId) {
      plan.secondaryEntry = null;
    }
    if (plan.timing && plan.timing !== 'wait' && !plan.secondaryEntry) plan.timing = 'wait';
    return true;
  }

  /* 未配发的投掷物允许临时申请：自动配装不会主动带破片/催泪，
     但玩家应当能要求小队携带，否则简报里的破片风险永远不可达。
     预算已满时，允许退还一枚同类投掷物来腾出点数。 */
  function planThrowableIssue(m, loadout, type) {
    if (!m || !loadout) return null;
    var item = null;
    for (var i = 0; i < ARSENAL.throwables.length; i++) {
      if (ARSENAL.throwables[i].id === type) item = ARSENAL.throwables[i];
    }
    if (!item) return null;
    var budget = typeof m.budget === 'number' ? m.budget : 9;
    var base = costOf(loadout);
    if (base + item.cost <= budget) return { item: item, replaced: null, count: 0 };
    var order = ['flash', 'smoke', 'teargas', 'emp'];
    for (var j = 0; j < order.length; j++) {
      var q = (loadout.throwables && loadout.throwables[order[j]]) || 0;
      if (q > 0 && base - throwCost(order[j]) + item.cost <= budget) {
        return { item: item, replaced: order[j], count: 1 };
      }
    }
    return null;
  }

  function canIssueThrowable(m, loadout, type) {
    return !!planThrowableIssue(m, loadout, type);
  }

  function returnIssuedThrowables(loadout, keep) {
    if (!loadout || !loadout.issued) return;
    Object.keys(loadout.issued).forEach(function (k) {
      if (k === keep) return;
      var rec = loadout.issued[k];
      if (loadout.throwables) delete loadout.throwables[k];
      /* 恢复为腾预算而退还的投掷物 */
      if (rec && rec.replaced && rec.count) {
        if (!loadout.throwables) loadout.throwables = {};
        loadout.throwables[rec.replaced] = (loadout.throwables[rec.replaced] || 0) + rec.count;
      }
      delete loadout.issued[k];
    });
  }

  function applyThrowableVeto(plan, loadout, type, mission) {
    if (!type) {
      returnIssuedThrowables(loadout, null);
      plan.throwable = null;
      return true;
    }
    returnIssuedThrowables(loadout, type);
    var qty = (loadout.throwables && loadout.throwables[type]) || 0;
    if (qty <= 0) {
      var issue = planThrowableIssue(mission, loadout, type);
      if (!issue) return false;
      if (issue.replaced) {
        loadout.throwables[issue.replaced] = Math.max(0, (loadout.throwables[issue.replaced] || 0) - issue.count);
        if (!loadout.throwables[issue.replaced]) delete loadout.throwables[issue.replaced];
      }
      if (!loadout.throwables) loadout.throwables = {};
      loadout.throwables[type] = 1;
      loadout.issued = loadout.issued || {};
      loadout.issued[type] = { replaced: issue.replaced, count: issue.count };
      qty = 1;
    }
    plan.throwable = {
      type: type,
      count: throwableCountFor(loadout, plan, type),
      depth: throwableDepthFor(mission, type),
      timing: 'pre'
    };
    return true;
  }

  function lootWeight(sp, tier) {
    if (tier >= 3) return sp.rarity === 3 ? 3.2 : (sp.rarity === 2 ? 2.2 : 1);
    if (tier >= 2) return sp.rarity === 3 ? 2 : (sp.rarity === 2 ? 2.6 : 1.4);
    return sp.rarity === 3 ? 0.7 : (sp.rarity === 2 ? 1.8 : 3);
  }

  function makeLootChoices(run, meta, tier) {
    var rng = mulberry32(hashString(String(run.seed) + '|loot|' + (run.layer || 0) + '|' + Date.now()));
    var owned = {};
    Object.keys(run.squad || {}).forEach(function (opId) {
      var st = run.squad[opId];
      if (st && st.special) owned[st.special] = true;
    });
    (run.inventory || []).forEach(function (id) { owned[id] = true; });
    /* v3.15.0：旧版在「未拥有不足 3 件」时直接回退到全量池，
       于是后期三选一里会出现已经装在队员身上的东西，
       而 pickLoot 会把它重复写进军械库——看起来像白送，实际什么都没给。
       现在：未拥有 ≥3 时只从未拥有里抽；不足 3 件时把已拥有作为补充，
       并在权重上压到 0.3，保证「没见过的东西」永远优先露出。
       重复件在 pickLoot 里折算情报点，不再产生第二个副本。 */
    var unowned = SPECIALS.filter(function (s) { return !s.permanent && !owned[s.id]; });
    var ownedList = SPECIALS.filter(function (s) { return !s.permanent && owned[s.id]; });
    var poolAll = unowned.length >= 3 ? unowned : unowned.concat(ownedList);
    var unlocked = poolAll.filter(function (s) { return meta.blueprints.indexOf(s.id) >= 0; });
    var locked = poolAll.filter(function (s) { return meta.blueprints.indexOf(s.id) < 0; });
    var chosen = [];
    var taken = {};

    function weightOf(s) {
      var w = lootWeight(s, tier);
      if (owned[s.id]) w *= 0.3;
      if (meta.blueprints.indexOf(s.id) < 0) w *= 1.15;
      return w;
    }

    function weightedPick(pool) {
      var weights = pool.map(weightOf);
      var total = 0, i;
      for (i = 0; i < pool.length; i++) total += weights[i];
      var r = rng() * total;
      for (i = 0; i < pool.length; i++) {
        r -= weights[i];
        if (r <= 0) return pool[i];
      }
      return pool[pool.length - 1];
    }

    /* 池子见底时（只剩 1~2 件没拥有），把未拥有的全部摆出来。
       这三选一的本意是「给玩家三个机会」，不是「三个随机结果」——
       越到后期，见到新东西比见到稀有度更重要。 */
    if (unowned.length && unowned.length < 3) {
      var forcePool = unowned.slice();
      while (forcePool.length && chosen.length < 3) {
        var forced = weightedPick(forcePool);
        chosen.push(forced);
        taken[forced.id] = true;
        forcePool = forcePool.filter(function (s) { return s.id !== forced.id; });
      }
    }

    if (unlocked.length) {
      var uPool = unlocked.filter(function (s) { return !taken[s.id]; });
      if (uPool.length) {
        var first = weightedPick(uPool);
        chosen.push(first);
        taken[first.id] = true;
      }
    }

    var guard = 0;
    while (chosen.length < 3 && guard++ < 30) {
      var preferLocked = locked.length && (chosen.length === 1 || rng() < 0.45);
      var pool = (preferLocked ? locked : poolAll).filter(function (s) { return !taken[s.id]; });
      if (!pool.length) pool = poolAll.filter(function (s) { return !taken[s.id]; });
      if (!pool.length) break;
      var item = weightedPick(pool);
      chosen.push(item);
      taken[item.id] = true;
    }

    return chosen.map(function (s) { return s.id; });
  }

  function pickLoot(run, meta, itemId) {
    if (!run.pendingLoot) return null;
    var sp = specialById(itemId);
    if (!sp || sp.permanent) return null;
    var idx = run.pendingLoot.choices.indexOf(itemId);
    if (idx < 0) return null;
    run.pendingLoot = null;
    /* 已拥有 → 折算情报点。重复件不写第二份进军械库，
       否则「军械库件数」会超过图鉴总件数，档案页读数自相矛盾。 */
    if (Array.isArray(meta.armory) && meta.armory.indexOf(itemId) >= 0) {
      var gain = 3;
      meta.intel = (meta.intel || 0) + gain;
      return { sp: sp, duplicate: true, intel: gain };
    }
    unlockBlueprint(meta, itemId);
    if (!Array.isArray(meta.armory)) meta.armory = [];
    if (meta.armory.indexOf(itemId) < 0) meta.armory.push(itemId);
    if (run.inventory.indexOf(itemId) < 0) run.inventory.push(itemId);
    return { sp: sp, duplicate: false, intel: 0 };
  }

  function assignSpecial(run, opId, itemId) {
    var st = run.squad && run.squad[opId];
    if (!st) return false;
    var invIdx = run.inventory.indexOf(itemId);
    if (invIdx < 0) return false;
    run.inventory.splice(invIdx, 1);
    if (st.special) run.inventory.push(st.special);
    st.special = itemId;
    return true;
  }

  function unequipSpecial(run, opId) {
    var st = run.squad && run.squad[opId];
    if (!st || !st.special) return false;
    run.inventory.push(st.special);
    st.special = null;
    return true;
  }

  function firstAvailableForItem(run, itemId) {
    var ids = Object.keys(run.squad || {});
    for (var i = 0; i < ids.length; i++) {
      var st = run.squad[ids[i]];
      if (st && st.status === 'ok' && !st.special) return ids[i];
    }
    return null;
  }

  /* ---------- 荣誉榜 ----------
     v3.5.2：阵亡者在结算时会被移出角色池，数据随角色一起消失，事后无从追溯。
     这里在移除前留一条记录，但只留姓名与死因——榜上记的是人，不是属性面板。 */
  function honorCauseText(o) {
    var by = o.downBy ? String(o.downBy).slice(0, 20) : '';
    if (o.casualtyLost) return by ? '被 ' + by + ' 击倒，未能救回或撤出' : '倒地后未能救回或撤出';
    if (o.downCause === 'blast') {
      return by ? '被 ' + by + ' 的自爆冲击掀翻，失血过多' : '被自爆冲击掀翻，失血过多';
    }
    if (o.downCause === 'gunfire') {
      return by ? '被 ' + by + ' 击倒，失血过多' : '交火中弹倒地，失血过多';
    }
    /* 老存档或未知路径：只能确认「没救回来」这一层 */
    return by ? '被 ' + by + ' 击倒，失血过多' : '失血过多，未能救回';
  }

  function recordHonor(meta, o, char) {
    if (!Array.isArray(meta.honorRoll)) meta.honorRoll = [];
    var name = (char && char.name) || o.name || o.callsign || '无名';
    var code = (char && char.codename) || o.callsign || '';
    meta.honorRoll.unshift({
      name: String(name).slice(0, 12),
      codename: String(code).slice(0, 12),
      role: (char && char.role) || o.role || '',
      cause: honorCauseText(o),
      by: o.downBy ? String(o.downBy).slice(0, 20) : '',
      floor: typeof o.downFloor === 'number' ? o.downFloor : null,
      at: Date.now()
    });
    /* 上限 120 条：一年打下来也就几百局，够看且不会把存档撑大 */
    if (meta.honorRoll.length > 120) meta.honorRoll.length = 120;
  }

  /* ---------- 战后休养（v3.15.0） ----------
     旧伤与污染以前只有累积、没有任何恢复途径：唯一的「清创 / 净化」
     在补给点 resolveSupport() 里，而 v3.0 起主流程是单场行动，
     根本走不到那条分支。结果就是角色只会越打越废，最后无法使用。
     现在每场行动结束全员休养：旧伤 −1、污染 −10。
     连未出击与停职者也一起算——否则停职者永远没有行动可打，
     也就永远等不到恢复，形成死锁。
     数值口径：本局重伤 +3 → 净 +2；轻伤 +1 → 净 0；
     活性级装备（8~10 污染/场）刚好打平，只有溃散级才会真正累积。 */
  function restAfterAction(meta, run, notes) {
    var healed = 0, purged = 0, returned = 0;
    (meta.characters || []).forEach(function (c) {
      if (!c) return;
      var bi = clamp(Math.round(c.injury || 0), 0, 6);
      var bp = clamp(Math.round(c.pollution || 0), 0, 100);
      c.injury = Math.max(0, bi - 1);
      c.pollution = Math.max(0, bp - 10);
      if (c.injury < bi) healed++;
      if (c.pollution < bp) purged++;
      if (c.status === 'wia' && c.pollution < 100) {
        c.status = 'ok';
        returned++;
      }
      var st = run && run.squad ? run.squad[c.id] : null;
      if (!st) return;
      st.injury = c.injury;
      st.pollution = c.pollution;
      /* downed 只在本局内有效；结算完必须归位，否则下一局被当成伤员 */
      if (st.status !== 'kia') st.status = (c.status === 'wia') ? 'wia' : 'ok';
    });
    if (healed) notes.push('战后休养：旧伤 −1（' + healed + ' 人）。');
    if (purged) notes.push('战后净化：污染 −10（' + purged + ' 人）。');
    if (returned) notes.push('休养结束：' + returned + ' 名停职队员归队。');
  }

  function voluntaryRetreat(events) {
    var retreat = false;
    return events.some(function (e) {
      if (e.kind === 'cmd' && e.what === 'retreat') retreat = e.value === true;
      if (e.kind === 'cmd' && e.what === 'autoRetreat') retreat = true;
      return e.kind === 'retreatDone';
    }) || retreat;
  }

  function careerProgress(sim, retreat) {
    var stats = sim.stats || {};
    if (retreat) return '';
    if (stats.contained > 0) return '完成封存';
    if (stats.hvt === 'captured') return '已抓捕目标';

    // 引擎以 safe 表示人质存活。还需小队抵达人质身边，且控制周围和看护。
    var field = sim.state || {};
    var host = field.hostage;
    if (!host || host.status !== 'safe') return '';
    function nearby(entity, radius) {
      var dx = entity.x - host.x, dy = entity.y - host.y;
      return entity.floor === host.floor && dx * dx + dy * dy <= radius * radius;
    }
    var reached = (field.operators || []).some(function (o) {
      return o.status === 'ok' && !o.outside && nearby(o, 6);
    });
    var threatened = (field.enemies || []).some(function (e) {
      return e.status === 'active' && (e.behavior === 'guard' || nearby(e, 10));
    });
    return reached && !threatened ? '已控制人质区域' : '';
  }

  function updateCareer(meta, run, node, sim, deployed, qualifies, notes) {
    var mission = sim.mission || run.mission || {};
    var action = (String(run.id) + ' / ' + String(node.id)).slice(0, 96);
    var title = String(mission.op || node.title || mission.name || node.missionId || node.id).slice(0, 60);
    var evidence = Object.create(null);
    (sim.events || []).forEach(function (event) {
      if (!deployed[event.opId] || !CAREER_TRAITS.some(function (def) { return def.id === event.kind; })) return;
      if (event.kind === 'revive' && (event.victimId === event.opId || !deployed[event.victimId])) return;
      var events = evidence[event.opId] || (evidence[event.opId] = Object.create(null));
      if (!events[event.kind]) events[event.kind] = event;
    });
    meta.characters.forEach(function (c) {
      if (isSupportChar(c) || c.status === 'kia') return;
      var trauma = CAREER_TRAITS[2];
      if (!deployed[c.id]) {
        if (qualifies && careerActive(c, trauma)) {
          var track = c.career.downed;
          if (track.rests.indexOf(action) >= 0) return;
          track.rests.push(action);
          notes.push(c.codename + (track.rests.length === CAREER_REST ? ' 完成轮休，解除「受创迟疑」。' :
            ' 轮休进度 ' + track.rests.length + '/' + CAREER_REST + '。'));
        }
        return;
      }
      var events = evidence[c.id];
      if (!events) return;
      c.career = c.career || {};
      CAREER_TRAITS.forEach(function (def) {
        var event = events[def.id];
        if (!event || (def.id !== 'downed' && !qualifies)) return;
        var track = c.career[def.id];
        if (track && track.sources.some(function (entry) { return entry.action === action; })) return;
        if (track && track.sources.length >= def.threshold) {
          if (def.id !== 'downed' || careerActive(c, def)) return;
          track = null; // 已恢复的负面特长从新的两场倒地开始累计。
        }
        if (!track) track = c.career[def.id] = { sources: [] };
        var target = event.short || event.label || event.victimCallsign || event.source || '';
        track.sources.push({ action: action, title: title,
          target: String(target).slice(0, 32), time: Math.max(0, Math.min(86400, Math.floor(Number(event.t) || 0))) });
        if (def.id === 'downed') track.rests = [];
        if (track.sources.length === def.threshold) {
          notes.push(c.codename + ' 形成特长「' + def.name + '」。' +
            (def.id === 'downed' ? '轮休两场有效行动可恢复。' : ''));
        }
      });
    });
  }

  function applyMissionResult(run, node, sim, meta) {
    if (!node || run.records[node.id]) return run.records[node.id] || null;
    meta = meta || defaultMeta();
    /* 结算入口可能收到未归一化的 meta，先补齐关键字段避免读数崩溃 */
    if (!Array.isArray(meta.characters)) meta.characters = [];
    if (!Array.isArray(meta.squadIds)) meta.squadIds = [];
    if (!Array.isArray(meta.armory)) meta.armory = [];
    if (!Array.isArray(meta.blueprints)) meta.blueprints = ['quietBell', 'coldPlate'];
    if (!Array.isArray(meta.recruitOffers)) meta.recruitOffers = [];
    if (typeof meta.intel !== 'number' || !isFinite(meta.intel)) meta.intel = 0;
    if (typeof meta.runs !== 'number' || !isFinite(meta.runs)) meta.runs = 0;
    if (typeof meta.wins !== 'number' || !isFinite(meta.wins)) meta.wins = 0;
    if (typeof meta.bestLayer !== 'number' || !isFinite(meta.bestLayer)) meta.bestLayer = 0;
    var stats = sim.stats || {};
    var success = !!stats.success;
    var costs = stats.specialCosts || { pollution: {}, injury: {}, backlash: 0 };
    var diff = difficultyById(run.difficulty);

    node.status = success ? 'success' : 'failed';
    node.completed = true;
    node.grade = stats.grade || (success ? 'B' : 'F');
    run.path.push(node.id);

    var notes = [];
    var wounded = [];
    var deployed = Object.create(null);
    (stats.operatorStates || []).forEach(function (o) {
      var opId = o.id;
      if (!opId) {
        Object.keys(run.callsigns || {}).forEach(function (id) {
          if (run.callsigns[id] === o.callsign) opId = id;
        });
      }
      var st = run.squad[opId];
      if (!st || deployed[opId]) return;
      deployed[opId] = true;
      var char = findMetaCharacter(meta, opId);
      if (o.status === 'kia') {
        st.status = 'kia';
        var hadSpecial = !!st.special;
        var recovered = false;
        if (st.special) {
          recovered = st.special === ECHO.itemId || Math.random() < diff.recovery;
          if (recovered) {
            run.inventory.push(st.special);
            if (Array.isArray(meta.armory) && meta.armory.indexOf(st.special) < 0) {
              meta.armory.push(st.special);
            }
          } else {
            removeArmoryItem(meta, st.special);
          }
          st.special = null;
        }
        /* 移出角色池之前先落榜，否则姓名与死因随角色一起丢掉 */
        recordHonor(meta, o, char);
        if (char) {
          var ci = meta.characters.indexOf(char);
          if (ci >= 0) meta.characters.splice(ci, 1);
          if (Array.isArray(meta.squadIds)) {
            var si = meta.squadIds.indexOf(opId);
            if (si >= 0) meta.squadIds.splice(si, 1);
          }
        }
        notes.push(o.callsign + ' 确认阵亡（' + honorCauseText(o) + '），永久移出角色池' +
          (hadSpecial ? (recovered ? '；异常装备已回收至库存。' : '；异常装备遗失。') : '。'));
      } else {
        /* 旧伤通常按剩余血量累积，拖出现场的伤员按重创结算。 */
        var hpRatio = o.hpMax ? (o.hp || 0) / o.hpMax : 1;
        var penalty = 0;
        if (o.casualtyEvacuated || o.status === 'downed') penalty = 3;
        else if (hpRatio < 0.35) penalty = 2;
        else if (hpRatio < 0.65) penalty = 1;
        if (penalty) {
          penalty = Math.max(1, Math.round(penalty * (diff.woundMul || 1)));
          st.injury = clamp(st.injury + penalty, 0, 6);
          if (char) char.injury = st.injury;
          wounded.push({ operative: o, state: st, character: char });
        }
      }
    });

    Object.keys(costs.pollution || {}).forEach(function (opId) {
      var st = run.squad[opId];
      if (!st || st.status === 'kia') return;
      st.pollution = clamp(st.pollution + (costs.pollution[opId] || 0), 0, 100);
      if (st.pollution >= 100) {
        st.status = 'wia';
        notes.push((run.callsigns[opId] || opId) + ' 污染读数失控，暂时失去部署资格。');
      }
      var c = findMetaCharacter(meta, opId);
      if (c) { c.pollution = st.pollution; c.status = st.status; }
    });
    Object.keys(costs.injury || {}).forEach(function (opId) {
      var st = run.squad[opId];
      if (!st || st.status === 'kia') return;
      st.injury = clamp(st.injury + (costs.injury[opId] || 0), 0, 6);
      var c = findMetaCharacter(meta, opId);
      if (c) { c.injury = st.injury; c.status = st.status; }
    });
    if (costs.backlash) {
      var backlash = Math.max(1, Math.round(costs.backlash * (diff.backlash || 1)));
      run.alert = clamp(run.alert + backlash, 0, 5);
      notes.push('收容反噬：区域警戒 +' + backlash + '。');
    }

    /* 先结算本局代价和休养，再根据休养后的累计旧伤计算下局生命上限。 */
    restAfterAction(meta, run, notes);
    wounded.forEach(function (entry) {
      var o = entry.operative;
      var injury = entry.state.injury;
      var deduction = entry.character
        ? DATA.operatorMaxHp(entry.character, 0) - DATA.operatorMaxHp(entry.character, injury)
        : null;
      notes.push(o.callsign + (o.casualtyEvacuated ? ' 重伤撤出，' : ' ') + '本局失血 ' + (o.hpLost || 0) + ' 点；结算后旧伤 ' + injury + '/6' +
        (deduction === null ? '' : '（下局上限扣减 ' + deduction + ' 点）') + '。');
    });

    var retreat = voluntaryRetreat(sim.events || []);
    var progress = success ? '' : careerProgress(sim, retreat);
    updateCareer(meta, run, node, sim, deployed, !retreat && (success || !!progress), notes);
    var xpGain = CHARS.xpForMission(node.tier, success, !!progress, diff.xp);
    var xpNotes = [];
    var xpSeen = Object.create(null);
    (stats.operatorStates || []).forEach(function (o) {
      var opId = o.id;
      if (!opId) {
        Object.keys(run.callsigns || {}).forEach(function (id) {
          if (run.callsigns[id] === o.callsign) opId = id;
        });
      }
      if (!opId || xpSeen[opId] || o.status === 'kia' || !run.squad[opId]) return;
      var c = findMetaCharacter(meta, opId);
      if (!c || isSupportChar(c)) return;
      xpSeen[opId] = true;
      c.missions = (c.missions || 0) + 1;
      var res = CHARS.grantXp(c, xpGain);
      if (res.gained) {
        xpNotes.push(c.codename + ' +' + res.gained + ' XP' +
          (res.levels ? '（升至 Lv.' + res.level + '）' : ''));
      }
    });
    if (xpNotes.length) notes.push((progress ? progress + ' · ' : '') + '专业成长：' + xpNotes.join('、') + '。');
    else if (!success && !xpGain) notes.push('本局无经验。失败局须完成有效目标进展，主动撤离不发放经验。');

    /* 狙击支援战后表现（步骤 4）：歼敌 ×0.5 + 目标达成 +2 + BOSS +3。
       记入角色累计战绩（狙击手不受伤/无污染，只涨熟练与表现分）。 */
    var snStats = stats.sniper || null;
    var sniperChar = sniperOf(meta);
    if (snStats && sniperChar) {
      var snScore = (snStats.kills || 0) * 0.5 + (success ? 2 : 0) + (snStats.bossDown ? 3 : 0);
      snScore = Math.round(snScore * 10) / 10;
      run.sniperPerformance = {
        kills: snStats.kills || 0,
        shots: snStats.shots || 0,
        pins: snStats.pins || 0,
        bossDown: !!snStats.bossDown,
        score: snScore
      };
      sniperChar.snipes = (sniperChar.snipes || 0) + (snStats.kills || 0);
      sniperChar.sniperScore = Math.round(((sniperChar.sniperScore || 0) + snScore) * 10) / 10;
      if (snStats.bossDown) sniperChar.sniperBoss = (sniperChar.sniperBoss || 0) + 1;
      notes.push('狙击支援：' + (sniperChar.codename || '狙击手') + ' 本局 ' +
        (snStats.shots || 0) + ' 发 ' + (snStats.kills || 0) + ' 杀' +
        (snStats.bossDown ? '（含 BOSS）' : '') + '，表现分 +' + snScore + '。');
    } else if (snStats && snStats.shots) {
      run.sniperPerformance = {
        kills: snStats.kills || 0, shots: snStats.shots || 0,
        pins: snStats.pins || 0, bossDown: !!snStats.bossDown, score: 0
      };
    }

    if (isBattleKind(node.kind)) {
      var grants = CHARS.makeRecruitBatches(meta, 2);
      meta.recruitOffers = (meta.recruitOffers || []).concat(grants);
      notes.push('基地招募批次 +2（待处理 ' + meta.recruitOffers.length + ' 批）。');
    }
    if (meta.characters.length >= 4) meta.emergencyUsed = false;

    var reward = success ? (2 + (stats.grade === 'S' || stats.grade === 'A' ? 1 : 0)) : 0;
    /* 收容战果（v3.6.0）：活捉比打死值钱。
       1 个样本折算 3 点情报，另计 meta.samples 供档案页展示。 */
    var containedN = Math.max(0, Math.round(stats.contained || 0));
    var samples = Math.max(0, Math.round(stats.samples != null ? stats.samples : containedN));
    if (samples) {
      meta.samples = (meta.samples || 0) + samples;
      reward += samples * 3;
      notes.push('现场收容 ' + containedN + ' 具 · 样本 ' + samples + ' 份（情报点 +' + (samples * 3) + '）。');
    }
    var echoEvent = (sim.events || []).filter(function (event) {
      return event.kind === 'contain' && event.anomalyId === ECHO.id && deployed[event.opId];
    })[0];
    if (echoEvent && !meta.echoCapture) {
      if (success) {
        var captureOp = findMetaCharacter(meta, echoEvent.opId);
        meta.echoCapture = normalizeEchoCapture({
          action: String(node.id), title: node.title || (sim.mission && sim.mission.op),
          floor: echoEvent.floor, time: echoEvent.t,
          operator: captureOp ? captureOp.codename : echoEvent.callsign
        });
        unlockBlueprint(meta, ECHO.itemId);
        if (meta.armory.indexOf(ECHO.itemId) < 0) meta.armory.push(ECHO.itemId);
        if (run.inventory.indexOf(ECHO.itemId) < 0) run.inventory.push(ECHO.itemId);
        notes.push('回声壳封存并完成主目标：档案已登记，稳相夹永久开放配发。');
      } else {
        notes.push('回声壳已封存。主目标未达成，需在同一场行动中封存并获胜，才能登记档案和配发稳相夹。');
      }
    }
    /* 首次收容某类收容体 → 直接解锁对应收容物的蓝图 */
    (stats.containedKinds || []).forEach(function (ck) {
      if (!ck || !ck.blueprintId || !SPECIAL_BY_ID[ck.blueprintId] || SPECIAL_BY_ID[ck.blueprintId].permanent) return;
      if (Array.isArray(meta.blueprints) && meta.blueprints.indexOf(ck.blueprintId) >= 0) return;
      unlockBlueprint(meta, ck.blueprintId);
      notes.push('首次收容' + (ck.label || '该类收容体') + '：解析出《' +
        SPECIAL_BY_ID[ck.blueprintId].name + '》收容蓝图。');
    });
    /* 携带场次：只要带着出场就算，不管有没有触发效果 */
    Object.keys(run.squad || {}).forEach(function (opId) {
      var st = run.squad[opId];
      if (!st || !st.special || !SPECIAL_BY_ID[st.special]) return;
      meta.specialUse[st.special] = (meta.specialUse[st.special] || 0) + 1;
    });
    meta.intel += reward;
    meta.bestLayer = Math.max(meta.bestLayer || 0, node.layer + 1);
    if (!success) {
      run.alert = clamp(run.alert + 1, 0, 5);
      notes.push('任务未达成：小队撤离，无情报收益，区域警戒 +1。');
    }

    run.records[node.id] = {
      nodeId: node.id,
      nodeType: node.kind,
      missionId: node.missionId,
      difficulty: diff.id,
      status: node.status,
      grade: node.grade,
      stats: stats,
      planSummary: sim.planSummary || [],
      at: Date.now(),
      rewards: { intel: reward },
      notes: notes
    };

    if (success && (node.kind === 'battle' || node.kind === 'elite' || node.kind === 'boss')) {
      run.pendingLoot = {
        nodeId: node.id,
        tier: node.lootTier || node.tier || 1,
        choices: makeLootChoices(run, meta, node.lootTier || node.tier || 1)
      };
    }

    var alive = Object.keys(run.squad).filter(function (id) {
      return run.squad[id] && run.squad[id].status !== 'kia';
    }).length;
    if (alive <= 0) {
      run.status = 'lost';
      run.result = { reason: '全队阵亡，收容失败。', layer: node.layer + 1, success: false };
    } else if (node.kind === 'boss') {
      if (success) {
        run.status = 'won';
        run.result = { reason: '裂隙核心已被控制，异常管理部重新接管现场。', layer: 6, success: true };
        meta.wins += 1;
      } else {
        run.status = 'lost';
        run.result = { reason: '核心收容失败，裂隙扩张，行动终止。', layer: 6, success: false };
      }
    }

    /* v3.0 单场行动结算：一场战斗即一次行动，结束即收尾（决策 #1） */
    if (run.single) {
      var depth = (run.mission && run.mission.floors) ? run.mission.floors.length : 1;
      meta.bestLayer = Math.max(meta.bestLayer || 0, depth);
      if (success && alive > 0) {
        run.status = 'won';
        run.result = {
          reason: '收容目标达成，现场重新交由异常管理部控制。',
          layer: depth,
          success: true
        };
        meta.wins += 1;
      } else {
        run.status = 'lost';
        run.result = {
          reason: alive <= 0 ? '全队阵亡，收容失败。' : (stats.reason || '行动未达成预定目标。'),
          layer: depth,
          success: false
        };
      }
      run.alert = clamp(run.alert - (success ? 1 : 0), 0, 5);
      return run.records[node.id];
    }

    run.layer = Math.max(run.layer, node.layer + 1);
    run.alert = clamp(run.alert - (success ? 1 : 0), 0, 5);
    return run.records[node.id];
  }

  function resolveSupport(run, node, choice, meta) {
    if (!node || node.completed) return null;
    var diff = difficultyById(run.difficulty);
    var text = '';
    if (node.kind === 'supply') {
      if (choice === 'intel') {
        var intelGain = Math.max(1, Math.floor(2 * diff.supply));
        meta.intel += intelGain;
        text = '从补给箱中回收情报芯片。情报点 +' + intelGain + '。';
      } else if (choice === 'purify') {
        var target = bestOperator(run, 'pollution');
        if (target) {
          var purify = Math.max(5, Math.round(30 * diff.supply));
          run.squad[target.id].pollution = clamp(run.squad[target.id].pollution - purify, 0, 100);
          if (run.squad[target.id].pollution < 100 && run.squad[target.id].status === 'wia') {
            run.squad[target.id].status = 'ok';
          }
          text = callsignOf(run, target) + ' 接受了污染净化，污染 -' + purify + '。';
        } else text = '没有需要净化的队员。';
      } else {
        var hurt = bestOperator(run, 'injury');
        if (hurt) {
          run.squad[hurt.id].injury = clamp(run.squad[hurt.id].injury - 2, 0, 6);
          text = callsignOf(run, hurt) + ' 接受了清创与输血，起始血量 +2（旧伤 ' +
            run.squad[hurt.id].injury + '/6）。';
        } else text = '没有需要处理的旧伤。';
      }
    } else {
      var ev = eventFor(node);
      var option = null;
      ev.options.forEach(function (o) { if (o.id === choice) option = o; });
      var def = null;
      eventById(ev.id).options.forEach(function (o) { if (o.id === choice) def = o; });
      if (def && def.apply) {
        text = def.apply(run, meta) || '节点已完成。';
      } else if (option) {
        text = '小队执行了「' + option.name + '」。';
      } else {
        text = '小队绕行，未接触异常源。';
      }
    }

    node.status = 'success';
    node.completed = true;
    node.resultText = text;
    run.path.push(node.id);
    run.layer = Math.max(run.layer, node.layer + 1);
    run.records[node.id] = { nodeId: node.id, nodeType: node.kind, status: 'success', resultText: text, at: Date.now() };
    meta.bestLayer = Math.max(meta.bestLayer || 0, node.layer + 1);
    Object.keys(run.squad || {}).forEach(function (opId) {
      syncCharacterState(run, meta, opId);
    });
    return text;
  }

  function findMetaCharacter(meta, id) {
    if (!meta || !CHARS.findCharacter) return null;
    return CHARS.findCharacter(meta, id);
  }

  /* 支援职业（狙击手）不进 4 人出击编成，走独立槽 meta.sniperId */
  function isSupportChar(c) {
    if (!c || !CHARS.classById) return false;
    return !!CHARS.classById(c.cls).support;
  }

  /* 当前狙击手（4+1 槽位，步骤 4）：未招募时返回 null */
  function sniperOf(meta) {
    if (!meta || !meta.sniperId) return null;
    var c = findMetaCharacter(meta, meta.sniperId);
    if (!c || !isSupportChar(c)) return null;
    return c;
  }

  /* 指派 / 卸下狙击手（null 卸下） */
  function setSniper(meta, charId) {
    if (!meta) return null;
    if (charId == null) {
      meta.sniperId = null;
      return null;
    }
    var c = findMetaCharacter(meta, charId);
    if (!c || !isSupportChar(c)) return null;
    meta.sniperId = c.id;
    return c;
  }

  function syncCharacterState(run, meta, opId) {
    var st = run && run.squad ? run.squad[opId] : null;
    var c = findMetaCharacter(meta, opId);
    if (!st || !c) return;
    c.injury = st.injury;
    c.pollution = st.pollution;
    c.status = st.status;
  }

  function isBattleKind(kind) {
    return kind === 'battle' || kind === 'elite' || kind === 'boss';
  }

  function bestOperator(run, key) {
    var best = null, bestV = 0;
    Object.keys(run.squad || {}).forEach(function (id) {
      var st = run.squad[id];
      if (!st || st.status === 'kia') return;
      if ((st[key] || 0) > bestV) {
        best = { id: id, callsign: callsignOf(run, { id: id }) };
        bestV = st[key];
      }
    });
    return best;
  }

  function randomOperative(run) {
    var alive = Object.keys(run.squad || {}).filter(function (id) {
      var st = run.squad[id];
      return st && st.status !== 'kia';
    }).map(function (id) {
      return { id: id, callsign: callsignOf(run, { id: id }) };
    });
    if (!alive.length) return null;
    return alive[Math.floor(Math.random() * alive.length)];
  }

  function startInitialRecruitment(meta) {
    if (!meta) return 0;
    if (!Array.isArray(meta.recruitOffers)) meta.recruitOffers = [];
    if (!Array.isArray(meta.characters)) meta.characters = [];
    if (meta.characters.length >= 4) {
      meta.initialRecruitDone = true;
      meta.recruitOffers = meta.recruitOffers.filter(function (b) { return b.tag !== 'initial'; });
      return 0;
    }
    if (meta.initialRecruitDone) return 0;
    var has = meta.recruitOffers.some(function (b) { return b.tag === 'initial'; });
    if (!has) meta.recruitOffers = meta.recruitOffers.concat(CHARS.makeInitialBatches(meta));
    return meta.recruitOffers.filter(function (b) { return b.tag === 'initial'; }).length;
  }

  function initialRecruitPending(meta) {
    if (!meta || !Array.isArray(meta.recruitOffers)) return 0;
    return meta.recruitOffers.filter(function (b) { return b.tag === 'initial'; }).length;
  }

  function ensureEmergencyOffer(meta) {
    if (!meta) return null;
    if (!Array.isArray(meta.characters)) meta.characters = [];
    if (!meta.initialRecruitDone) return null;
    if (meta.characters.length >= 4) {
      meta.emergencyUsed = false;
      return null;
    }
    if (meta.emergencyUsed) return null;
    var pending = (meta.recruitOffers || []).filter(function (b) { return b.tag === 'emergency'; });
    if (pending.length) return pending[0];
    var batch = CHARS.makeEmergencyBatch(meta, meta.squadIds);
    meta.recruitOffers = (meta.recruitOffers || []).concat([batch]);
    meta.emergencyUsed = true;
    return batch;
  }

  function claimRecruit(meta, batchId, candidateId) {
    if (!meta || !Array.isArray(meta.recruitOffers)) return null;
    var bi = -1;
    for (var i = 0; i < meta.recruitOffers.length; i++) {
      if (meta.recruitOffers[i].id === batchId) { bi = i; break; }
    }
    if (bi < 0) return null;
    var batch = meta.recruitOffers[bi];
    var candidate = null;
    for (var j = 0; j < batch.candidates.length; j++) {
      if (batch.candidates[j].id === candidateId) { candidate = batch.candidates[j]; break; }
    }
    if (!candidate) return null;
    /* 每批只能招募 1 人，选走后整批关闭 */
    meta.recruitOffers.splice(bi, 1);
    candidate.status = 'ok';
    candidate.injury = 0;
    candidate.pollution = 0;
    if (!Array.isArray(meta.characters)) meta.characters = [];
    if (!CHARS.findCharacter(meta, candidate.id)) meta.characters.push(candidate);
    if (candidate.eliteId) {
      if (!Array.isArray(meta.recruitedElites)) meta.recruitedElites = [];
      if (meta.recruitedElites.indexOf(candidate.eliteId) < 0) {
        meta.recruitedElites.push(candidate.eliteId);
      }
    }
    if (!Array.isArray(meta.squadIds)) meta.squadIds = [];
    if (isSupportChar(candidate)) {
      /* 狙击手独立槽（4+1）：空槽自动挂载，已占槽则不覆盖 */
      if (!meta.sniperId) meta.sniperId = candidate.id;
    } else if (meta.squadIds.length < 4 && meta.squadIds.indexOf(candidate.id) < 0) {
      meta.squadIds.push(candidate.id);
    }
    if (batch.tag === 'initial' && !initialRecruitPending(meta)) meta.initialRecruitDone = true;
    if (meta.characters.length >= 4) meta.emergencyUsed = false;
    return candidate;
  }

  function skipRecruitBatch(meta, batchId) {
    if (!meta || !Array.isArray(meta.recruitOffers)) return false;
    for (var i = 0; i < meta.recruitOffers.length; i++) {
      if (meta.recruitOffers[i].id !== batchId) continue;
      if (meta.recruitOffers[i].tag === 'initial') return false;
      meta.recruitOffers.splice(i, 1);
      return true;
    }
    return false;
  }

  /* ---------- 拆解（v3.7.0） ----------
     玩家反馈「拿到了但用不上」：军械库里堆着不合适的件，扔了可惜、留着占地方。
     拆解把它们换成情报点，情报点再去刷招募批次——两头都是现有账户，不新增货币。
     蓝图保留：拆的是实物，不是配方，以后还能从战利品里再抽到。 */
  var SALVAGE_INTEL = { stable: 2, drifting: 4, active: 7, breaching: 12 };

  function salvageValue(sp) {
    if (!sp) return 0;
    return SALVAGE_INTEL[sp.grade] || 2;
  }

  function canSalvage(meta, id) {
    if (id === ECHO.itemId) return false;
    return !!(meta && Array.isArray(meta.armory) && meta.armory.indexOf(id) >= 0);
  }

  /* 拆掉一件持有件。run 传进来时会同步清掉队员身上与背包里的同一件，
     否则本局存档仍指向一个已经不存在的实物。 */
  function salvageSpecial(meta, run, id) {
    var sp = SPECIAL_BY_ID[id];
    if (!sp || !canSalvage(meta, id)) return null;
    var idx = meta.armory.indexOf(id);
    meta.armory.splice(idx, 1);
    var gain = salvageValue(sp);
    addIntel(meta, gain);
    var unequipped = [];
    if (run) {
      if (Array.isArray(run.inventory)) {
        var ii = run.inventory.indexOf(id);
        if (ii >= 0) run.inventory.splice(ii, 1);
      }
      Object.keys(run.squad || {}).forEach(function (k) {
        var st = run.squad[k];
        if (st && st.special === id) {
          st.special = null;
          unequipped.push(st.callsign || k);
        }
      });
    }
    return { sp: sp, gain: gain, unequipped: unequipped };
  }

  /* 刷招募批次：花情报点换一批新候选，id 保持不变以免界面引用失效。
     初始招募不可刷（那是剧情流程），精英批不刷（精英全档唯一，刷掉就没了）。 */
  function rerollRecruitBatch(meta, batchId, cost) {
    cost = cost || 1;
    if (!meta || !Array.isArray(meta.recruitOffers)) return null;
    var bi = -1;
    for (var i = 0; i < meta.recruitOffers.length; i++) {
      if (meta.recruitOffers[i].id === batchId) { bi = i; break; }
    }
    if (bi < 0) return null;
    var old = meta.recruitOffers[bi];
    if (old.tag === 'initial') return { error: 'initial' };
    if (old.elite) return { error: 'elite' };
    if ((meta.intel || 0) < cost) return { error: 'intel' };
    var reserved = {};
    (meta.characters || []).forEach(function (c) { reserved[c.id] = true; });
    var nb = CHARS.makeBatch(meta, old.cls, old.tag || 'normal', reserved);
    if (!nb) return null;
    nb.id = old.id;
    nb.rerolled = (old.rerolled || 0) + 1;
    meta.intel -= cost;
    meta.recruitOffers[bi] = nb;
    return { batch: nb, cost: cost };
  }

  function rerollCost(batch) {
    return batch && batch.elite ? 0 : 1;
  }

  function dismissCharacter(meta, id) {
    if (!meta || !Array.isArray(meta.characters)) return false;
    for (var i = 0; i < meta.characters.length; i++) {
      if (meta.characters[i].id !== id) continue;
      meta.characters.splice(i, 1);
      var si = (meta.squadIds || []).indexOf(id);
      if (si >= 0) meta.squadIds.splice(si, 1);
      if (meta.sniperId === id) meta.sniperId = null;
      return true;
    }
    return false;
  }

  function legacyCharacter(meta, sq, name, codename) {
    var map = { A1: 'scout', A2: 'breacher', A3: 'assaulter', A4: 'gunner' };
    var c = CHARS.generateCharacter(meta, {
      cls: map[sq.id] || 'scout',
      name: name || sq.role,
      codename: codename || ('旧部-' + String(sq.id).replace(/[^0-9]/g, ''))
    });
    c.id = sq.id;
    return c;
  }

  function specialLabel(id) {
    var sp = specialById(id);
    return sp ? sp.name : '—';
  }

  var api = {
    LORE: LORE,
    POSTURES: POSTURES,
    SPECIALS: SPECIALS,
    CONTAIN_GRADES: CONTAIN_GRADES,
    DIFFICULTIES: DIFFICULTIES,
    difficultyById: difficultyById,
    LAYER_PLAN: LAYER_PLAN,
    META_KEY: META_KEY,
    defaultMeta: defaultMeta,
    normalizeMeta: normalizeMeta,
    loadMeta: loadMeta,
    saveMeta: saveMeta,
    unlockBlueprint: unlockBlueprint,
    createRun: createRun,
    changeRunDifficulty: changeRunDifficulty,
    makeRunMission: makeRunMission,
    makeRunNode: makeRunNode,
    buildMap: buildMap,
    nodesAt: nodesAt,
    availableNodes: availableNodes,
    nodeById: nodeById,
    missionForNode: missionForNode,
    deployRoster: deployRoster,
    effectsFor: effectsFor,
    postureById: postureById,
    specialById: specialById,
    gradeById: gradeById,
    gradeOfItem: gradeOfItem,
    specialUseCount: specialUseCount,
    specialLabel: specialLabel,
    autoLoadout: autoLoadout,
    autoPlan: autoPlan,
    prepareAutonomousMission: prepareAutonomousMission,
    rescueDirections: rescueDirections,
    applyEntryVeto: applyEntryVeto,
    applyThrowableVeto: applyThrowableVeto,
    canIssueThrowable: canIssueThrowable,
    planThrowableIssue: planThrowableIssue,
    makeLootChoices: makeLootChoices,
    pickLoot: pickLoot,
    assignSpecial: assignSpecial,
    unequipSpecial: unequipSpecial,
    SALVAGE_INTEL: SALVAGE_INTEL,
    salvageValue: salvageValue,
    canSalvage: canSalvage,
    salvageSpecial: salvageSpecial,
    rerollRecruitBatch: rerollRecruitBatch,
    rerollCost: rerollCost,
    firstAvailableForItem: firstAvailableForItem,
    applyMissionResult: applyMissionResult,
    ECHO: ECHO,
    CAREER_TRAITS: CAREER_TRAITS,
    CAREER_REST: CAREER_REST,
    careerActive: careerActive,
    careerEffects: careerEffects,
    resolveSupport: resolveSupport,
    eventFor: eventFor,
    EVENT_LIBRARY: EVENT_LIBRARY,
    startInitialRecruitment: startInitialRecruitment,
    initialRecruitPending: initialRecruitPending,
    ensureEmergencyOffer: ensureEmergencyOffer,
    claimRecruit: claimRecruit,
    skipRecruitBatch: skipRecruitBatch,
    dismissCharacter: dismissCharacter,
    sniperOf: sniperOf,
    setSniper: setSniper,
    isSupportChar: isSupportChar,
    legacyCharacter: legacyCharacter,
    findMetaCharacter: findMetaCharacter,
    costOf: costOf,
    toolName: toolName,
    compatible: compatible,
    pointRectDist: pointRectDist,
    rectOverlap: rectOverlap
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBRun = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));
