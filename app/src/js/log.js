/* 破门时刻 · 战术日志渲染层
 * 将推演事件转换为标准无线电通讯与战术记录
 */
(function (root) {
  'use strict';

  var MISSION_TEXT = {
    belfry: {
      checkin: '中庭照明未恢复。人质信号在收容架后，甲壳看护贴身。',
      breachSteel: '爆索切断主气闸导轨，整扇钢门向内塌进中庭。警报在桁架间回荡。',
      roomLine: '',
      guardLine: '甲壳看护扣住技师，动作开始加速。处置窗口一回合。',
      escapeLine: '',
      caseLine: ''
    },
    tinhouse: {
      checkin: '中庭冷媒管仍在泄压。样本箱信标在内环。',
      breachSteel: '主气闸被定向爆破撕开，冷媒白雾从破口涌入中庭。',
      roomLine: '',
      guardLine: '',
      escapeLine: '样本携带体提起样本箱，向西侧检修门移动。',
      caseLine: '样本箱已回收。封条完整，污染读数可控。'
    },
    whitenoise: {
      checkin: '核心脉动增强。观察窗结霜，红外无法确认载体位置。',
      breachSteel: '',
      roomLine: '',
      guardLine: '',
      escapeLine: '核心载体脱离控制台，向观察窗移动。',
      caseLine: ''
    },
    drydock: {
      checkin: '中庭积水带电。热成像里至少一个信号带甲壳回波。',
      breachSteel: '主气闸被爆开，积水与冷光一起涌进中庭。',
      roomLine: '',
      guardLine: '',
      escapeLine: '',
      caseLine: ''
    },
    ward: {
      checkin: '隔离帘仍挂着。收容架后侧有微弱生命体征。',
      breachSteel: '主气闸被定向爆破撕开，冲击波掀翻了隔离帘。',
      roomLine: '',
      guardLine: '甲壳看护把护士按在收容架后，动作开始加速。处置窗口一回合。',
      escapeLine: '',
      caseLine: ''
    }
  };

  var VOLLEY_LINES = [
    '敌方火力覆盖入口，弹着点集中在门框上沿。',
    '第二阵齐射压低射界，入口暂时无法通过。',
    '持续火力封锁门口，小队被迫贴墙。',
    '弹着点向两侧延伸，敌方在寻找射击窗口。'
  ];

  var REASON_TEXT = {
    '目标完成': '目标达成',
    '人质未能生还': '人质未能生还，救援失败',
    '情报被带离': '样本被带离，回收失败',
    '目标死亡': '收容目标死亡，活体收容失败',
    '目标逃脱': '收容目标脱离控制',
    '清剿超时，残敌仍具威胁': '清剿窗口耗尽，残存收容体仍具威胁',
    '人质或目标死亡': '人质或收容目标死亡',
    '行动失败': '行动未达成预定目标'
  };

  function reasonText(r) {
    return REASON_TEXT[r] || r || '目标未达成';
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function fmt(t) {
    var s = Math.max(0, Math.round(t || 0));
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  function push(lines, obj) {
    lines.push(obj);
  }

  function radio(lines, t, speaker, text, important) {
    push(lines, { kind: 'radio', t: t, speaker: speaker, text: text, important: !!important });
  }

  function prose(lines, t, text, important) {
    push(lines, { kind: 'prose', t: t, text: text, important: !!important });
  }

  function system(lines, t, text, tone) {
    push(lines, { kind: 'system', t: t, text: text, tone: tone || 'info' });
  }

  /* 渲染上下文：一次性 render 与实时流共用（步骤 3） */
  function buildContext(sim) {
    var mission = (sim && sim.mission) || {};
    var stats = (sim && sim.stats) || {};
    var narrative = mission.narrative || {};
    var text = MISSION_TEXT[mission.id] || {};
    var C = {
      mission: mission,
      stats: stats,
      narrative: narrative,
      text: text,
      alertSaid: false,
      CS: {},
      OP_ROLE: {},
      FIRST: 'OVERWATCH'
    };
    if (sim.state && sim.state.operators) {
      sim.state.operators.forEach(function (o, i) {
        C.CS[o.id] = o.callsign;
        if (o.role) C.OP_ROLE[o.role] = o.callsign;
        if (i === 0) C.FIRST = o.callsign || C.FIRST;
      });
    }
    C.csRole = function (role) { return C.OP_ROLE[role] || C.FIRST; };
    C.checkin = function () { return text.checkin || '目标区域无异常。保持观察。'; };
    C.escapeEntryLabel = function () {
      var esc = mission.escape;
      if (!esc) return '退路';
      var list = mission.entries || [];
      for (var k = 0; k < list.length; k++) {
        if (list[k].id === esc.entryId) return list[k].label;
      }
      return esc.label || '退路';
    };
    return C;
  }

  /* 单事件 → 日志行（写入 lines，返回本次新增条数） */
  function renderEventInto(lines, e, C) {
    var t = e.t;
    var startLen = lines.length;
    var stats = C.stats;
    var narrative = C.narrative;
    var text = C.text;
    var mission = C.mission;

    switch (e.kind) {
        case 'start':
          push(lines, {
            kind: 'title',
            t: 0,
            text: '行动记录 · ' + e.op,
            sub: e.codename + ' / ' + e.location
          });
          system(lines, 1, '加密频道建立。全程录音。', 'dim');
          break;

        case 'radio':
          if (e.key === 'checkin') {
            radio(lines, t, 'OVERWATCH', C.checkin());
          } else if (e.key === 'wait') {
            radio(lines, t, '指挥', '等下一个观察窗口。没有命令不要移动。');
            prose(lines, t, '小队保持原位。观察手持续报点。十五秒后，入口窗口确认稳定。');
          } else if (e.key === 'suppress') {
            radio(lines, t, e.speaker || C.csRole('机枪手'), '压制开始，二百发。');
            prose(lines, t, '机枪在门外建立压制，弹着点扫过门口两侧。敌方射击频率下降。');
          } else if (e.key === 'join') {
            radio(lines, t, e.speaker, '压制结束，进入。');
            prose(lines, t, e.speaker + ' 收枪入室，接替门口侧翼。');
          }
          break;

        case 'prose':
          if (e.key === 'approach') {
            prose(lines, t, narrative.approach || '小队沿既定路线接近目标区域。');
          } else if (e.key === 'room') {
            prose(lines, t, narrative.room || '小队进入目标房间，开始清角。');
            if (text.roomLine) prose(lines, t, text.roomLine);
          }
          break;

        case 'special':
          system(lines, t, '异常装备 · ' + (e.item || '未知装备') + '：' + (e.text || '能力生效。'), e.key === 'backdoor' || e.key === 'vine' ? 'warn' : 'good');
          break;

        case 'skill':
          radio(lines, t, e.callsign, '专属技能「' + e.name + '」就绪。');
          system(lines, t, '专属技能 · ' + e.name + '：' + (e.text || '能力生效。'), 'good');
          break;

        case 'skillProc':
          system(lines, t, '专属技能 · ' + e.name + '：' + (e.text || '能力生效。'), 'good');
          break;

        case 'charge':
          push(lines, { kind: 'meta', t: t, text: '', charges: e.charges || [] });
          break;

        case 'sniperReady':
          /* 4+1 狙击支援就位（开场一次性） */
          radio(lines, t, e.callsign || 'OW', '就位，' + (e.mag || 0) + ' 发弹，等你的信号。');
          prose(lines, t, '高处传来两声轻敲——狙击手已架好枪。' +
            (e.charge ? '大约每 ' + e.charge + ' 秒可以处理一个目标。' : ''));
          break;

        case 'sniperShot':
          /* 4+1 槽位狙击支援（步骤 4）：场外高点自动射击 */
          if (e.result === 'kill') {
            radio(lines, t, e.callsign || 'OW', '命中，目标失能。');
            prose(lines, t, '狙击支援从高点贯入。' + (e.targetShort || '目标') +
              '在原位失能' + (e.floorName ? '（' + e.floorName + '）' : '') + '。');
          } else if (e.result === 'pin') {
            radio(lines, t, e.callsign || 'OW', '压制射击，目标被钉住。');
            prose(lines, t, '一发擦过' + (e.name || e.targetShort || '目标') +
              '的肩甲，把它压在控制台后。撤离动作被迫暂停。');
          } else {
            radio(lines, t, e.callsign || 'OW', '命中装甲，未穿透。');
            prose(lines, t, '弹头在甲壳上炸开，' + (e.targetShort || '目标') +
              '硬吃一发（−' + (e.dmg || 0) + '），仍在移动。');
          }
          break;

        case 'sniper':
          if (e.result === 'hit') {
            radio(lines, t, 'OVERWATCH', '首发命中，目标失去行动能力。');
            prose(lines, t, '一发命中。' + e.targetShort + '从射击位置倒下，武器脱手。');
          } else if (e.result === 'armor') {
            radio(lines, t, 'OVERWATCH', '命中甲壳，未能穿透。');
            prose(lines, t, '弹头在甲壳上炸开。' + e.targetShort + '的护甲出现裂纹，但目标仍在移动。');
          } else if (e.result === 'miss') {
            radio(lines, t, 'OVERWATCH', '未命中，目标转入掩体。');
            prose(lines, t, '射击未中。' + e.targetShort + '缩回掩体，暴露面减少。');
          } else {
            radio(lines, t, 'OVERWATCH', '无清晰射界，保持观察。');
          }
          break;

        case 'breach':
          if (e.method === 'explosive') {
            radio(lines, t, C.csRole('破门手'), '破门，爆破。');
            if (e.door === 'steel' && text.breachSteel) {
              prose(lines, t, text.breachSteel);
            } else {
              prose(lines, t, '定向爆索切断门锁与铰链。破口形成，冲击波与烟尘进入室内。');
            }
          } else if (e.method === 'window') {
            radio(lines, t, C.csRole('尖兵'), '破窗。');
            prose(lines, t, '玻璃已清除。尖兵翻越窗台入室，落地位置暴露于室内射界。');
          } else if (e.method === 'pick') {
            radio(lines, t, C.csRole('破门手'), '锁舌已开。');
            prose(lines, t, '门被推开至通行宽度。无额外噪音。');
          } else if (e.method === 'shotgun') {
            radio(lines, t, C.csRole('破门手'), '破门，霰弹。');
            prose(lines, t, '两发破门弹打断锁舌与铰链。门体向内开启，入口形成。');
          } else {
            radio(lines, t, C.csRole('破门手'), '撞门。');
            prose(lines, t, '撞门锤命中锁舌侧。门体向内开启，入口形成。');
          }
          if (e.secondary) {
            prose(lines, t, '二号入口同步破开。敌方正面对双向威胁。');
          }
          if (e.noise >= 4) {
            system(lines, t, '噪音评估：极高。整栋建筑进入戒备。', 'warn');
          } else if (e.noise === 0) {
            system(lines, t, '噪音评估：无声。隐蔽接敌保持。', 'good');
          } else {
            system(lines, t, '噪音评估：中等。目标区域进入戒备。', 'dim');
          }
          break;

        case 'frag':
          radio(lines, t, C.csRole('破门手'), '手雷投出。');
          prose(lines, t, e.killed > 0
            ? '爆炸发生在目标区。' + e.killed + ' 个射击点停止活动。'
            : '爆炸未造成有效杀伤。敌方火力未减弱。');
          break;

        case 'throwable':
          if (e.type === 'flash') {
            radio(lines, t, C.csRole('破门手'), '闪光投出。');
            prose(lines, t, e.stunned > 0
              ? '闪光在目标区引爆。' + e.stunned + ' 个目标暂时失去视觉，突入窗口建立。'
              : '闪光未造成有效致盲。');
          } else if (e.type === 'smoke') {
            radio(lines, t, C.csRole('破门手'), '烟幕投出。');
            prose(lines, t, '烟幕覆盖目标区，视线受阻。夜视条件下我方保持识别能力。');
          } else if (e.type === 'emp') {
            radio(lines, t, C.csRole('破门手'), '电磁脉冲投出。');
            prose(lines, t, e.stunned > 0
              ? '脉冲在目标区炸开。' + e.stunned + ' 个收容体的外骨骼短时瘫痪' +
                (e.delayed ? '，撤离计时被迫延后。' : '。')
              : '脉冲覆盖目标区，但收容体没有受到影响。');
          } else if (e.type === 'teargas') {
            radio(lines, t, C.csRole('破门手'), '催泪瓦斯投出。');
            prose(lines, t, '刺激剂在目标区扩散，敌方射击精度下降。' +
              (e.masked ? '我方防毒面具有效。' : '我方未配防毒面具，射击同样受影响。'));
            if (!e.masked) system(lines, t, '警告：催泪剂影响我方命中。', 'warn');
          }
          break;

        case 'entry':
          radio(lines, t, C.csRole('尖兵'), '进入。');
          if (e.formation === '双人并进') {
            prose(lines, t, '双人同时入室，左右分区，射界交叉。');
          } else if (e.formation === '交替掩护') {
            prose(lines, t, '第一人入室建立掩护位，第二人越位推进。交替清角。');
          } else {
            prose(lines, t, '单列纵队通过门口。尖兵控制左侧近角，后续队员沿墙展开。');
          }
          if (e.secondary) {
            prose(lines, t, '支援组自' + e.secondary + '进入，形成交叉射界。');
          }
          if (e.exposed) {
            system(lines, t, '窗口进入：无掩体，停留期间受额外射击风险。', 'warn');
          }
          break;

        case 'intelActual':
          if (e.armedCount > e.armedMin) {
            system(lines, t, '接触确认：' + e.armedCount + ' 个收容体信号（简报估计 ' + e.armedMin + '-' + e.armedMax + '）。', 'warn');
          } else {
            system(lines, t, '接触确认：' + e.armedCount + ' 个收容体信号。', 'dim');
          }
          break;

        case 'move': {
          var mvWho = e.label || e.id;
          var mvLine = null;
          if (e.side === 'op') {
            if (e.reason === 'advance') mvLine = mvWho + ' 沿掩体线前出，占住下一个射击位。';
            else if (e.reason === 'los') mvLine = mvWho + ' 横移两步，重新找到射界。';
            else if (e.reason === 'rescue') mvLine = mvWho + ' 压低身体，扑向倒下的队友。';
            else if (e.reason === 'join') mvLine = mvWho + ' 从侧门收枪入室，补上侧翼。';
          } else if (e.reason === 'rout') {
            mvLine = mvWho + ' 向纵深退缩，试图脱离接触。';
          } else if (e.reason === 'charge') {
            mvLine = mvWho + ' 放弃掩体，突然压上。';
          } else if (e.reason === 'reinforce') {
            mvLine = '纵深处传来甲壳摩擦声，有东西正在靠拢。';
          } else if (e.reason === 'alert') {
            if (!C.alertSaid) {
              mvLine = '破门声压过中庭，几个收容体同时惊起，缩向最近的掩体。';
              C.alertSaid = true;
            }
          } else if (e.reason === 'break') {
            mvLine = mvWho + ' 被弹雨压得抬不起头，翻身换了个位置。';
          }
          if (mvLine) {
            push(lines, { kind: 'prose', t: t, text: mvLine, event: e });
          } else {
            push(lines, { kind: 'meta', t: t, event: e });
          }
          break;
        }

        case 'drag': {
          var dWho = (e.id && C.CS[e.id]) ? C.CS[e.id] : (e.id || '队员');
          var dVictim = (e.victimId && C.CS[e.victimId]) ? C.CS[e.victimId] : '伤员';
          if (e.phase === 'drag') {
            push(lines, {
              kind: 'prose', t: t, important: true, event: e,
              text: dWho + ' 抓住' + dVictim + ' 的背带，卡着腋下把人拖进掩体后。'
            });
          } else if (e.phase === 'evacuate') {
            prose(lines, t, dWho + ' 拖着 ' + dVictim + ' 向撤离点移动。', true);
          } else {
            push(lines, {
              kind: 'prose', t: t, event: e,
              text: dWho + ' 按住' + dVictim + ' 的颈侧，停了两秒，摇了摇头。'
            });
          }
          break;
        }

        case 'pinned':
          push(lines, {
            kind: 'prose', t: t, event: e,
            text: (e.short || e.label || '目标') + ' 被弹雨压住，缩回掩体后。'
          });
          break;

        /* 掩护组不发声，但演出层要它来画虚线环 */
        case 'bound':
          push(lines, { kind: 'meta', t: t, event: e });
          break;

        case 'advance':
          radio(lines, t, e.callsign, '向前推进。');
          prose(lines, t, e.callsign + ' 前出至下一掩体，射界延伸至房间深处。');
          break;

        case 'engage':
          if (e.result === 'down') {
            radio(lines, t, e.callsign, '目标倒下。');
            /* v3.13.0：实时制改成单发判定后 shots 恒为 1，
               再写「1 发短点射」读起来像没打出去，改成不报发数。 */
            prose(lines, t, e.callsign + ' 一次短点射命中。' + e.targetShort + '失去行动能力。');
          } else if (e.result === 'hit') {
            radio(lines, t, e.callsign, '命中，目标仍具威胁。');
            prose(lines, t, e.targetShort + '中弹，仍保持武器。继续压制。');
          } else if (e.result === 'armor') {
            radio(lines, t, e.callsign, '命中甲壳，未能穿透。');
            prose(lines, t, '子弹被甲壳弹开。' + e.targetShort + '仍保持射击姿势。');
          } else if (e.result === 'jam') {
            radio(lines, t, e.callsign, '故障，枪机卡滞。');
            prose(lines, t, e.callsign + ' 排除故障。火力中断一回合。');
          } else if (e.result === 'dry') {
            radio(lines, t, e.callsign, '弹药耗尽。');
            prose(lines, t, e.callsign + ' 空仓挂机，转入换弹。');
          } else {
            prose(lines, t, '射击未命中。' + e.targetShort + '仍处于掩体后。');
          }
          break;

        case 'armorBreak':
          system(lines, t, '甲壳碎裂。' + (e.targetShort || '目标') + '失去外层防护。', 'good');
          break;

        /* v3.5.1：甲壳吸收伤害原本是静默事件（每局 75 次），
           逐发播报会刷屏。只在壳快碎时提一次，提示「该补枪了」。 */
        case 'armorHit': {
          var armorTgt = e.targetShort || '目标';
          var warned = C._armorWarn || (C._armorWarn = {});
          if (e.armorLeft > 0 && e.armorLeft <= 6 && !warned[armorTgt]) {
            warned[armorTgt] = true;
            system(lines, t, armorTgt + ' 的甲壳出现裂纹，防护快撑不住了。', 'info');
          }
          break;
        }

        /* 换层：只播我方。敌人换层每局几十次，写进日志只会把关键信息顶走。 */
        case 'floorChange':
          if (e.side === 'op') {
            system(lines, t, (e.label || '队员') + ' 转移到 F' + ((e.floor || 0) + 1) + '。', 'info');
          }
          break;

        case 'volatile':
          radio(lines, t, C.csRole('尖兵'), '目标体内有裂光——退开！', true);
          prose(lines, t, (e.short || '自爆体') + '倒下时体内裂隙爆开，冲击波扫过房间。', true);
          break;

        case 'lurkerReveal':
          radio(lines, t, C.csRole('尖兵'), '有埋伏！', true);
          prose(lines, t, (e.short || '潜伏体') + '从掩体后显现，甲壳表面还挂着伪装网。', true);
          break;

        case 'reload':
          radio(lines, t, e.callsign, '换弹。');
          prose(lines, t, e.callsign + ' 更换弹匣。火力短暂中断。');
          break;

        case 'wound': {
          var who = e.callsign || '队员';
          var left = Math.max(0, e.hp | 0);
          var ratio = e.hpMax ? left / e.hpMax : 1;
          var src = e.blast ? '冲击波' : (e.source || '敌方火力');
          if (ratio <= 0.34) {
            radio(lines, t, who, '伤得重，还能动。', true);
            prose(lines, t, who + ' 被' + src + '打掉 ' + e.dmg + ' 点，只剩 ' +
              left + '/' + e.hpMax + '，血顺着护具往下滴。', true);
          } else if (ratio <= 0.66) {
            radio(lines, t, who, '中弹，继续。');
            prose(lines, t, who + ' 被' + src + '打中，血量 ' + left + '/' + e.hpMax + '。');
          } else {
            prose(lines, t, who + ' 被' + src + '擦中，-' + e.dmg + '（' + left + '/' + e.hpMax + '）。');
          }
          break;
        }

        case 'downed': {
          var dw = e.callsign || '队员';
          radio(lines, t, C.csRole('尖兵'), dw + ' 倒了！压制住那边！', true);
          prose(lines, t, dw + ' 被' + (e.blast ? '冲击波' : (e.source || '火力')) +
            '掀翻在地，血在身下积开。还有 ' + (e.bleedOut || 4) + ' 个回合。', true);
          break;
        }

        case 'bleeding':
          if (e.left === 1) {
            prose(lines, t, e.callsign + ' 的呼吸变浅了。再拖一回合就来不及了。', true);
          } else {
            prose(lines, t, e.callsign + ' 还在流血（剩 ' + e.left + ' 回合）。');
          }
          break;

        case 'bleedout':
          radio(lines, t, e.callsign, '……没有脉搏。', true);
          prose(lines, t, e.callsign + ' 的血流干了。确认阵亡。', true);
          break;

        case 'casualtyEvacuated':
          radio(lines, t, e.carrierCallsign, e.callsign + ' 已撤出，重伤生还。', true);
          break;

        case 'casualtyLost':
          prose(lines, t, e.callsign + ' 未能救回或撤出，确认阵亡。', true);
          break;

        case 'revive': {
          var rv = e.victimCallsign || '队员';
          radio(lines, t, e.callsign, rv + ' 有脉搏，能走。', true);
          prose(lines, t, e.callsign + ' 把 ' + rv + ' 从血泊里拽起来，简单包扎后回到射击位（' +
            e.hp + '/' + e.hpMax + '）。', true);
          break;
        }

        case 'casualty':
          if (e.severity === 'kia') {
            radio(lines, t, e.callsign, '阵亡。', true);
            prose(lines, t, e.callsign + ' 确认阵亡。小队减员一人。', true);
          } else {
            radio(lines, t, e.callsign, '失去行动能力。', true);
            prose(lines, t, e.callsign + ' 退出交火。小队火力减少一人。', true);
          }
          break;

        case 'medkit':
          radio(lines, t, C.csRole('尖兵'), '急救包，压住出血。', true);
          prose(lines, t, e.callsign + ' 的伤口被压住，血量回到 ' + e.hp + '/' + e.hpMax + '。', true);
          break;

        case 'enemyVolley':
          prose(lines, t, VOLLEY_LINES[Math.min(VOLLEY_LINES.length - 1, (e.round - 1) % VOLLEY_LINES.length)]);
          break;

        case 'guardThreat':
          radio(lines, t, C.csRole('尖兵'), '看护有动作，人质危险。', true);
          prose(lines, t, text.guardLine || '看护将人质置于枪口下。处置窗口一回合。', true);
          system(lines, t, '人质威胁：剩余一回合。', 'bad');
          break;

        case 'hostageFound':
          prose(lines, t, '小队在 F' + (e.floor + 1) + ' 发现人质。', true);
          break;

        case 'hostageEscort':
          prose(lines, t, '小队开始护送人质。', true);
          break;

        case 'hostageExtracted':
          system(lines, t, '人质已安全撤出。', 'good');
          break;

        case 'hostageDown':
          radio(lines, t, C.csRole('尖兵'), '人质中弹。', true);
          prose(lines, t, e.cause === 'frag'
            ? '破片命中人质所在区域。人质失能。'
            : (e.cause === 'blast'
              ? '定向爆破的冲击波掀开薄墙。人质失能。'
              : '看护开火。人质失能。'), true);
          break;

        case 'hvtDown':
          radio(lines, t, C.csRole('尖兵'), '目标失能。', true);
          prose(lines, t, e.cause === 'blast'
            ? '定向爆破冲击波命中核心载体。载体无生命体征，裂隙读数开始失控。'
            : '破片命中核心载体。载体无生命体征，裂隙读数开始失控。', true);
          break;

        case 'hvtFlee':
          radio(lines, t, C.csRole('尖兵'),
            e.stage === 'last' ? '载体接近' + C.escapeEntryLabel() + '。' : '载体开始移动。', true);
          prose(lines, t, e.stage === 'last'
            ? '载体已到' + C.escapeEntryLabel() + '。拦截窗口一回合。'
            : (text.escapeLine || '载体脱离控制台，向' + C.escapeEntryLabel() + '移动。'));
          break;

        case 'hvtEscaped':
          radio(lines, t, C.csRole('尖兵'), '载体脱离。', true);
          prose(lines, t, '载体从' + C.escapeEntryLabel() + '离开核心区。核心收容失败。', true);
          break;

        case 'escapeBlocked':
          prose(lines, t, C.escapeEntryLabel() + '射界已控制。目标退回内环。');
          break;

        case 'escapeFlee':
          radio(lines, t, C.csRole('尖兵'),
            e.stage === 'last' ? '携带体接近' + C.escapeEntryLabel() + '。' : '携带体携样本箱移动。', true);
          prose(lines, t, e.stage === 'last'
            ? '携带体到达' + C.escapeEntryLabel() + '。拦截窗口一回合。'
            : (text.escapeLine || '携带体提起样本箱，向' + C.escapeEntryLabel() + '方向移动。'));
          break;

        case 'escapeDone':
          radio(lines, t, C.csRole('尖兵'), '样本脱离。', true);
          prose(lines, t, e.carrier + '携样本箱从' + C.escapeEntryLabel() + '离开。样本回收失败。', true);
          break;

        case 'capture':
          radio(lines, t, C.csRole('尖兵'), '目标控制。', true);
          prose(lines, t, e.name + '已被压制并上锁。确认存活，核心脉动下降。', true);
          break;

        case 'clear':
          radio(lines, t, C.csRole('尖兵'), '区域安全。');
          prose(lines, t, '最后威胁清除。异常信号归零，区域控制完成。');
          break;

        case 'caseSecure':
          radio(lines, t, C.csRole('尖兵'), '样本箱到手。');
          prose(lines, t, text.caseLine || '样本箱已回收。封条完整。');
          break;

        case 'teamDown':
          system(lines, t, '小队失去行动能力。', 'bad');
          prose(lines, t, '全员失能或阵亡，指挥链中断。行动终止。');
          break;

        case 'timeout':
          system(lines, t, '清剿窗口耗尽，残存收容体仍有活动。', 'bad');
          prose(lines, t, '行动窗口耗尽。残存收容体仍具威胁。');
          break;

        case 'objective':
          break;

        case 'end':
          if (e.success) {
            prose(lines, t, narrative.success || '目标达成，区域控制恢复。', true);
            system(lines, t, '行动结束 · 目标达成 · 用时 ' + fmt(stats.time) + ' · 评级 ' + (stats.grade || '—'), 'good');
          } else {
            prose(lines, t, narrative.fail || '行动未达成预定目标。', true);
            system(lines, t, '行动结束 · ' + reasonText(e.reason) + ' · 用时 ' + fmt(stats.time), 'bad');
          }
          break;

        default:
          break;
      }

      for (var k = startLen; k < lines.length; k++) {
        lines[k].event = e;
      }
      return lines.length - startLen;
    }

  /* 一次性渲染（兼容旧调用与测试用例）；实时战斗走 createStream */
  function render(sim) {
    var lines = [];
    if (!sim || !sim.valid) return { lines: lines, stats: sim ? sim.stats : null };
    var C = buildContext(sim);
    var events = sim.events || [];
    for (var i = 0; i < events.length; i++) {
      renderEventInto(lines, events[i], C);
    }

    /* 保证日志时间轴单调 */
    var lastT = 0;
    for (var li = 0; li < lines.length; li++) {
      if (lines[li].t < lastT) lines[li].t = lastT;
      else lastT = lines[li].t;
    }

    return { lines: lines, stats: sim.stats };
  }

  /* 实时流（步骤 3）：逐事件增量出行，战斗屏按引擎推送直接消费。
     end 行的用时/评级来自结算 stats——取 result 后先 setStats 再 drain 尾段。 */
  function createStream(ctx) {
    var C = buildContext(ctx);
    var lines = [];
    var lastT = 0;
    return {
      push: function (e) {
        var startLen = lines.length;
        renderEventInto(lines, e, C);
        var out = lines.slice(startLen);
        for (var i = 0; i < out.length; i++) {
          if (out[i].t < lastT) out[i].t = lastT;
          else lastT = out[i].t;
        }
        return out;
      },
      setStats: function (stats) { if (stats) C.stats = stats; },
      lines: lines
    };
  }

  var api = { render: render, createStream: createStream, fmt: fmt };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBLog = api;
  }
})(typeof self !== 'undefined' ? self : this);
