/* 破门时刻 · 应用层 */
(function () {
  'use strict';

  var DATA = window.CQB_DATA;
  var CHARS = window.CQBChars;
  var ENGINE = window.CQBEngine;
  var RUN = window.CQBRun;
  var PREP = window.CQBPreparation;
  var AUDIO = window.CQBAudio;
  var TAC = window.CQBTac;
  var contentUpdates;
  var contentMessage = '';
  var ARSENAL = DATA.ARSENAL;
  var SQUAD = DATA.SQUAD;
  var MISSIONS = DATA.MISSIONS;

  var RUN_KEY = 'breachMoment.run.v2';
  var SET_KEY = 'breachMoment.settings.v1';

  /* 深度标签必须与 07 号收容中庭的实际入口分区一致：
     main / side 覆盖 near，breach / window 覆盖 far。 */
  var DEPTH_LABELS = {
    belfry: { near: '气闸与下层区', far: '内环与人质区' },
    tinhouse: { near: '检修门与下层区', far: '内环与样本箱' },
    whitenoise: { near: '气闸与外围区', far: '内环与核心载体' },
    drydock: { near: '栈道与外围区', far: '内环与渗漏点' },
    ward: { near: '隔离帘外区', far: '收容架与人质' }
  };

  var ROLE_LABEL = { ok: '正常', downed: '倒地', wia: '停职', kia: '阵亡' };
  var TIMING_LABEL = { pre: '破门后 · 入室前', entry: '入室瞬间' };

  function defaultRosterSettings() {
    var names = {};
    DATA.SQUAD.forEach(function (o) { names[o.id] = o.role; });
    return { squadName: 'BR-04', names: names };
  }

  function normalizeSettings(s) {
    s = (s && typeof s === 'object' && !Array.isArray(s)) ? s : {};
    if (typeof s.sound !== 'boolean') s.sound = true;
    if (s.theme !== 'light' && s.theme !== 'dark') s.theme = 'dark';
    var diffIds = RUN.DIFFICULTIES.map(function (d) { return d.id; });
    if (typeof s.difficulty !== 'string' || diffIds.indexOf(s.difficulty) < 0) {
      s.difficulty = 'standard';
    }
    /* 新手引导只自动弹一次：跳过也算看过，之后靠手册里的「重看」入口 */
    if (typeof s.tourDone !== 'boolean') s.tourDone = false;
    if (!s.roster || typeof s.roster !== 'object' || Array.isArray(s.roster)) {
      s.roster = defaultRosterSettings();
    }
    if (typeof s.roster.squadName !== 'string' || !s.roster.squadName) {
      s.roster.squadName = 'BR-04';
    }
    if (!s.roster.names || typeof s.roster.names !== 'object' || Array.isArray(s.roster.names)) {
      s.roster.names = {};
    }
    return s;
  }

  function findMetaChar(id) {
    if (!state.meta || !Array.isArray(state.meta.characters)) return null;
    for (var i = 0; i < state.meta.characters.length; i++) {
      if (state.meta.characters[i].id === id) return state.meta.characters[i];
    }
    return null;
  }

  function characterToOperative(c, index) {
    var rs = (state.settings && state.settings.roster) || defaultRosterSettings();
    var squad = String(rs.squadName || 'BR-04').trim().replace(/\s+/g, '').slice(0, 12) || 'BR-04';
    return {
      id: c.id,
      callsign: squad + '-' + (index + 1),
      name: c.name,
      codename: c.codename,
      role: c.role,
      cls: c.cls,
      weapon: c.weapon,
      acc: c.acc,
      exposure: c.exposure,
      level: c.level || 1,
      hue: c.hue || 0,
      portrait: c.portrait || null,
      elite: !!c.elite || !!c.eliteId,
      eliteId: c.eliteId || null,
      hpMax: DATA.operatorBaseHp(c),
      skill: c.skill,
      traits: c.traits || [],
      careerEffects: RUN.careerEffects(c),
      /* v3.15.0：旧伤/污染/状态必须随编成一起进引擎。
         之前这三个字段只活在 meta.characters 里，engine 收到的是干净副本，
         于是「旧伤扣起始血量」「污染停职」两条规则从未真正生效过。 */
      injury: c.injury || 0,
      pollution: c.pollution || 0,
      status: c.status || 'ok'
    };
  }

  function deployableChar(c) {
    return !!c && c.status !== 'wia' && c.status !== 'kia';
  }

  function buildRoster() {
    var meta = state.meta;
    if (!meta || !Array.isArray(meta.characters) || !meta.characters.length) return [];
    var ids = Array.isArray(meta.squadIds) ? meta.squadIds : [];
    var list = [];
    ids.forEach(function (id) {
      var c = findMetaChar(id);
      /* v3.15.0：停职（污染 ≥100）与阵亡不能出击。
         以前 buildRoster 不看状态，污染满 100 的人照样能编入——
         「停职」只是大厅里一个字，没有任何实际约束。 */
      if (deployableChar(c)) list.push(c);
    });
    /* 只有「从未编成过」才自动补人；编成全被过滤时宁可空着，
       也不能把玩家没选的人偷偷塞进出击名单。 */
    if (!ids.length) list = meta.characters.filter(deployableChar).slice(0, 4);
    return list.slice(0, 4).map(function (c, i) { return characterToOperative(c, i); });
  }

  function syncRunSquad(run, roster) {
    if (!run || run.status !== 'active') return;
    if (!run.squad || typeof run.squad !== 'object') run.squad = {};
    if (!run.callsigns || typeof run.callsigns !== 'object') run.callsigns = {};
    (roster || []).forEach(function (o) {
      if (!run.squad[o.id]) {
        run.squad[o.id] = { special: null, pollution: o.pollution || 0, injury: o.injury || 0, status: o.status || 'ok' };
      }
      run.callsigns[o.id] = o.callsign;
    });
  }

  function refreshRoster() {
    state.roster = buildRoster();
    if (state.run) {
      syncRunSquad(state.run, state.roster);
      saveRun();
    }
    return state.roster;
  }

  /* v3.15.0 移除 resetCharactersForNewRun()：
     它把全员 status/injury/pollution 清零，等于否定了「旧伤跨行动保留」。
     只在真·新档需要，而新档角色本来就是 0/ok，无需再写一遍。 */

  function portraitSrc(c) {
    if (CHARS && CHARS.portraitOf) return CHARS.portraitOf(c);
    var cls = (c && c.cls) || 'scout';
    var idx = { scout: 1, breacher: 2, assaulter: 3, gunner: 4 }[cls] || 1;
    return 'img/portrait_a' + idx + '_px.jpg';
  }

  function portraitStyle(c) {
    var hue = CHARS && CHARS.hueOf ? CHARS.hueOf(c) : 0;
    return hue ? ' style="filter:hue-rotate(' + hue + 'deg) saturate(1.05)"' : '';
  }

  function qualityName(q) {
    return CHARS && CHARS.qualityLabel ? CHARS.qualityLabel(q) : (q === 'containment' ? '收容级' : q === 'rare' ? '稀有' : '普通');
  }

  function elitePoolEnabled() {
    return !!(CHARS && Array.isArray(CHARS.ELITE_POOL) && CHARS.ELITE_POOL.length);
  }

  function eliteRateText() {
    return (CHARS.ELITE_RATE * 100) + '%';
  }

  var state = {
    run: null,
    meta: null,
    settings: { sound: true },
    mission: null,
    node: null,
    posture: 'stealth',
    autoReasons: [],
    autoLoadoutNotes: [],
    loadout: null,
    plan: null,
    deployRoster: null,
    sim: null,
    log: null,
    playback: null,
    hud: null,
    tac: null,
    tacEvent: null,
    roster: null,
    debriefTab: 'result',
    helpTab: 'base',
    overlayReturn: 'landing',
    debriefMission: null,
    debriefRecord: null,
    debriefNode: null,
    /* v3.11.0 界面动效：ordering 是下达序列的互斥锁，
       aarFresh 保证战报错峰入场只播一次（切页签会重渲染 DOM） */
    ordering: false,
    aarFresh: false
  };

  /* ---------- 基础 ---------- */
  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function fmtClock(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    return pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60);
  }

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  function screenImpact(strong) {
    var flash = $('fx-flash');
    if (!flash) return;
    flash.classList.remove('fire');
    void flash.offsetWidth;
    flash.classList.toggle('strong', !!strong);
    flash.classList.add('fire');
    clearTimeout(screenImpact._timer);
    screenImpact._timer = setTimeout(function () {
      flash.classList.remove('fire');
    }, 430);
  }

  /* ---------- 存档 ---------- */
  /* v3.15.0：全员停职时的兜底休养。
     停职者不能出击 → 没有行动结算 → 永远等不到「战后休养」，
     而休养又是唯一的恢复途径——这是一个死锁。
     这里一次性推进一轮时间（污染 −20、旧伤 −1），把人放回可出击状态。 */
  function restIfStuck(meta, run) {
    var chars = (meta && meta.characters) || [];
    var squad = run && run.squad;
    var field = chars.filter(function (c) {
      var st = c && squad && squad[c.id];
      return c && c.status !== 'kia' && !(st && st.status === 'kia') && !RUN.isSupportChar(c);
    });
    if (!field.length || field.some(deployableChar)) return false;
    chars.forEach(function (c) {
      var st = c && squad && squad[c.id];
      if (!c || c.status === 'kia' || (st && st.status === 'kia')) return;
      c.pollution = Math.max(0, (c.pollution || 0) - 20);
      c.injury = Math.max(0, (c.injury || 0) - 1);
      if (c.status === 'wia' && c.pollution < 100) c.status = 'ok';
      if (st) {
        st.pollution = c.pollution;
        st.injury = c.injury;
        st.status = c.status;
      }
    });
    if (squad) saveRun(run);
    RUN.saveMeta(meta);
    return true;
  }

  function createFreshRun(difficultyId, opts) {
    state.meta = RUN.loadMeta();
    var nextId = Math.max(state.meta.runs || 0, (state.run && state.run.id) || 0) + 1;
    state.meta.runs = nextId;
    /* 全员停职时先休养一轮，否则下面 buildRoster() 会返回空、
       玩家只看到「没有可部署的队员」，而且没有任何办法自己走出来。 */
    restIfStuck(state.meta, state.run);
    /* v3.15.0：旧伤/污染跨行动保留是设计承诺。
       旧版每次「开始行动」都调 resetCharactersForNewRun()，把上一局
       攒下的旧伤、污染、停职一起抹掉——结算页面上的数字是真的，
       下一局开局就归零，玩家永远看不到代价。
       新档角色本来就带 0；停职者靠战后休养（每场 -10 污染）归队。 */
    var roster = buildRoster();
    if (!roster.length) roster = state.meta.characters.filter(function (c) { return deployableChar(c) && !RUN.isSupportChar(c); }).slice(0, 4).map(characterToOperative);
    if (!roster.length) return null;
    RUN.saveMeta(state.meta);
    var run = RUN.createRun(state.meta, nextId, roster, difficultyId, { single: true, content: contentUpdates.content() });
    if (!run || !run.single || !run.mission) return null;
    syncRunSquad(run, roster);
    saveRun(run);
    return run;
  }

  function loadRun() {
    try {
      var raw = localStorage.getItem(RUN_KEY);
      if (!raw) return null;
      var r = JSON.parse(raw);
      if (!r || !Array.isArray(r.layers) || !r.layers.length) return null;
      /* v3.0 主流程为单场随机行动；v2.x 的 6 层路线存档不兼容，
         作废本次行动（角色池/情报/蓝图保存在 meta，不受影响） */
      if (!r.single || !r.mission) return null;
      if (!r.node) r.node = r.layers[0][0];
      if (!r.squad || typeof r.squad !== 'object' || Array.isArray(r.squad)) return null;
      if (!r.records || typeof r.records !== 'object' || Array.isArray(r.records)) r.records = {};
      if (!Array.isArray(r.path)) r.path = [];
      if (!Array.isArray(r.inventory)) r.inventory = [];
      if (typeof r.layer !== 'number' || !isFinite(r.layer) || r.layer < 0) r.layer = 0;
      if (typeof r.alert !== 'number' || !isFinite(r.alert) || r.alert < 0) r.alert = 0;
      if (typeof r.status !== 'string') r.status = 'active';
      r.difficulty = RUN.difficultyById(r.difficulty).id;
      if (!r.callsigns || typeof r.callsigns !== 'object') r.callsigns = {};
      if (r.pendingLoot && (!Array.isArray(r.pendingLoot.choices) || !r.pendingLoot.choices.length)) {
        r.pendingLoot = null;
      }
      Object.keys(r.squad).forEach(function (id) {
        if (!r.callsigns[id]) r.callsigns[id] = id;
      });
      return r;
    } catch (e) { /* ignore */ }
    return null;
  }

  function saveRun(run) {
    try { localStorage.setItem(RUN_KEY, JSON.stringify(run || state.run)); } catch (e) { /* ignore */ }
  }

  function loadSettings() {
    try {
      var raw = localStorage.getItem(SET_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && typeof s === 'object') return normalizeSettings(s);
      }
    } catch (e) { /* ignore */ }
    return normalizeSettings({ sound: true });
  }

  function saveSettings() {
    try { localStorage.setItem(SET_KEY, JSON.stringify(state.settings)); } catch (e) { /* ignore */ }
  }

  /* ---------- 主题 ---------- */
  function applyTheme(theme) {
    var t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#E7DDC7' : '#0A0C09');
    var label = t === 'light' ? '切换深色模式' : '切换浅色模式';
    var btns = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-label', label);
      btns[i].setAttribute('title', label);
      btns[i].setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
    }
  }

  function toggleTheme() {
    if (!state.settings) return;
    var next = state.settings.theme === 'light' ? 'dark' : 'light';
    state.settings.theme = next;
    saveSettings();
    applyTheme(next);
    AUDIO.click();
    toast(next === 'light' ? '已切换到浅色模式' : '已切换到深色模式');
  }

  function syncMetaFromRun(run) {
    if (!run || !run.squad || !state.meta) return;
    var changed = false;
    Object.keys(run.squad).forEach(function (id) {
      var st = run.squad[id];
      if (!st) return;
      var c = findMetaChar(id);
      if (!c) return;
      if (st.status === 'kia') {
        var ci = state.meta.characters.indexOf(c);
        if (ci >= 0) {
          state.meta.characters.splice(ci, 1);
          changed = true;
        }
        var si = (state.meta.squadIds || []).indexOf(id);
        if (si >= 0) {
          state.meta.squadIds.splice(si, 1);
          changed = true;
        }
      } else if (c.status !== st.status || c.injury !== st.injury || c.pollution !== st.pollution) {
        /* downed 是本局内的临时状态，不应写进角色档案 */
        c.status = st.status === 'downed' ? 'ok' : st.status;
        c.injury = st.injury;
        c.pollution = st.pollution;
        changed = true;
      }
    });
    if (changed) RUN.saveMeta(state.meta);
  }

  function migrateLegacyProfile() {
    var m = state.meta;
    if (!m || m.initialRecruitDone || (m.characters && m.characters.length)) return;
    var rawRun = null, rawSet = null;
    try {
      rawRun = localStorage.getItem(RUN_KEY);
      rawSet = localStorage.getItem(SET_KEY);
    } catch (e) { /* ignore */ }
    var rs = state.settings.roster || {};
    var customNames = false;
    if (rs.names) {
      Object.keys(rs.names).forEach(function (id) {
        var base = null;
        DATA.SQUAD.forEach(function (sq) { if (sq.id === id) base = sq.role; });
        if (base && rs.names[id] && rs.names[id] !== base) customNames = true;
      });
    }
    if (!rawRun && !customNames && !rawSet) return;
    if (!rawRun && !customNames) return;
    var names = rs.names || {};
    m.characters = [];
    DATA.SQUAD.forEach(function (sq, i) {
      var c = RUN.legacyCharacter(m, sq, names[sq.id] || sq.role, '旧部-' + (i + 1));
      m.characters.push(c);
    });
    m.squadIds = ['A1', 'A2', 'A3', 'A4'];
    m.initialRecruitDone = true;
    m.emergencyUsed = false;
    RUN.saveMeta(m);
  }

  /* ---------- 屏幕 ---------- */
  var SCREEN_IDS = ['landing', 'home', 'plan', 'tac', 'debrief', 'roster', 'honor', 'help', 'archive'];

  function currentScreen() {
    for (var i = 0; i < SCREEN_IDS.length; i++) {
      var el = $('screen-' + SCREEN_IDS[i]);
      if (el && el.classList.contains('active')) return SCREEN_IDS[i];
    }
    return 'landing';
  }

  /* 屏幕层级序号：决定转场方向。独立页（角色池 / 荣誉榜 / 手册）挂在首页之上，
     从它们返回大厅算「后退」，进它们算「前进」。 */
  var SCREEN_ORDER = {
    landing: 0, home: 1, plan: 2, tac: 3, debrief: 4,
    roster: 5, honor: 5, help: 5, archive: 5
  };

  function showScreen(name) {
    var prev = currentScreen();
    var dir = (SCREEN_ORDER[name] || 0) >= (SCREEN_ORDER[prev] || 0) ? 'fwd' : 'back';
    document.body.setAttribute('data-nav', dir);
    for (var i = 0; i < SCREEN_IDS.length; i++) {
      var el = $('screen-' + SCREEN_IDS[i]);
      if (el) el.classList.toggle('active', SCREEN_IDS[i] === name);
    }
    document.body.setAttribute('data-screen', name);
    if (name === 'home' || name === 'landing' || name === 'roster' || name === 'honor' || name === 'help' || name === 'archive') {
      var body = document.querySelector('#screen-' + name + ' .scroll-body');
      if (body) body.scrollTop = 0;
    }
    /* 转场动画实际完成后再校正引导框。低帧率下定时器可能先于动画完成。 */
    if (window.CQBTour && window.CQBTour.active()) {
      var screen = $('screen-' + name);
      var refreshTour = function () {
        if (currentScreen() === name) window.CQBTour.refresh();
      };
      if (screen) {
        var refreshAfterAnimation = function (event) {
          if (event.target !== screen || event.animationName !== 'screenIn') return;
          screen.removeEventListener('animationend', refreshAfterAnimation);
          refreshTour();
        };
        screen.addEventListener('animationend', refreshAfterAnimation);
        setTimeout(function () { screen.removeEventListener('animationend', refreshAfterAnimation); }, 5000);
      }
      setTimeout(refreshTour, 300);
    }
  }

  function segTabsHTML(group, active, tabs) {
    return '<div class="seg-tabs" role="tablist">' +
      tabs.map(function (t) {
        var on = active === t.id;
        return '<button class="seg-tab ' + (on ? 'on' : '') + '" role="tab" aria-selected="' + on + '" data-' + group + '-tab="' + t.id + '">' + esc(t.label) + '</button>';
      }).join('') +
    '</div>';
  }

  /* 独立页返回：回到进入前的那一屏 */
  function closeOverlay() {
    var back = state.overlayReturn || 'landing';
    if (back === 'home') { goLobby(); return; }
    if (back === 'debrief') { showScreen('debrief'); return; }
    showLanding();
  }

  /* ---------- 首页入口 ---------- */
  function renderLanding() {
    var active = state.run && state.run.status === 'active';
    $('btn-start-action').textContent = active ? '进入行动大厅' : '开始行动';
    document.querySelector('[data-landing-prep]').disabled = !active;
  }

  /* 难度卡片直接摊开 v3.0 实时旋钮的真值：玩家看到的就是引擎吃进去的
     倍率，不再是「敌人 +1 / 命中 +2%」这种和实际手感对不上的旧口径。 */
  function diffModChips(d) {
    var cd = d.cdMul || 1;
    var dark = d.darkChance == null ? 0.35 : d.darkChance;
    var rein = d.reinforce == null ? 0.7 : d.reinforce;
    return [
      '敌量 ' + (d.genEnemyBonus ? '全局 +' + d.genEnemyBonus + ' 名/层' : '基线'),
      '命中 ×' + (d.accMul || 1).toFixed(2),
      '伤害 ×' + (d.dmgMul || 1).toFixed(2),
      '射速 ×' + (1 / cd).toFixed(2),
      '血量 ×' + (d.hpMul || 1).toFixed(2),
      '暗区 ' + Math.round(dark * 100) + '%/层',
      '增援 ' + Math.round(rein * 100) + '%',
      '经验 ×' + d.xp,
      '回收 ' + Math.round(d.recovery * 100) + '%'
    ].map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('');
  }

  function chooseDifficulty(onPick) {
    var selected = RUN.difficultyById((state.settings && state.settings.difficulty) || 'standard').id;
    var cards = RUN.DIFFICULTIES.map(function (d) {
      return '<button class="choice-card difficulty-card ' + (d.id === selected ? 'on' : '') + '" data-difficulty="' + d.id + '">' +
        '<div class="cc-name">' + esc(d.name) + '<span class="difficulty-tag">' + esc(d.tag) + '</span></div>' +
        '<div class="cc-desc">' + esc(d.desc) + '</div>' +
        '<div class="difficulty-mods">' + diffModChips(d) + '</div>' +
        '<div class="cc-detail">' + esc(d.detail) + '</div>' +
      '</button>';
    }).join('');

    openModal(
      '<div class="modal-kicker">DIFFICULTY / 行动难度</div>' +
      '<h3>选择本次行动的难度</h3>' +
      '<p>难度是四个旋钮的叠加：<b>每层敌量</b>（生成期增兵）、<b>障碍与暗区密度</b>、<b>增援频率</b>，以及战斗期的<b>命中 / 伤害 / 射速 / 血量</b>倍率。技能充能速度与小队上限不受影响。</p>' +
      '<div class="choice-list difficulty-list">' + cards + '</div>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button></div>',
      function (modal) {
        modal.querySelectorAll('[data-difficulty]').forEach(function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-difficulty');
            state.settings.difficulty = RUN.difficultyById(id).id;
            saveSettings();
            closeModal();
            onPick(state.settings.difficulty);
          };
        });
        modal.querySelector('[data-close]').onclick = closeModal;
      }
    );
  }

  function startAction() {
    if (!state.meta) state.meta = RUN.loadMeta();
    if (restIfStuck(state.meta, state.run)) toast('全员停职中，小队休整了一段时间');
    if (!state.meta.initialRecruitDone) {
      openInitialRecruit(function () { startAction(); });
      return;
    }
    if (!state.meta.characters || !state.meta.characters.length) {
      toast('角色池为空，请先招募队员');
      openSquadManager();
      return;
    }
    if (state.run && state.run.status !== 'active' && state.run.pendingLoot) {
      toast('先领取上次行动的战利品');
      openLootModal();
      return;
    }
    if (!state.meta.squadIds || !state.meta.squadIds.length) {
      state.meta.squadIds = state.meta.characters.slice(0, 4).map(function (c) { return c.id; });
      RUN.saveMeta(state.meta);
    }
    if (!state.run || !state.run.single) {
      chooseDifficulty(function (difficultyId) {
        var run = createFreshRun(difficultyId);
        if (!run) { toast('没有可部署的队员'); return; }
        state.run = run;
        goLobby();
      });
      return;
    }
    goLobby();
  }

  function showLanding() {
    renderLanding();
    showScreen('landing');
  }

  /* ---------- 行动大厅 ---------- */
  /* v3.0（步骤 5）：路线图废弃。一次行动 = 一场随机多层战斗，
     大厅只呈现「当前行动 + 出击小队」，出击即进战斗。 */
  function ensureLobbyRun() {
    if (state.run && state.run.status === 'active' && state.run.single) return state.run;
    /* 旧 6 层路线存档不兼容 v3.0 主流程：作废行动，保留角色池/情报/蓝图 */
    var diff = (state.settings && state.settings.difficulty) || 'standard';
    var run = createFreshRun(diff, { keepState: true });
    if (run) state.run = run;
    return state.run;
  }

  function goLobby() {
    var run = ensureLobbyRun();
    if (!run) { toast('没有可部署的队员'); showLanding(); return; }
    if (restIfStuck(state.meta, run)) toast('全员停职中，小队休整了一段时间');
    state.roster = buildRoster();
    syncRunSquad(run, state.roster);
    saveRun();
    renderLobby();
    showScreen('home');
  }

  function renderHome() { renderLobby(); }

  function renderLobby() {
    var run = state.run;
    var meta = state.meta || RUN.loadMeta();
    state.meta = meta;
    if (!run || !run.single) { showLanding(); return; }
    var m = run.mission || {};
    var diff = RUN.difficultyById(run.difficulty);
    var squadName = (state.settings.roster && state.settings.roster.squadName) || 'BR-04';
    var active = run.status === 'active';
    var draft = active ? PREP.create(meta, run, preparationKey(run), { recommend: true }) : null;
    var roster = draft ? rosterForDraft(draft) : buildRoster();
    var rosterCheck = draft && PREP.validate({ selectedIds: draft.selectedIds, specials: {}, posture: 'stealth' }, meta, run);
    var canDeploy = active ? draft.selectedIds.length > 0 : meta.characters.some(function (c) {
      return deployableChar(c) && !RUN.isSupportChar(c);
    });
    var edited = draft && run.preparation && run.preparation.key === draft.key && run.preparation.edited;
    $('lobby-squad-name').textContent = squadName + (active ? (edited ? ' · 本场编成' : ' · 推荐出击') : '');
    var cards = roster.map(function (o) {
      var st = run.squad && run.squad[o.id] || o;
      var status = st.status && st.status !== 'ok' ? st.status : o.status || 'ok';
      return lobbyCardHTML(o, st, status, PREP.injuryOf(meta, run, o.id));
    }).join('');
    for (var i = roster.length; i < 4; i++) cards += '<div class="lobby-card empty">缺员</div>';
    $('lobby-cards').innerHTML = cards;
    $('lobby-squad-stats').textContent = '已选 ' + roster.length + '/4';
    $('lobby-aux').innerHTML = lobbySniperHTML(meta);
    $('lobby-loot').innerHTML = run.pendingLoot
      ? '<button class="pending-loot" data-pending-loot>领取战利品</button>'
      : '';

    var signal = $('lobby-echo');
    var hasEcho = active && m.echoFloor != null;
    signal.hidden = !hasEcho;
    signal.textContent = hasEcho ? 'F' + (m.echoFloor + 1) + ' · 回声壳信号' : '';
    $('lobby-op-card').innerHTML = lobbyOpHTML(RUN.prepareAutonomousMission(m), active);
    $('lobby-diff').textContent = diff.name + ' · 警戒 ' + (run.alert || 0);

    var deploy = $('btn-deploy');
    deploy.disabled = !canDeploy;
    deploy.textContent = active ? '出击' : '新的行动';
    $('btn-adjust-prep').hidden = !active;
    var note = $('lobby-note');
    var issue = rosterCheck && !rosterCheck.ok ? '确认前请调整整备：' + rosterCheck.errors[0] : '';
    if (!canDeploy && !issue) issue = '没有可部署的队员，请休整或招募。';
    note.hidden = !issue;
    note.textContent = issue;
  }

  function lobbyCardHTML(o, st, status, injury) {
    var label = ROLE_LABEL[status] || status;
    var hpMax = DATA.operatorMaxHp(o, injury);
    // 入场即满血，旧伤只扣上限。
    var hp = status === 'kia' ? 0 : hpMax;
    var hpPct = Math.round(hp / Math.max(1, hpMax) * 100);
    var pol = Math.min(100, st.pollution || 0);
    var name = esc(o.codename || o.name || o.callsign);
    var hpText = DATA.hpText(hp, hpMax);
    return '<div class="lobby-card ' + status + '" data-lobby-member="' + esc(o.id) + '">' +
      '<img src="' + portraitSrc(o) + '" alt=""' + portraitStyle(o) + '>' +
      '<div class="lc-body">' +
        '<span class="lc-name" title="' + name + ' · ' + esc(o.role) + '">' + name + '</span>' +
        (status !== 'ok' ? '<span class="lc-state ' + status + '">' + esc(label) + '</span>' :
          (injury ? '<span class="lc-state">' + (injury >= PREP.SEVERE_INJURY ? '重伤 ' : '旧伤 ') + injury + '/6</span>' : '')) +
        '<div class="lc-bars">' +
          '<span class="lc-hp-line" role="meter" aria-label="生命" aria-valuemin="0" aria-valuemax="' + hpMax + '" aria-valuenow="' + hp + '" aria-valuetext="' + hpText + '"><span class="lc-bar hp' + (hpPct <= 34 ? ' low' : '') + '" aria-hidden="true"><i style="width:' + hpPct + '%"></i></span>' +
          '<span class="hp-value lc-hp-value" aria-hidden="true">' + hpText + '</span></span>' +
          '<span class="lc-bar pol" role="meter" aria-label="污染" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pol + '" title="污染 ' + pol + '%"><i style="width:' + pol + '%"></i></span>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function lobbySniperHTML(meta) {
    var sniper = RUN.sniperOf ? RUN.sniperOf(meta) : null;
    if (!sniper) return '<div class="lobby-sniper empty">狙击支援 · 未派驻</div>';
    return '<div class="lobby-sniper">' +
      '<img src="' + portraitSrc(sniper) + '" alt=""' + portraitStyle(sniper) + '>' +
      '<span>狙击支援 · <strong>' + esc(sniper.codename || sniper.name || sniper.callsign) + '</strong></span>' +
    '</div>';
  }

  function lobbyOpHTML(m, active) {
    var darkFloors = (m.floors || []).filter(function (floor) {
      return floor.darkZones && floor.darkZones.length;
    }).map(function (floor) { return 'F' + (floor.index + 1); });
    var threat = m.threat || m.difficulty || 2;
    var objective = (m.typeLabel || '异常收容').replace(/^异常收容 · /, '');
    return '<h2 class="lop-op-name">' + esc(m.op || '随机行动') + '</h2>' +
      (active ? '' : '<div class="ts-op-complete">已结束</div>') +
      '<details class="lop-recon"><summary>查看楼层简报</summary><div class="lop-thumb"><div class="recon-stack">' + renderReconPreview(m) + '</div></div></details>' +
      '<div class="lop-facts">' +
        questFact('目标', objective, '') +
        questFact('威胁', threat + ' / 5', threat >= 4 ? 'hot' : 'warm') +
        (darkFloors.length ? questFact('暗区', darkFloors.join(' '), 'warm') : '') +
        (m.night ? questFact('夜战', '视距受限', 'warm') : '') +
        (m.boss ? questFact('BOSS', '大型信号', 'hot') : '') +
      '</div>';
  }

  function questFact(k, v, tone) {
    return '<div class="lop-fact"><span class="k">' + esc(k) + '</span><span class="v ' + (tone || '') + '">' + esc(v) + '</span></div>';
  }

  function fmt1(n) {
    return (Math.round(n * 10) / 10).toFixed(1);
  }

  function regeneratePlan(resetPosture) {
    if (!state.mission) return;
    var auto = RUN.autoLoadout(state.mission, state.posture, state.deployRoster);
    state.loadout = auto.loadout;
    state.autoLoadoutNotes = auto.notes;
    var p = RUN.autoPlan(state.mission, state.posture, state.loadout, state.deployRoster);
    state.plan = p.plan;
    state.autoReasons = p.reasons;
    state.rescueDirections = p.rescueDirections || [];
    if (resetPosture) state.plan.posture = state.posture;
  }

  function preparationKey(run) {
    return String(run.id) + '|' + (run.node ? run.node.id : 'OP-' + run.id + '-1');
  }

  function openNodeMission(node, review) {
    var run = state.run;
    if (!run || state.ordering) return;
    node = node || run.node;
    if (!node) {
      node = { id: 'OP-' + run.id + '-1', layer: 0, index: 0, kind: 'battle', tier: 2, gen: true, status: 'active', completed: false, lootTier: 2, mods: { label: '随机行动', desc: '' } };
      run.node = node;
      run.layers = [[node]];
    }
    if (run.status !== 'active' || node.completed || (run.records && run.records[node.id]) || !run.node || node.id !== run.node.id) {
      toast('该行动已失效，请返回大厅重新整备');
      return;
    }
    if (run.pendingLoot) {
      toast('先领取上次战斗的战利品');
      openLootModal();
      return;
    }
    if (['battle', 'elite', 'boss'].indexOf(node.kind) < 0) {
      toast('该节点无需战前整备');
      return;
    }
    var m = RUN.missionForNode(run, node, { autonomy: true });
    if (!m) { toast('无法生成任务'); return; }
    if (restIfStuck(state.meta, run)) toast('全员停职中，小队休整了一段时间');
    state.node = node;
    state.mission = m;
    state.prepDraft = PREP.create(state.meta, run, preparationKey(run), { recommend: true });
    state.prepDraft.step = 0;
    state.prepDraft.completed = 0;
    state.prepPages = [0, 0];
    state.sim = null;
    if (review) openDeploymentReview();
    else openPlan();
  }

  /* 程序化侦察预览（步骤 5 · 决策 #15）：逐层平面 + 入口 / 楼梯井 / 暗区 / 敌情区间。
     敌情只显示区间（前 armedMin 个为确认信号，其余为疑似），不暴露精确布防。 */
  function renderReconPreview(m) {
    var floors = m.floors || [];
    if (!floors.length && m.layout) {
      floors = [{ index: 0, name: 'F1', layout: m.layout, entries: m.entries || [], stairs: [], darkZones: [] }];
    }
    var armedMin = (m.intel && m.intel.armedMin) || (m.enemies || []).length;
    var marks = [];
    if (m.hostage && !m.rescueObjective) marks.push({ x: m.hostage.x, y: m.hostage.y, floor: m.hostage.floor || 0, text: 'H', label: '人质' });
    if (m.hvt) marks.push({ x: m.hvt.x, y: m.hvt.y, floor: m.hvt.floor || 0, text: 'T', label: '目标' });
    if (m.case) marks.push({ x: m.case.x, y: m.case.y, floor: m.case.floor || 0, text: 'C', label: '样本' });
    if (m.sabotageInfo) marks.push({ x: m.sabotageInfo.x, y: m.sabotageInfo.y, floor: m.sabotageInfo.floor || 0, text: 'D', label: '设备' });

    var out = '';
    floors.forEach(function (f, fi) {
      var lay = f.layout || {};
      var room = lay.room || { x: 0, y: 0, w: 126, h: 69 };
      var sx = 100 / (room.w || 126);
      var sy = 58 / (room.h || 69);
      function px(v) { return (v - room.x) * sx; }
      function py(v) { return (v - room.y) * sy + 2; }

      var dark = (f.darkZones && f.darkZones.length) ? true : false;
      var svg = '<svg viewBox="0 0 100 62" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="F' + (fi + 1) + ' 侦察平面">';
      svg += '<rect class="svg-room" x="1" y="1" width="98" height="60" rx="1"/>';

      (lay.walls || []).forEach(function (w) {
        svg += '<rect class="svg-partition" x="' + fmt1(px(w.x)) + '" y="' + fmt1(py(w.y)) + '" width="' + fmt1(Math.max(0.3, w.w * sx)) + '" height="' + fmt1(Math.max(0.3, w.h * sy)) + '"/>';
      });
      (f.darkZones || []).forEach(function (dz) {
        svg += '<rect class="svg-dark" x="' + fmt1(px(dz.x)) + '" y="' + fmt1(py(dz.y)) + '" width="' + fmt1(dz.w * sx) + '" height="' + fmt1(dz.h * sy) + '"/>';
        svg += '<text class="svg-label small dark" x="' + fmt1(px(dz.x + dz.w / 2)) + '" y="' + fmt1(py(dz.y + dz.h / 2)) + '" text-anchor="middle">暗区</text>';
      });
      (f.entries || []).forEach(function (e, ei) {
        svg += '<circle class="svg-entry-dot" cx="' + fmt1(px(e.x)) + '" cy="' + fmt1(py(e.y)) + '" r="2.4"/>';
        svg += '<text class="svg-entry-code" x="' + fmt1(px(e.x)) + '" y="' + fmt1(py(e.y) + 1) + '" text-anchor="middle">' + (ei + 1) + '</text>';
      });
      (f.stairs || []).forEach(function (st) {
        svg += '<rect class="svg-stair" x="' + fmt1(px(st.x)) + '" y="' + fmt1(py(st.y)) + '" width="' + fmt1(Math.max(3, st.w * sx)) + '" height="' + fmt1(Math.max(3, st.h * sy)) + '"/>';
        svg += '<text class="svg-label small" x="' + fmt1(px(st.x + st.w / 2)) + '" y="' + fmt1(py(st.y + st.h / 2) + 1) + '" text-anchor="middle">梯</text>';
      });

      if (m.rescueObjective) (m.briefingAreas || []).forEach(function (area) {
        if (area.floor !== fi) return;
        svg += '<rect class="svg-brief-area" x="' + fmt1(px(area.x)) + '" y="' + fmt1(py(area.y)) +
          '" width="' + fmt1(area.w * sx) + '" height="' + fmt1(area.h * sy) + '"/>';
        svg += '<text class="svg-label" text-anchor="middle" x="' + fmt1(px(area.x + area.w / 2)) +
          '" y="' + fmt1(py(area.y + area.h / 2)) + '">' + esc(area.label) + '</text>';
      });
      var enemies = m.rescueObjective ? [] : (m.enemies || []).filter(function (e) { return (e.floor || 0) === fi; });
      enemies.forEach(function (e, ei) {
        var faint = ei >= armedMin;
        svg += '<polygon class="svg-intel ' + (faint ? 'faint' : '') + '" points="' +
          fmt1(px(e.x)) + ',' + fmt1(py(e.y) - 2.2) + ' ' + fmt1(px(e.x) + 2.2) + ',' + fmt1(py(e.y)) + ' ' +
          fmt1(px(e.x)) + ',' + fmt1(py(e.y) + 2.2) + ' ' + fmt1(px(e.x) - 2.2) + ',' + fmt1(py(e.y)) + '"/>';
      });

      marks.forEach(function (mk) {
        if ((mk.floor || 0) !== fi) return;
        svg += '<rect class="svg-hostage" x="' + fmt1(px(mk.x) - 2.4) + '" y="' + fmt1(py(mk.y) - 2.4) + '" width="4.8" height="4.8" rx="0.6"/>';
        svg += '<text class="svg-mark" x="' + fmt1(px(mk.x)) + '" y="' + fmt1(py(mk.y) + 1) + '">' + mk.text + '</text>';
        svg += '<text class="svg-label small" x="' + fmt1(px(mk.x)) + '" y="' + fmt1(py(mk.y) + 5.6) + '" text-anchor="middle">' + mk.label + '</text>';
      });

      svg += '<text class="svg-label small" x="2" y="6">N ↑</text>';
      svg += '</svg>';

      var floorName = String(f.name || '').replace(/^F\d+\s*·?\s*/, '');
      out += '<div class="recon-floor">' +
        '<div class="rf-head"><b>F' + (fi + 1) + '</b><span>' + esc(floorName) + '</span>' +
          (dark ? '<i class="rf-tag dark">暗区</i>' : '') +
          ((f.stairs || []).length ? '<i class="rf-tag stair">楼梯 ×' + f.stairs.length + '</i>' : '') +
        '</div>' + svg + '</div>';
    });
    return out;
  }

  function rarityLabel(r) { return r === 3 ? '收容级' : (r === 2 ? '稀有' : '普通'); }
  function costText(sp) {
    if (sp.permanent) return '占一个异常装备槽 · 永久配发 · 无维持成本';
    if (sp.costType === 'none') return '代价：无';
    if (sp.costType === 'pollution') return '结算前污染 +' + sp.cost + ' · 战后净化最多 10';
    if (sp.costType === 'injury') return '结算前旧伤 +' + sp.cost + ' · 战后休养最多 1';
    if (sp.costType === 'backlash') return '入场警戒 +' + sp.cost + '（基础值，受难度影响）';
    return '代价：未知';
  }

  /* ---------- 方案摘要 ---------- */
  function planSummaryRows() {
    var m = state.mission;
    var p = state.plan;
    var l = state.loadout;
    var primary = ENGINE.findEntry(m, p.primaryEntry);
    var secondary = ENGINE.findEntry(m, p.secondaryEntry);
    var formation = ENGINE.getFormation(p.formation);
    var timing = ENGINE.findTiming(p.timing);
    var tool = ENGINE.getTool(l.breachTool);
    var gearNames = ARSENAL.gear.filter(function (g) { return !!l.gear[g.id]; }).map(function (g) { return g.name; });
    var throwText = '不携带';
    if (p.throwable) {
      var tt = ENGINE.getThrowable(p.throwable.type);
      var labels = DEPTH_LABELS[m.id] || { near: '近区', far: '深区' };
      throwText = tt.name + ' ×' + p.throwable.count + ' · ' + (p.throwable.depth === 'far' ? '深区 · ' + labels.far : '近区 · ' + labels.near) + ' · ' + TIMING_LABEL[p.throwable.timing];
    }
    var support = [];
    if (p.sniper) support.push('狙击掩护');
    if (p.suppression) support.push('机枪压制');
    var posture = RUN.postureById(state.posture);
    var specials = (state.roster || buildRoster()).map(function (o) {
      var st = state.run.squad[o.id] || {};
      var sp = st.special ? RUN.specialById(st.special) : null;
      return sp ? o.callsign + ' · ' + sp.name : null;
    }).filter(Boolean);

    return [
      { k: '行动方针', v: posture.name },
      { k: '主突入点', v: primary ? primary.code + ' · ' + primary.label : '—' },
      { k: '支援入口', v: secondary ? secondary.code + ' · ' + secondary.label : '不设' },
      { k: '队形', v: formation.name },
      { k: '火力支援', v: support.length ? support.join(' / ') : '无' },
      { k: '投掷物', v: throwText },
      { k: '时机', v: timing.name },
      { k: '破门工具', v: tool.name },
      { k: '随身装备', v: gearNames.length ? gearNames.join(' / ') : '标准配置' },
      { k: '异常装备', v: specials.length ? specials.join(' / ') : '未装备' }
    ];
  }

  /* ---------- v3.10.0 作战计划屏 ----------
     全托管之后，这里是玩家唯一的决策界面：战中零输入，所有选择必须在开打前做完。
     两屏分组：战术（怎么进、怎么排、先清哪边）与节律（先打谁、什么时候撤/换弹）。
     每个开关都必须真的接到引擎，否则就是装饰品——对应字段全部在 engine.js 的 PLAN 里消费。 */

  var PLAN_PRIORITY = [
    { id: 'threat', label: '默认', hint: '按掩体、距离与击杀效率自动选', need: null },
    { id: 'task', label: '任务目标', hint: '看护 / 携体优先', need: 'task' },
    { id: 'armor', label: '装甲', hint: '甲壳与重甲优先', need: 'armor' },
    { id: 'volatile', label: '自爆', hint: '自爆单位优先', need: 'volatile' },
    { id: 'weak', label: '残血', hint: '能一轮打倒的优先', need: null }
  ];

  var PLAN_SWEEP = [
    { id: 'none', label: '就近', hint: '谁近打谁，不额外偏置' },
    { id: 'lr', label: '先左后右', hint: '从西侧往东推进' },
    { id: 'tb', label: '先上后下', hint: '从北侧往南压迫' },
    { id: 'near', label: '贴脸优先', hint: '优先解除最近威胁' }
  ];

  var PLAN_RETREAT_HP = [
    { v: 0, label: '不撤', hint: '打到最后一个' },
    { v: 35, label: '35%', hint: '两人跌破 35% 即脱离' },
    { v: 50, label: '50%', hint: '两人跌破 50% 即脱离' }
  ];

  var PLAN_RETREAT_LOSS = [
    { v: 0, label: '不设', hint: '按血量判断' },
    { v: 2, label: '减员 2', hint: '倒下两人即脱离' },
    { v: 3, label: '减员 3', hint: '倒下三人即脱离' }
  ];

  var PLAN_RELOAD = [
    { v: 0.25, label: '25%', hint: '压到最后一刻才换' },
    { v: 0.35, label: '35%', hint: '标准节奏' },
    { v: 0.50, label: '50%', hint: '有间隙就补，火力更连续' }
  ];

  var PLAN_GEAR = [
    { id: 'auto', label: '自动', hint: '由 AI 判断时机' },
    { id: 'pre', label: '破门前', hint: '突入前先扔' },
    { id: 'blocked', label: '受阻时', hint: '推进被卡住才用' },
    { id: 'last', label: '留到最后', hint: '关键时刻才动' }
  ];

  /* 任务里实际存在哪些目标类型：不存在的选项在面板上标灰，
     选了也不会生效——不如直接告诉玩家「这个任务没有装甲目标」。 */
  function planTargetAvail(m) {
    var av = { task: false, armor: false, volatile: false };
    (m.enemies || []).forEach(function (e) {
      if (e.behavior === 'guard' || e.behavior === 'escape') av.task = true;
      if (e.armorHp > 0 || (e.traits && e.traits.indexOf('armor') >= 0)) av.armor = true;
      if (e.traits && e.traits.indexOf('volatile') >= 0) av.volatile = true;
    });
    return av;
  }

  /* 计划字段兜底：autoPlan 只产出老字段，新字段在这里补默认值。
     单位约定：retreatHp 是百分比数值（35 表示 35%），reloadAt 是比例（0.35）。 */
  function ensurePlanFields(m) {
    var p = state.plan;
    if (!p) return;
    if (state.planMissionId !== (m && m.id)) {
      state.planMissionId = m && m.id;
      p.priority = 'threat';
      p.sweepOrder = 'none';
      p.retreatHp = 0;
      p.retreatLoss = 0;
      p.reloadAt = 0.35;
      p.gearWhen = 'auto';
    }
    if (!p.priority) p.priority = 'threat';
    if (!p.sweepOrder) p.sweepOrder = 'none';
    if (typeof p.retreatHp !== 'number') p.retreatHp = 0;
    if (typeof p.retreatLoss !== 'number') p.retreatLoss = 0;
    if (typeof p.reloadAt !== 'number') p.reloadAt = 0.35;
    if (!p.gearWhen) p.gearWhen = 'auto';
  }

  function pcChip(label, on, dim, key, val, hint) {
    return '<button class="pc-chip' + (on ? ' on' : '') + (dim ? ' dim' : '') +
      '" data-plan-key="' + key + '" data-plan-val="' + val + '"' +
      (hint ? ' title="' + esc(hint) + '"' : '') + '>' + esc(label) + '</button>';
  }

  function pcRow(title, note, chips) {
    return '<div class="pc-row">' +
      '<div class="pc-row-head"><span class="pc-row-title">' + esc(title) + '</span>' +
      (note ? '<span class="pc-row-note">' + esc(note) + '</span>' : '') + '</div>' +
      '<div class="pc-chips">' + chips + '</div></div>';
  }

  function renderPlanBody() {
    var m = state.mission;
    var p = state.plan;
    var host = $('plan-body');
    if (!m || !p || !host) return;

    var floors = m.floors || [];
    var floorN = floors.length || 1;
    var enemyN = (m.enemies || []).length;
    var objTitle = (m.objective && m.objective.title) || m.typeLabel || '行动';
    var entries = (floors[0] && floors[0].entries) || m.entries || [];
    var av = planTargetAvail(m);

    var h = '';

    /* 任务头：一眼看清这局是几层、几个敌人、打什么 */
    h += '<div class="pc-head">' +
      '<div class="pc-head-kicker">' + esc((m.codename || '行动') + ' · ' + (m.location || '')) + '</div>' +
      '<div class="pc-head-title">' + esc(objTitle) + '</div>' +
      '<div class="pc-head-stats">' +
      '<span><b>' + floorN + '</b> 层</span>' +
      '<span><b>' + enemyN + '</b> 名武装</span>' +
      '<span><b>' + (m.budget || '—') + '</b> 预算</span>' +
      '</div>' +
      '<div class="pc-head-tip">开打后无法下令。计划里没写到的，交给小队自己判断。</div>' +
      '</div>';

    /* ---------- 战术 ---------- */
    h += '<div class="pc-sec"><div class="pc-sec-title">战术 · 怎么进去</div>';

    var prim = '';
    entries.forEach(function (e) {
      prim += pcChip(e.code + ' ' + e.label, p.primaryEntry === e.id, false, 'primaryEntry', e.id,
        e.exposed ? '攀爬入口，暴露' : (e.door === 'steel' ? '钢制气闸，需破门工具' : ''));
    });
    h += pcRow('主攻入口', entries.length + ' 个可选', prim);

    var sec = pcChip('不设', !p.secondaryEntry, false, 'secondaryEntry', '', '集中兵力单点突入');
    entries.forEach(function (e) {
      if (e.id === p.primaryEntry) return;
      sec += pcChip(e.code + ' ' + e.label, p.secondaryEntry === e.id, false, 'secondaryEntry', e.id, '');
    });
    h += pcRow('支援入口', '分兵可夹击，但每处都变薄', sec);

    var fch = '';
    (DATA.FORMATIONS || []).forEach(function (f) {
      fch += pcChip(f.name, p.formation === f.id, false, 'formation', f.id, f.desc);
    });
    h += pcRow('队形', '', fch);

    var sch = '';
    PLAN_SWEEP.forEach(function (s) {
      sch += pcChip(s.label, p.sweepOrder === s.id, false, 'sweepOrder', s.id, s.hint);
    });
    h += pcRow('清扫顺序', '决定先压哪一侧', sch);
    h += '</div>';

    /* ---------- 节律 ---------- */
    h += '<div class="pc-sec"><div class="pc-sec-title">节律 · 怎么打</div>';

    var pch = '';
    PLAN_PRIORITY.forEach(function (o) {
      var dim = o.need && !av[o.need];
      pch += pcChip(o.label + (dim ? ' · 无' : ''), p.priority === o.id, dim, 'priority', o.id,
        dim ? '本任务没有这类目标，选了不生效' : o.hint);
    });
    h += pcRow('目标优先', '谁先挨打', pch);

    var rch = '';
    PLAN_RETREAT_HP.forEach(function (o) {
      rch += pcChip(o.label, p.retreatHp === o.v, false, 'retreatHp', String(o.v), o.hint);
    });
    h += pcRow('撤退阈值', '伤口到线就脱离', rch);

    var lch = '';
    PLAN_RETREAT_LOSS.forEach(function (o) {
      lch += pcChip(o.label, p.retreatLoss === o.v, false, 'retreatLoss', String(o.v), o.hint);
    });
    h += pcRow('减员撤退', '倒下几人就放弃', lch);

    var mch = '';
    PLAN_RELOAD.forEach(function (o) {
      mch += pcChip(o.label, p.reloadAt === o.v, false, 'reloadAt', String(o.v), o.hint);
    });
    h += pcRow('换弹阈值', '弹匣剩多少时补弹', mch);

    var gch = '';
    PLAN_GEAR.forEach(function (o) {
      gch += pcChip(o.label, p.gearWhen === o.id, false, 'gearWhen', o.id, o.hint);
    });
    h += pcRow('投掷时机', '', gch);
    h += '</div>';

    /* 底部提示：不撤 + 不设减员 = 打到全灭，风险要说清楚 */
    if (!p.retreatHp && !p.retreatLoss) {
      h += '<div class="pc-warn">未设撤退条件：小队只会在「仅剩两人且总血量低于三成」时自主脱离。</div>';
    }

    host.innerHTML = h;
    host.scrollTop = 0;
  }

  function applyPlanChip(key, raw) {
    var p = state.plan;
    if (!p) return;
    if (key === 'retreatHp' || key === 'retreatLoss') {
      p[key] = Number(raw) || 0;
    } else if (key === 'reloadAt') {
      p.reloadAt = Number(raw) || 0.35;
    } else {
      p[key] = raw;
    }
    /* 主攻与副入口不能是同一个：选了新的主攻，副入口若撞车就清空 */
    if (key === 'primaryEntry' && p.secondaryEntry === p.primaryEntry) p.secondaryEntry = null;
    AUDIO.click();
    renderPlanBody();
  }

  function rosterForDraft(draft) {
    return (draft ? draft.selectedIds : []).map(function (id, i) {
      var c = findMetaChar(id);
      return c ? characterToOperative(c, i) : null;
    }).filter(Boolean);
  }

  function draftRoster() { return rosterForDraft(state.prepDraft); }

  function savePreparation() {
    if (!state.run || !state.prepDraft) return;
    state.run.preparation = JSON.parse(JSON.stringify(state.prepDraft));
    saveRun();
  }

  function prepPreview() {
    var d = state.prepDraft;
    if (!d) return;
    state.deployRoster = draftRoster();
    state.posture = d.posture;
    regeneratePlan(true);
    ensurePlanFields(state.mission);
  }

  function prepNotice(text) {
    var el = $('prep-feedback');
    if (el) el.textContent = text || '';
  }

  function prepMemberCard(c) {
    var d = state.prepDraft;
    var slot = d.selectedIds.indexOf(c.id);
    var picked = slot >= 0;
    var support = RUN.isSupportChar(c);
    var st = state.run.squad[c.id];
    var blocked = support || !deployableChar(c) || (st && st.status !== 'ok');
    var injury = (st ? st.injury : c.injury) || 0;
    var hp = DATA.operatorMaxHp(c, injury);
    var reason = picked && blocked ? '移除失效队员' : support ? '场外支援' : blocked ? (c.status === 'kia' ? '已阵亡' : '不可出战') : '';
    return '<button class="prep-member' + (picked ? ' selected' : '') + '" data-prep-member="' + esc(c.id) + '" aria-pressed="' + picked + '"' + (blocked && !picked ? ' disabled' : '') + '>' +
      '<img src="' + portraitSrc(c) + '" alt=""' + portraitStyle(c) + '>' +
      '<span class="prep-member-body"><strong>' + esc(c.codename || c.name) + (c.elite ? ' <small class="prep-elite">精英</small>' : '') + '</strong>' +
      '<span>' + esc(c.role) + ' · Lv.' + (c.level || 1) + '</span>' +
      '<span class="prep-member-vitals">生命 ' + hp + (injury ? ' · 旧伤 ' + injury : '') + '</span>' +
      (reason ? '<span class="prep-selection">' + reason + '</span>' : '') + '</span>' +
      (picked && !blocked ? '<span class="prep-slot" aria-label="顺位 ' + (slot + 1) + '">' + (slot + 1) + '</span>' : '') + '</button>';
  }

  function preparationValidation() {
    var d = state.prepDraft;
    if (!d) return { ok: false, errors: ['准备草稿无效'] };
    // 第一页只验证选人，库存变动时仍能进入装备页修正。
    if (d.step === 0) {
      var rosterOnly = JSON.parse(JSON.stringify(d));
      rosterOnly.specials = {};
      rosterOnly.posture = 'stealth';
      return PREP.validate(rosterOnly, state.meta, state.run);
    }
    return PREP.validate(d, state.meta, state.run);
  }

  function prepPage(cards, step, pageSize) {
    var last = Math.max(0, Math.ceil(cards.length / pageSize) - 1);
    var page = Math.max(0, Math.min(state.prepPages[step], last));
    state.prepPages[step] = page;
    return {
      cards: cards.slice(page * pageSize, (page + 1) * pageSize).join(''),
      nav: last ? '<nav class="prep-pages" aria-label="' + (step === 0 ? '参战队员分页' : '异常装备分页') + '">' +
        '<button type="button" data-prep-page="-1"' + (page === 0 ? ' disabled' : '') + '>上一页</button>' +
        '<span aria-live="polite">' + (page + 1) + ' / ' + (last + 1) + '</span>' +
        '<button type="button" data-prep-page="1"' + (page === last ? ' disabled' : '') + '>下一页</button></nav>' : ''
    };
  }

  function renderPreparation() {
    var d = state.prepDraft, host = $('plan-body');
    if (!d || !host || !state.mission) return;
    var titles = ['参战队员', '异常装备', '作战方针'];
    var validation = preparationValidation();
    var html = '<div class="prep-progress" aria-label="战前整备步骤">' + titles.map(function (title, i) {
      return '<button class="prep-step' + (d.step === i ? ' current' : '') + (i < d.step ? ' done' : '') + '" data-prep-step="' + i + '"' + (i > d.completed ? ' disabled' : '') + (d.step === i ? ' aria-current="step"' : '') + '><b>' + (i + 1) + '</b><span>' + title + '</span></button>';
    }).join('') + '</div>';
    $('prep-context').textContent = RUN.difficultyById(state.run.difficulty).name + ' · ' + ((state.mission.floors || []).length || 1) + ' 层';
    if (d.step === 0) {
      var notes = '<p class="prep-note">新行动按队员伤势和污染预选编成，可手动调整。</p>';
      if (state.mission.contentBrief) notes += '<p class="prep-note" data-content-brief>' + esc(state.mission.contentBrief) + '</p>';
      if (state.mission.echoFloor != null) notes += '<p class="prep-note">' + esc('F' + (state.mission.echoFloor + 1) + ' · 回声壳信号。' + RUN.ECHO.hint) + '</p>';
      var sniper = RUN.sniperOf(state.meta);
      if (sniper) notes += '<p class="prep-note">场外狙击 · ' + esc(sniper.codename || sniper.name) + '</p>';
      var missing = d.selectedIds.filter(function (id) { return !findMetaChar(id); }).map(function (id) {
        return '<button class="prep-member selected" data-prep-member="' + esc(id) + '"><span class="prep-member-body"><strong>移除离队队员</strong></span></button>';
      });
      var rosterPage = prepPage(missing.concat(state.meta.characters.map(prepMemberCard)), 0, 6);
      html += '<div class="prep-roster' + (notes ? ' has-notes' : '') + '"><div class="prep-roster-main">' +
        '<div class="prep-list-head"><div class="prep-section-label">已选 <strong>' + d.selectedIds.length + '</strong> / 4</div>' + rosterPage.nav + '</div>' +
        '<div class="prep-member-grid">' + rosterPage.cards + '</div></div>' + (notes ? '<aside class="prep-notes">' + notes + '</aside>' : '') + '</div>';
    } else if (d.step === 1) {
      var roster = draftRoster();
      if (d.selectedIds.indexOf(state.prepOpId) < 0) state.prepOpId = d.selectedIds[0];
      var selectedOp = state.prepOpId;
      html += '<div class="prep-gear-layout"><div class="prep-wearers" aria-label="选择携带者">' + roster.map(function (o) {
        var item = d.specials[o.id] ? RUN.specialById(d.specials[o.id]) : null;
        return '<button class="prep-wearer' + (o.id === selectedOp ? ' selected' : '') + '" data-prep-wearer="' + esc(o.id) + '" aria-pressed="' + (o.id === selectedOp) + '"><b>' + esc((d.selectedIds.indexOf(o.id) + 1) + ' 号 · ' + o.codename) + '</b><span>' + (item ? esc(item.name) : '空槽') + '</span></button>';
      }).join('') + '<button class="btn ghost prep-clear" data-prep-clear>全队不携带</button></div><div class="prep-stock">';
      var items = PREP.availableItems(state.run).map(RUN.specialById).filter(Boolean);
      var gearCards = items.map(function (sp) {
        var id = sp.id;
        var owner = d.selectedIds.filter(function (opId) { return d.specials[opId] === id; })[0];
        var ownerSlot = owner ? d.selectedIds.indexOf(owner) + 1 : 0;
        var allocation = ownerSlot ? ' · ' + ownerSlot + ' 号携带' + (owner !== selectedOp ? '（可转交）' : '') : '';
        return '<button class="prep-item' + (d.specials[selectedOp] === id ? ' selected' : '') + '" data-prep-item="' + esc(id) + '" aria-pressed="' + (d.specials[selectedOp] === id) + '"><strong>' + esc(sp.code + ' · ' + sp.name) + '</strong><span>' + esc(sp.short) + '</span><small>' + esc(costText(sp)) + allocation + '</small></button>';
      });
      var gearPage = prepPage(gearCards, 1, 4);
      html += '<div class="prep-list-head"><button class="prep-item prep-none' + (!d.specials[selectedOp] ? ' selected' : '') +
        '" data-prep-item="" aria-pressed="' + !d.specials[selectedOp] + '">不携带</button>' + gearPage.nav + '</div>';
      html += items.length ? '<div class="prep-items">' + gearPage.cards + '</div>' : '<p class="prep-empty">暂无异常装备，可直接进入下一步。</p>';
      html += '</div></div>';
    } else {
      prepPreview();
      var preview = ENGINE.validatePlan(state.mission, state.plan, state.loadout, { realtime: true });
      var summary = planSummaryRows().filter(function (row) { return row.k === '随身装备'; })[0];
      var tool = ENGINE.getTool(state.loadout.breachTool);
      var entry = ENGINE.findEntry(state.mission, state.plan.primaryEntry);
      var budget = typeof state.mission.budget === 'number' ? state.mission.budget : 9;
      var toolText = entry && entry.type === 'window' ? '从窗口进入' : tool.name + ' · ' + tool.short;
      var directions = state.rescueDirections.map(function (dir) {
        var start = ENGINE.findEntry(state.mission, dir.primaryEntry);
        var selected = dir.id === state.plan.rescueDirection;
        var label = dir.label + (start ? ' · ' + start.code + ' ' + start.label : '');
        return '<li' + (selected ? ' class="chosen"' : '') + '><span>' + esc(label) + '</span>' +
          '<span>' + (dir.lead ? '简报线索 · ' : '') + (selected ? '<strong>小队首选</strong>' : '备选') + '</span></li>';
      }).join('');
      var routeBrief = directions ? '<ul class="prep-directions" aria-label="进场方向">' + directions + '</ul>' : '';
      html += '<div class="prep-postures">' + RUN.POSTURES.map(function (p) {
        return '<button class="prep-posture' + (d.posture === p.id ? ' selected' : '') + '" data-prep-posture="' + p.id + '" aria-pressed="' + (d.posture === p.id) + '"><strong>' + esc(p.name) + '</strong><span>' + esc(p.desc) + '</span><em>' + esc(p.detail) + '</em></button>';
      }).join('') + '</div><div class="prep-mission"><strong>任务：' + esc(state.mission.objective ? state.mission.objective.title : state.mission.op || '现场行动') + '</strong><p>' + esc(toolText) + '</p>' + routeBrief + '<p>' + esc(summary.v) + ' · 装备点 ' + RUN.costOf(state.loadout) + ' / ' + budget + '</p>' + (!preview.ok ? '<p>' + esc(preview.errors[0]) + '</p>' : '') + '</div>';
    }
    host.innerHTML = html;
    host.scrollTop = 0;
    prepNotice(validation.ok ? '' : validation.errors[0]);
    $('btn-plan-back').setAttribute('aria-label', d.step ? '上一步' : '返回大厅');
    $('btn-plan-cancel').textContent = '返回大厅';
    $('btn-plan-go').textContent = d.step === 2 ? '确认方案' : '下一步';
    $('btn-plan-go').disabled = !validation.ok || state.ordering;
    savePreparation();
  }

  function leavePreparation() {
    if (state.ordering) return;
    savePreparation();
    goLobby();
  }

  function preparationBack() {
    if (state.ordering) return;
    if (state.prepDraft && state.prepDraft.step > 0) {
      state.prepDraft.step--;
      renderPreparation();
    } else {
      leavePreparation();
    }
  }

  function preparationNext() {
    if (state.ordering || !state.prepDraft) return;
    var validation = preparationValidation();
    if (!validation.ok) { prepNotice(validation.errors[0]); return; }
    if (state.prepDraft.step < 2) {
      state.prepDraft.step++;
      state.prepDraft.completed = Math.max(state.prepDraft.completed, state.prepDraft.step);
      renderPreparation();
      return;
    }
    openDeploymentReview();
  }

  function deploymentCheck() {
    var run = state.run, node = state.node, draft = state.prepDraft;
    if (!run || run.status !== 'active' || run.pendingLoot || !node || !run.node ||
        node.id !== run.node.id || node.completed || (run.records && run.records[node.id]) ||
        !state.mission || !draft || draft.key !== preparationKey(run)) return '行动已失效，请返回大厅。';
    var validation = PREP.validate(draft, state.meta, run);
    if (!validation.ok) return validation.errors[0];
    prepPreview();
    var planCheck = ENGINE.validatePlan(state.mission, state.plan, state.loadout, { realtime: true });
    return planCheck.ok ? '' : planCheck.errors[0] || '自动方案生成失败。';
  }

  function openDeploymentReview(focusDifficulty) {
    var origin = currentScreen();
    if (state.ordering || (origin !== 'home' && origin !== 'plan')) return;
    var d = state.prepDraft;
    var issue = deploymentCheck();
    var roster = draftRoster();
    var risks = PREP.deploymentRisks(d, state.meta, state.run);
    var alerts = [];
    if (risks.missing && roster.length) alerts.push('缺员 ' + risks.missing + ' 人，本场仅有 ' + roster.length + ' 人出击。');
    if (risks.severe.length) alerts.push('重伤队员出击：' + roster.filter(function (o) {
      return risks.severe.indexOf(o.id) >= 0;
    }).map(function (o) { return o.codename || o.name || o.callsign; }).join('、') + '。');
    var riskBox = !issue && alerts.length ? '<div class="prep-confirm-risk"><strong>出击风险</strong><ul>' + alerts.map(function (alert) {
      return '<li>' + esc(alert) + '</li>';
    }).join('') + '</ul><label><input type="checkbox" data-prep-risk> 我已确认上述风险</label></div>' : '';
    var mission = state.mission;
    var objective = mission.objective && mission.objective.title || mission.typeLabel || mission.op || '现场行动';
    var gear = ['方案待调整'];
    if (!issue) {
      var tool = ENGINE.getTool(state.loadout.breachTool);
      gear = tool ? [tool.name] : [];
      ARSENAL.gear.forEach(function (g) { if (state.loadout.gear[g.id]) gear.push(g.name); });
      Object.keys(state.loadout.throwables).forEach(function (id) {
        var count = state.loadout.throwables[id], item = ENGINE.getThrowable(id);
        if (count > 0 && item) gear.push(item.name + ' ×' + count);
      });
    }
    var rows = roster.map(function (o) {
      var itemId = d.specials[o.id];
      var item = itemId && RUN.specialById(itemId);
      var injury = PREP.injuryOf(state.meta, state.run, o.id);
      return '<li data-confirm-member="' + esc(o.id) + '"><strong>' + esc(o.codename || o.name || o.callsign) + '</strong><span>' +
        (injury ? (injury >= PREP.SEVERE_INJURY ? '重伤 ' : '旧伤 ') + injury + '/6 · ' : '') + esc(item ? item.name : '无异常装备') + '</span></li>';
    }).join('');
    var currentDifficulty = RUN.difficultyById(state.run.difficulty).id;
    var difficultyButtons = RUN.DIFFICULTIES.map(function (difficulty) {
      return '<button type="button" class="btn ghost" data-review-difficulty="' + esc(difficulty.id) +
        '" aria-pressed="' + (difficulty.id === currentDifficulty) + '" title="' + esc(difficulty.desc) + '">' + esc(difficulty.name) + '</button>';
    }).join('');
    openModal('<div class="prep-confirm-body"><h3 id="prep-confirm-title">出击确认</h3>' +
      '<div class="prep-confirm-difficulty" role="group" aria-label="行动难度"><strong>行动难度</strong>' + difficultyButtons + '</div>' +
      '<p><strong>任务目标</strong> · ' + esc(objective) + '</p><p><strong>出击名单</strong> · ' + roster.length + '/4</p>' +
      (rows ? '<ul class="prep-confirm-list">' + rows + '</ul>' : '') +
      '<p><strong>自动配发</strong> · ' + esc(gear.join(' / ')) + '</p>' + riskBox +
      '<p class="prep-feedback" role="status" data-prep-launch-feedback' + (issue ? '' : ' hidden') + '>' + esc(issue) + '</p></div>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" data-prep-review>' +
      (origin === 'home' ? '返回大厅' : '返回整备') + '</button>' +
      (origin === 'home' ? '<button type="button" class="btn ghost" data-review-adjust>调整整备</button>' : '') +
      '<button type="button" class="btn primary" data-prep-launch' + (issue || alerts.length ? ' disabled' : '') + '>确认出击</button></div>', function (modal) {
      modal.classList.add('prep-confirm-modal');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'prep-confirm-title');
      modal.querySelector('[data-prep-review]').onclick = closeModal;
      var adjust = modal.querySelector('[data-review-adjust]');
      if (adjust) adjust.onclick = function () { closeModal(); openPlan(); };
      var launch = modal.querySelector('[data-prep-launch]');
      var risk = modal.querySelector('[data-prep-risk]');
      var riskKey = JSON.stringify(risks);
      modal.querySelectorAll('[data-review-difficulty]').forEach(function (button) {
        var id = button.getAttribute('data-review-difficulty');
        button.onclick = function () {
          if (!modal.isConnected || !modal.parentNode.classList.contains('open') ||
              state.ordering || currentScreen() !== origin || state.prepDraft !== d || id === currentDifficulty) return;
          AUDIO.click();
          if (!RUN.changeRunDifficulty(state.run, id, contentUpdates.content())) {
            var feedback = modal.querySelector('[data-prep-launch-feedback]');
            feedback.hidden = false;
            feedback.textContent = '暂时无法切换难度，请重试。';
            return;
          }
          state.node = state.run.node;
          state.mission = RUN.missionForNode(state.run, state.node, { autonomy: true });
          state.settings.difficulty = id;
          saveSettings();
          savePreparation();
          renderLobby();
          if (origin === 'plan') renderPreparation();
          openDeploymentReview(true);
        };
      });
      if (risk) risk.onchange = function () { launch.disabled = !risk.checked; };
      launch.onclick = function () {
        if (!modal.parentNode || !modal.parentNode.classList.contains('open') || launch.disabled ||
            state.ordering || currentScreen() !== origin || state.prepDraft !== d) return;
        var currentRisks = PREP.deploymentRisks(d, state.meta, state.run);
        if (JSON.stringify(currentRisks) !== riskKey || (risk && !risk.checked)) { openDeploymentReview(); return; }
        var error = confirmExecution();
        if (error) {
          var feedback = modal.querySelector('[data-prep-launch-feedback]');
          feedback.hidden = false;
          feedback.textContent = error;
        }
      };
      var focus = focusDifficulty ? '[data-review-difficulty][aria-pressed="true"]' : '[data-prep-review]';
      modal.querySelector(focus).focus();
    });
  }

  function openPlan() {
    if (!state.mission || !state.prepDraft) return;
    resetOrderSequence();
    renderPreparation();
    showScreen('plan');
  }


  /* 动效偏好：系统开了「减少动态效果」就跳过所有界面动画。
     只影响演出，不影响任何游戏状态——关掉动画游戏必须照常能玩。 */
  function motionOK() {
    return !(window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /* 下达序列：计划项逐条确认 → 整屏收束 → 交棒进战场。
     这是全托管下玩家唯一的一次操作，得让「我下了令」这件事看得见。
     克制口径：45ms/条 + 200ms 收束，五组约 430ms，不拖节奏。 */
  var orderSeqTimer = null;

  function playOrderSequence(done) {
    var host = $('plan-body');
    var btn = $('btn-plan-go');
    if (!host || !motionOK()) { done(); return; }
    /* 按「行」而不是「段」确认：一段里塞着三四个决策，整段一起亮会显得敷衍 */
    var rows = host.querySelectorAll('.pc-row');
    if (!rows.length) { done(); return; }
    if (btn) { btn.disabled = true; btn.textContent = '下达中…'; }
    var i = 0;
    (function step() {
      if (i >= rows.length) {
        host.classList.add('pc-order-done');
        orderSeqTimer = setTimeout(done, 200);
        return;
      }
      rows[i].classList.add('pc-order-ok');
      i++;
      orderSeqTimer = setTimeout(step, 38);
    })();
  }

  function confirmExecution() {
    var error = deploymentCheck();
    if (error) return error;
    var m = state.mission;

    var previousMeta = JSON.parse(JSON.stringify(state.meta));
    var previousRun = JSON.parse(JSON.stringify(state.run));
    var committed = PREP.commit(state.prepDraft, state.meta, state.run);
    if (!committed.ok) return committed.error || committed.errors[0];
    state.roster = buildRoster();
    syncRunSquad(state.run, state.roster);
    state.deployRoster = RUN.deployRoster(state.roster, state.run);
    var seed = (state.run ? state.run.seed : '') + '|' + m.id + '|' + Date.now() + '|' + Math.random();
    var opts = {
      specials: RUN.effectsFor(state.run, state.deployRoster),
      squad: state.run.squad,
      alert: state.run.alert || 0,
      difficulty: RUN.difficultyById(state.run.difficulty),
      realtime: true,
      hold: true,
      /* 4+1 槽位（步骤 4）：狙击手在场即自动支援 */
      sniper: RUN.sniperOf(state.meta)
    };
    /* v3.0：引擎返回实时会话句柄，战斗随帧推进，结束时才结算成完整结果 */
    var sim;
    try {
      sim = ENGINE.simulate(m, state.plan, state.loadout, seed, state.deployRoster, opts);
    } catch (e) {
      state.meta = previousMeta;
      state.run = previousRun;
      state.roster = buildRoster();
      return '暂时无法开始战斗，请重试。';
    }
    if (!sim.valid) {
      state.meta = previousMeta;
      state.run = previousRun;
      state.roster = buildRoster();
      return (sim.errors && sim.errors[0]) || '推演失败';
    }

    state.prepDraft.expired = true;
    RUN.saveMeta(state.meta);
    savePreparation();
    sim.planSummary = planSummaryRows();
    state.sim = sim;
    state.rtSession = sim;
    /* v3.5.3：战斗日志与字幕条已移除，事件只走战术层（特效 + 意图标签）。
       LOG 渲染层（log.js）保留给测试与平衡工具核对文案，UI 不再消费。 */
    state.debriefMission = m.id;
    state.debriefNode = state.node;
    state.debriefRecord = null;
    state.preMissionSquad = {};
    (state.deployRoster || []).forEach(function (o) {
      var st = state.run.squad[o.id] || {};
      state.preMissionSquad[o.id] = {
        pollution: st.pollution || 0,
        injury: st.injury || 0
      };
    });

    state.ordering = true;
    closeModal();
    playOrderSequence(function () {
      state.ordering = false;
      orderSeqTimer = null;
      startRealtime();
    });
  }

  /* 回到计划屏时清掉上一轮的下达残留，否则第二次进来所有区块都是高亮态 */
  function resetOrderSequence() {
    if (orderSeqTimer) { clearTimeout(orderSeqTimer); orderSeqTimer = null; }
    state.ordering = false;
    var host = $('plan-body');
    if (host) {
      host.classList.remove('pc-order-done');
      var on = host.querySelectorAll('.pc-order-ok');
      for (var i = 0; i < on.length; i++) on[i].classList.remove('pc-order-ok');
    }
    var btn = $('btn-plan-go');
    if (btn) { btn.disabled = false; btn.textContent = '确认方案'; }
  }

  function recordResult(sim) {
    if (!state.node) return;
    var rec = RUN.applyMissionResult(state.run, state.node, sim, state.meta);
    RUN.saveMeta(state.meta);
    saveRun();
    state.debriefRecord = rec;
    refreshRoster();
  }

  /* ---------- 战斗横幅 ---------- */
  var tacBannerTimer = null;

  function showTacBanner(text, tone) {
    var el = $('tac-banner');
    if (!el) return;
    el.textContent = text;
    el.className = 'tac-banner show' + (tone ? ' ' + tone : '');
    clearTimeout(tacBannerTimer);
    tacBannerTimer = setTimeout(function () { el.classList.remove('show'); }, 1600);
  }

  function hideTacBanner() {
    var el = $('tac-banner');
    if (el) el.className = 'tac-banner';
    clearTimeout(tacBannerTimer);
  }

  function updateTacBanner(event) {
    if (!event) return;
    var text = '';
    var tone = '';
    if (event.kind === 'breach') {
      text = '入口突破';
    } else if (event.kind === 'frag') {
      text = '破片投出';
      tone = 'alert';
    } else if (event.kind === 'throwable') {
      text = event.type === 'flash' ? '闪光投出'
        : event.type === 'smoke' ? '烟幕展开'
        : event.type === 'emp' ? '电磁脉冲'
        : event.type === 'frag' ? '破片投出'
        : '催泪扩散';
      tone = event.type === 'teargas' ? 'alert' : '';
    } else if (event.kind === 'echoInstability') {
      text = 'F' + (event.floor + 1) + ' · 回声壳失稳，可封存';
      tone = 'good';
    } else if (event.kind === 'phaseClamp') {
      text = '稳相夹生效 · ' + (event.callsign || '队员') + '继续封存';
      tone = 'good';
    } else if (event.kind === 'enemyVolley') {
      text = '敌方齐射';
      tone = 'alert';
    } else if (event.kind === 'engage') {
      if (event.result === 'down') {
        text = (event.targetShort || '目标') + ' 已清除';
        tone = 'good';
      }
    } else if (event.kind === 'armorBreak') {
      text = '甲壳碎裂';
      tone = 'good';
    } else if (event.kind === 'volatile') {
      text = '裂隙自爆';
      tone = 'alert';
    } else if (event.kind === 'lurkerReveal') {
      text = '潜伏体显现';
      tone = 'alert';
    } else if (event.kind === 'wound') {
      var hpLeft = Math.max(0, event.hp | 0);
      text = (event.callsign || '队员') + ' 受伤 −' + event.dmg + ' · ' + hpLeft + '/' + event.hpMax;
      tone = event.hp / event.hpMax <= 0.34 ? 'alert' : 'warn';
    } else if (event.kind === 'downed') {
      text = (event.callsign || '队员') + ' 倒地';
      tone = 'alert';
    } else if (event.kind === 'bleedout') {
      text = (event.callsign || '队员') + ' 阵亡';
      tone = 'alert';
    } else if (event.kind === 'revive') {
      text = (event.victimCallsign || '队员') + ' 已救起 · ' + event.hp + '/' + event.hpMax;
      tone = 'good';
    } else if (event.kind === 'coverHandoff' || event.kind === 'casualtyReassigned') {
      var receiver = (state.deployRoster || state.roster || []).find(function (o) { return o.id === event.opId; });
      var duty = event.kind === 'coverHandoff' ? '掩护' : (event.mode === 'aid' ? '救治' : '后送');
      text = (receiver && receiver.callsign || '队友') + ' 接手' + duty;
    } else if (event.kind === 'hostageFound') {
      text = '发现人质';
      tone = 'good';
    } else if (event.kind === 'hostageEscort') {
      text = '小队开始护送人质';
    } else if (event.kind === 'rescueSearchArea') {
      text = '小队转向另一搜索区域';
    } else if (event.kind === 'hostageExitChanged') {
      var exit = ENGINE.findEntry(state.mission, event.entryId);
      text = '护送出口' + (exit ? ' · ' + exit.code + ' ' + exit.label : '已选定');
    } else if (event.kind === 'hostageEscortLost') {
      text = '人质护送中断';
      tone = 'alert';
    } else if (event.kind === 'hostageExtracted') {
      text = '人质已安全撤出';
      tone = 'good';
    } else if (event.kind === 'casualtyEvacuated') {
      text = (event.callsign || '队员') + ' 已后送 · 重伤';
      tone = 'good';
    } else if (event.kind === 'cmd' && event.what === 'autoRetreat' && event.reason === 'casualty') {
      text = '伤员后送窗口将关闭 · 小队撤离';
      tone = 'alert';
    } else if (event.kind === 'medkit') {
      text = (event.callsign || '队员') + ' 治疗 +' + event.heal;
      tone = 'good';
    } else if (event.kind === 'casualty') {
      text = (event.callsign || '队员') + (event.severity === 'kia' ? ' 阵亡' : ' 倒地');
      tone = 'alert';
    } else if (event.kind === 'sniper') {
      if (event.result === 'hit') {
        text = '狙击命中';
        tone = 'good';
      }
    } else if (event.kind === 'clear') {
      text = '区域安全';
      tone = 'good';
    } else if (event.kind === 'capture') {
      text = '目标已控制';
      tone = 'good';
    } else if (event.kind === 'caseSecure') {
      text = '样本已回收';
      tone = 'good';
    } else if (event.kind === 'hvtFlee' || event.kind === 'escapeFlee') {
      text = '载体移动';
      tone = 'alert';
    } else if (event.kind === 'hostageDown' || event.kind === 'hvtDown') {
      text = '关键目标失能';
      tone = 'alert';
    } else if (event.kind === 'skill') {
      text = event.name || '专属技能';
      tone = 'good';
    }
    if (text) showTacBanner(text, tone);
  }

  /* ---------- v3.0 实时会话（步骤 3）：引擎 tick 直驱，BEATS 回放废弃 ---------- */
  function rtNow() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  function startRealtime() {
    if (state.playback && state.playback.rafId) cancelAnimationFrame(state.playback.rafId);
    var sim = state.rtSession;
    if (!sim) return;
    state.hud = {
      time: 0, shots: 0, round: 0,
      threat: 0,
      phase: 'standby',
      ops: {}, charge: {}, vitals: {},
      /* v3.10.0 计划执行进度：全托管下这是玩家唯一能「看见自己在指挥」的东西。
         prioIds 在开局算一次——优先目标由战前计划指定，战中不会变。 */
      plan: { breach: false, floors: 0, prioKilled: 0, prioTotal: 0, prioIds: [], retreat: false }
    };
    (function initPlanProgress() {
      var pp = state.plan || {};
      var ids = [];
      ((state.mission && state.mission.enemies) || []).forEach(function (e) {
        var hit = false;
        if (pp.priority === 'task') hit = (e.behavior === 'guard' || e.behavior === 'escape');
        else if (pp.priority === 'armor') hit = (e.armorHp > 0 || (e.traits || []).indexOf('armor') >= 0);
        else if (pp.priority === 'volatile') hit = (e.traits || []).indexOf('volatile') >= 0;
        if (hit) ids.push(e.id);
      });
      state.hud.plan.prioIds = ids;
      state.hud.plan.prioTotal = ids.length;
    })();
    var snap0 = sim.snapshot();
    state.hud.threat = (snap0.enemies || []).length;
    (state.deployRoster || state.roster || SQUAD).forEach(function (o) {
      state.hud.ops[o.id] = 'ok';
      var chargeMax = skillChargeMax(o.skill);
      state.hud.charge[o.id] = {
        charge: chargeMax ? (o.skill.timing === 'breach' ? chargeMax : 2) : 0,
        max: chargeMax
      };
      var pre = state.preMissionSquad && state.preMissionSquad[o.id];
      state.hud.vitals[o.id] = {
        pollution: pre ? pre.pollution : 0,
        injury: pre ? pre.injury : 0,
        hp: DATA.operatorMaxHp(o, pre ? (pre.injury || 0) : 0),
        hpMax: DATA.operatorMaxHp(o, pre ? (pre.injury || 0) : 0)
      };
    });
    state.playback = { rt: true, speed: 1, done: false, paused: false, lastTs: 0, hudAcc: 0, lastViewAt: -Infinity, rafId: null, cameraAt: -Infinity };
    /* 宏观指令 UI 态（步骤 5）：与引擎 rtCmd 同步 */
    var cmds = sim.commands ? sim.commands() : null;
    state.cmdUi = {
      posture: cmds ? cmds.posture : 'balanced',
      focusId: null,
      retreat: false,
      gear: cmds ? cmds.gear : {},
      focusMode: false,
      containMode: false,
      containId: null,
      containLabel: '',
      pendingGear: null
    };

    var m = state.mission || {};
    if ($('tac-op')) {
      $('tac-op').textContent = m.op || m.codename || '行动';
      $('tac-op').title = [m.op, m.codename].filter(Boolean).join(' · ');
    }
    renderTacStatus('观战', 'live');
    if ($('tac-clock')) $('tac-clock').textContent = '00:00';
    if ($('tac-floor')) $('tac-floor').textContent = 'F1/' + (((m.floors || []).length) || 1);
    if ($('tac-progress-fill')) $('tac-progress-fill').style.width = '0%';
    if ($('btn-pause')) { $('btn-pause').textContent = '暂停'; $('btn-pause').disabled = false; }
    if ($('btn-speed')) { $('btn-speed').disabled = false; $('btn-speed').textContent = '1×'; }
    if ($('btn-to-report')) $('btn-to-report').classList.add('hidden');
    hideTacBanner();
    var hint = $('tac-focus-hint');
    if (hint) hint.classList.add('hidden');

    $('screen-tac').classList.remove('battle-ended');
    showScreen('tac');
    /* 每局开舱门，但进去就是关着的——战场优先 */
    setDock(false);
    renderTacOps();
    renderTacBar();
    renderCmdPanel();
    AUDIO.ambientOn();

    if (state.tac && state.tac.destroy) state.tac.destroy();
    state.tacEvent = null;
    state.tac = (TAC && $('tac-view'))
      ? TAC.create($('tac-view'), sim, state.plan, state.mission)
      : null;

    /* 焦点选靶：点击敌方单位 → 标记集火 */
    var viewEl = $('tac-view');
    if (viewEl && !viewEl._pickBound) {
      viewEl._pickBound = true;
      viewEl.addEventListener('click', function (ev) {
        var ui = state.cmdUi;
        if (!ui || (!ui.focusMode && !ui.containMode)) return;
        /* 单位 g 只带 data-id（旧代码找 data-eid，导致集火点选一直落空）。 */
        var node = ev.target && ev.target.closest ? ev.target.closest('.tac-unit[data-id]') : null;
        if (!node) return;
        if (ui.containMode) pickContain(node.getAttribute('data-id'));
        else pickFocus(node.getAttribute('data-id'));
      });
    }

    state.playback.lastTs = rtNow();
    state.playback.rafId = requestAnimationFrame(rtFrame);
    /* 无头探针快进钩子（ui-probe / bench） */
    try {
      window.CQB_RT = {
        session: sim,
        finishAll: function () {
          while (!sim.done()) sim.step(0.05);
          finishPlayback(true);
        }
      };
    } catch (err) { /* non-browser */ }
  }

  /* 焦点标记：选靶模式 → 点击敌人 → 集火（再次点击取消） */
  function pickFocus(enemyId) {
    var ses = state.rtSession;
    var ui = state.cmdUi;
    if (!ses || !ui) return;
    if (!ui.focusMode) return;
    var ok = ses.setFocus(enemyId);
    if (!ok) { toast('该目标不可标记'); return; }
    ui.focusId = enemyId;
    ui.focusMode = false;
    var hint = $('tac-focus-hint');
    if (hint) hint.classList.add('hidden');
    AUDIO.click();
    renderCmdPanel();
  }

  /* 收容指派：选中一个已打残或已震晕的目标，最近的队员会走过去封存 */
  function pickContain(enemyId) {
    var ses = state.rtSession;
    var ui = state.cmdUi;
    if (!ses || !ui) return;
    var ok = ses.setContain(enemyId);
    if (!ok) { toast('该目标不能收容：需打残（血量 ≤2）或先震晕'); return; }
    var cmds = ses.commands ? ses.commands() : null;
    ui.containId = enemyId;
    ui.containLabel = (cmds && cmds.containLabel) || '';
    ui.containMode = false;
    var hint = $('tac-focus-hint');
    if (hint) hint.classList.add('hidden');
    AUDIO.click();
    renderCmdPanel();
  }

  function toggleContainMode() {
    var ui = state.cmdUi;
    if (!ui) return;
    if (ui.containId) {
      if (state.rtSession) state.rtSession.setContain(null);
      ui.containId = null;
      ui.containLabel = '';
      ui.containMode = false;
      var h0 = $('tac-focus-hint');
      if (h0) h0.classList.add('hidden');
      renderCmdPanel();
      return;
    }
    ui.containMode = !ui.containMode;
    if (ui.containMode && ui.focusMode) ui.focusMode = false;
    var h = $('tac-focus-hint');
    if (h) {
      h.textContent = ui.containMode ? '点击可收容目标（已打残或已震晕）' : '点击敌方单位，标记集火目标';
      h.classList.toggle('hidden', !ui.containMode);
    }
    renderCmdPanel();
  }

  function toggleFocusMode() {
    var ui = state.cmdUi;
    if (!ui) return;
    if (ui.focusId) {
      if (state.rtSession) state.rtSession.setFocus(null);
      ui.focusId = null;
      ui.focusMode = false;
      var hint = $('tac-focus-hint');
      if (hint) hint.classList.add('hidden');
      renderCmdPanel();
      return;
    }
    ui.focusMode = !ui.focusMode;
    var h = $('tac-focus-hint');
    if (h) h.classList.toggle('hidden', !ui.focusMode);
    renderCmdPanel();
  }

  /* 主循环：每帧 step 引擎 → drain 事件 → 特效/日志/HUD → 状态直驱渲染 */
  function rtFrame(ts) {
    var pb = state.playback;
    if (!pb || !pb.rt || pb.done) return;
    var dt = (ts - pb.lastTs) / 1000;
    pb.lastTs = ts;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.3) dt = 0.05;   /* 后台切回/断帧保护，防大步跳变 */

    var ses = state.rtSession;
    if (ses && !pb.paused) {
      /* 命中顿帧：渲染层给出剩余毫秒，期间冻结引擎推进。
         旧版只冻结回放插值层，实时制每帧直驱位置，顿帧实际上没生效。 */
      var frozen = (state.tac && state.tac.freezeRemaining) ? state.tac.freezeRemaining() : 0;
      if (frozen <= 0) {
        ses.step(dt * pb.speed);
        var evts = ses.drain();
        for (var i = 0; i < evts.length; i++) rtDeliver(evts[i]);
      }
    }

    if (ses) pb.hudAcc += dt;
    /* 逻辑按原步长推进。战术图接收约 30 次快照/秒，单位仍逐帧插值。
       暂停时只低频同步指令标记与队员状态。 */
    if (ses && (ts - pb.lastViewAt >= (pb.paused ? 100 : 32) || ses.done())) {
      pb.lastViewAt = ts;
      state.hud.time = ses.elapsed();
      var hudDue = pb.hudAcc >= 0.4;
      var tac = state.tac;
      var snapNow = hudDue || (tac && tac.syncState) ? ses.snapshot() : null;
      if (hudDue) {
        pb.hudAcc = 0;
        (snapNow.operators || []).forEach(function (o) {
          if (o.chargeMax && state.hud.charge[o.id]) {
            state.hud.charge[o.id] = { charge: o.charge, max: o.chargeMax };
          }
          if (state.hud.vitals[o.id] && o.status === 'ok') {
            state.hud.vitals[o.id].hp = o.hp;
            state.hud.vitals[o.id].hpMax = o.hpMax;
          }
        });
        renderSkillRail();
      }
      renderHud();
      if (tac && tac.syncState && snapNow) {
        tac.syncState(snapNow);
        /* 收容指令以引擎为准：目标被打死/站起来时引擎自己撤销，界面跟着撤；
           反过来（引擎有值而界面还没跟上）也在这里补，避免出现「引擎在派人、
           界面却写着收容」的错位。只在真变化时重绘。 */
        var cui = state.cmdUi;
        if (cui && snapNow.cmd) {
          var eid = snapNow.cmd.containId || null;
          if (cui.containId !== eid) {
            cui.containId = eid;
            cui.containLabel = eid ? (snapNow.cmd.containLabel || '') : '';
            if (!eid) cui.containMode = false;
            renderCmdPanel();
          }
        }
      }
    }

    if (state.rtSession && state.rtSession.done()) {
      finishPlayback(false);
      return;
    }
    pb.rafId = requestAnimationFrame(rtFrame);
  }

  function observeTransition(event) {
    var key = event.kind;
    var retreat = key === 'cmd' && event.what === 'autoRetreat';
    if (key !== 'downed' && key !== 'hostageFound' && key !== 'hostageEscortLost' &&
        key !== 'hostageExtracted' && !retreat) return;
    var tac = state.tac, pb = state.playback, session = state.rtSession;
    if (!tac || !tac.setViewFloor || !pb || !session) return;
    var now = session.elapsed();
    if (now < pb.cameraAt + 3) return;
    var floor = event.floor;
    if (!Number.isInteger(floor) && event.opId) {
      var actor = session.snapshot().operators.find(function (o) { return o.id === event.opId; });
      if (actor) floor = actor.floor;
    }
    if (!Number.isInteger(floor)) return;
    var view = tac.getView();
    if (view && view.floor !== floor) {
      tac.setViewFloor(floor);
      pb.cameraAt = now;
    }
  }

  /* 单事件 → 特效 + HUD + 音效（实时链路的每拍派发） */
  function rtDeliver(e) {
    if (!e) return;
    observeTransition(e);
    if (state.tac) {
      state.tacEvent = e;
      state.tac.handleEvent(e);
    }
    if (e.kind === 'cmd' && e.what === 'autoRetreat' && state.cmdUi) {
      state.cmdUi.retreat = true;
      renderCmdPanel();
    }
    updateTacBanner(e);
    updateHudFromEvent(e);
    playLineSound({ event: e, kind: e.kind === 'radio' ? 'radio' : 'prose', important: false });
  }

  /* ---------- 指挥舱（v3.9.0） ----------
     右栏 224px 常驻改成可收起的浮层：战场吃满整宽，收起态只留顶栏一条读数
     （4 根血条 + 可用人数）。地图区域的尺寸保持固定。 */
  var dockOpen = false;

  function setDock(open) {
    var dock = $('tac-dock');
    if (!dock) return;
    open = !!open;
    dockOpen = open;
    dock.classList.toggle('open', open);
    dock.setAttribute('aria-hidden', open ? 'false' : 'true');
    var scrim = $('tac-dock-scrim');
    if (scrim) scrim.hidden = !open;
    var btn = $('tac-dock-toggle');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      renderCmdPanel();
      AUDIO.click();
    }
  }

  function toggleDock() { setDock(!dockOpen); }

  function renderTacStatus(label, status) {
    var badge = $('tac-live');
    if (!badge) return;
    badge.dataset.status = status;
    badge.lastElementChild.textContent = label;
  }

  function togglePause() {
    var pb = state.playback;
    if (!pb || pb.done) return;
    if (pb.paused) {
      pb.paused = false;
      pb.lastTs = rtNow();   /* 恢复时重置帧基线，避免暂停时长计入 dt */
      $('btn-pause').textContent = '暂停';
      renderTacStatus('观战', 'live');
    } else {
      pb.paused = true;
      $('btn-pause').textContent = '继续';
      renderTacStatus('已暂停', 'paused');
      /* 暂停时展开面板，方便查看小队与作战计划。 */
      setDock(true);
    }
    /* v3.5.4：暂停时把头顶意图标签冻住。暂停态的 rAF 不再刷新快照，
       若不冻结，非常驻标签会被 1.6 秒定时器清掉且无人补，暂停画面反而丢了信息。 */
    pb.lastViewAt = -Infinity;
    if (state.tac && state.tac.setFrozen) state.tac.setFrozen(pb.paused);
    renderCmdPanel();
  }

  /* 队员极简卡（决策 #32）：正方形头像 + 细血条；技能就绪呼吸光；
     倒地红边闪烁；阵亡灰暗打叉。点击弹完整详情。 */
  function renderSkillRail() {
    renderTacOps();
  }

  /* 队员卡：建一次骨架，之后只改变化字段（v3.8.2）。
     旧版每 400ms 用 innerHTML 重建整排卡片，代价有两层：
     1) `.op-mini.ready img` 的 2.1s 呼吸光每次被打回 0%，玩家看到的是
        2.5Hz 的闪烁而不是呼吸；倒地红边（1.15s）同理，节奏全乱；
     2) 每 0.4 秒重建约 40 个节点并让浏览器重新走一遍 img 解码与布局。
     重建只在「换人/换职业」这类结构变化时发生，用签名字符串判定。 */
  function renderTacOps() {
    var el = $('tac-ops');
    if (!el) return;
    var roster = (state.deployRoster || state.roster || SQUAD).slice(0, 4);
    var sig = roster.map(function (o) {
      return o.id + '|' + (o.cls || '') + '|' + (CHARS && CHARS.hueOf ? CHARS.hueOf(o) : 0) +
        '|' + (o.skill && o.skill.timing || '');
    }).join(',');

    if (el._sig !== sig) {
      el.innerHTML = roster.map(function (o) {
        return '<button type="button" class="op-mini" data-op-sheet="' + esc(o.id) + '">' +
          '<img src="' + portraitSrc(o) + '" alt=""' + portraitStyle(o) + '>' +
          '<span class="om-body">' +
            '<span class="om-top"><span class="om-name"></span>' +
              '<span class="om-role"></span>' +
              '<span class="om-state"></span></span>' +
            '<span class="om-vitals"><span class="om-hp"><i></i></span><span class="hp-value om-hp-value"></span></span>' +
            '<span class="om-skill"></span>' +
            (o.skill && o.skill.timing === 'passive' ? '' : '<span class="om-charge"><i></i></span>') +
          '</span>' +
        '</button>';
      }).join('');
      el._sig = sig;
      var nodes = el.querySelectorAll('.op-mini');
      var cards = {};
      roster.forEach(function (o, i) {
        var root = nodes[i];
        if (!root) return;
        cards[o.id] = {
          root: root,
          name: root.querySelector('.om-name'),
          role: root.querySelector('.om-role'),
          stateEl: root.querySelector('.om-state'),
          hpBox: root.querySelector('.om-hp'),
          hpFill: root.querySelector('.om-hp i'),
          hpValue: root.querySelector('.om-hp-value'),
          skill: root.querySelector('.om-skill'),
          chargeFill: root.querySelector('.om-charge i')
        };
      });
      el._cards = cards;
    }

    var cards = el._cards || {};
    roster.forEach(function (o) {
      var c = cards[o.id];
      if (!c) return;
      var st = (state.hud && state.hud.ops ? state.hud.ops[o.id] : 'ok') || 'ok';
      var chargeInfo = (state.hud && state.hud.charge && state.hud.charge[o.id]) || null;
      var cmax = c.chargeFill ? ((chargeInfo && chargeInfo.max) || skillChargeMax(o.skill)) : 0;
      var cval = chargeInfo ? chargeInfo.charge : 0;
      var cpct = cmax > 0 ? Math.min(100, Math.round(cval / cmax * 100)) : 0;
      var ready = cmax > 0 && cval >= cmax && st === 'ok';
      var vitals = (state.hud && state.hud.vitals && state.hud.vitals[o.id]) || { hp: DATA.operatorMaxHp(o, o.injury || 0), hpMax: DATA.operatorMaxHp(o, o.injury || 0) };
      var hpNow = typeof vitals.hp === 'number' ? vitals.hp : (DATA.operatorMaxHp(o, o.injury || 0));
      var hpTop = vitals.hpMax || DATA.operatorMaxHp(o, o.injury || 0);
      var hpPct = st === 'kia' ? 0 : Math.max(0, Math.min(100, Math.round(hpNow / hpTop * 100)));
      var tone = hpPct <= 34 ? ' low' : (hpPct <= 66 ? ' mid' : '');
      var statusText = st === 'kia' ? 'KIA' : (st === 'downed' ? 'DOWN' : (st === 'wia' ? 'WIA' : ''));
      var skillName = o.skill ? o.skill.name + (o.skill.timing === 'passive' ? ' · 被动' : '') : '无专属技能';

      /* 写同一个字符串也会触发样式重算，所以每处都比对后再写 */
      var cls = 'op-mini ' + st + (ready ? ' ready' : '');
      if (c.root.className !== cls) c.root.className = cls;
      var tip = o.callsign + ' · ' + skillName;
      if (c.root.title !== tip) c.root.title = tip;
      if (c.name.textContent !== o.callsign) c.name.textContent = o.callsign;
      if (c.role.textContent !== o.role) c.role.textContent = o.role;
      if (c.stateEl.textContent !== statusText) c.stateEl.textContent = statusText;
      var stCls = 'om-state ' + st;
      if (c.stateEl.className !== stCls) c.stateEl.className = stCls;
      var hpCls = 'om-hp' + tone;
      if (c.hpBox.className !== hpCls) c.hpBox.className = hpCls;
      var hpW = hpPct + '%';
      if (c.hpFill.style.width !== hpW) c.hpFill.style.width = hpW;
      var hpLabel = DATA.hpText(st === 'kia' || st === 'downed' ? 0 : hpNow, hpTop);
      if (c.hpValue.textContent !== hpLabel) c.hpValue.textContent = hpLabel;
      var chW = cpct + '%';
      if (c.chargeFill && c.chargeFill.style.width !== chW) c.chargeFill.style.width = chW;
      if (c.skill.textContent !== skillName) c.skill.textContent = skillName;
    });

    renderDockMeters(roster);
  }

  /* 收起态读数：4 根竖条按血量高低起落，+ N/4 可用人数。
     箱子关着也要能判断「谁快倒了」——不然玩家每 3 秒开一次舱。 */
  function renderDockMeters(roster) {
    var host = $('dock-meters');
    if (!host) return;
    if (host._n !== roster.length) {
      host.innerHTML = roster.map(function () { return '<span class="dm-unit"><i></i><b class="hp-value"></b></span>'; }).join('');
      host._n = roster.length;
      host._els = host.querySelectorAll('.dm-unit');
    }
    var els = host._els || [];
    var alive = 0, anyDown = false;
    roster.forEach(function (o, i) {
      var el = els[i];
      if (!el) return;
      var st = (state.hud && state.hud.ops ? state.hud.ops[o.id] : 'ok') || 'ok';
      var vitals = (state.hud && state.hud.vitals && state.hud.vitals[o.id]) || null;
      var hpNow = vitals && typeof vitals.hp === 'number' ? vitals.hp : (DATA.operatorMaxHp(o, o.injury || 0));
      var hpTop = (vitals && vitals.hpMax) || DATA.operatorMaxHp(o, o.injury || 0);
      var pct = st === 'kia' ? 0 : Math.max(0, Math.min(100, Math.round(hpNow / hpTop * 100)));
      if (st === 'ok') alive++;
      if (st !== 'ok') anyDown = true;
      var cls = st === 'kia' ? 'down' : (st === 'downed' ? 'down' : (pct <= 34 ? 'low' : (pct <= 66 ? 'mid' : '')));
      var dmClass = 'dm-unit ' + cls;
      if (el.className !== dmClass) el.className = dmClass;
      var dmLabel = DATA.hpText(st === 'kia' || st === 'downed' ? 0 : hpNow, hpTop);
      if (el.lastElementChild.textContent !== dmLabel) el.lastElementChild.textContent = dmLabel;
      var h = pct + '%';
      if (el.style.getPropertyValue('--hp') !== h) el.style.setProperty('--hp', h);
    });
    var live = $('dock-live');
    if (live) {
      var txt = alive + '/' + roster.length;
      if (live.textContent !== txt) live.textContent = txt;
      var lc = anyDown ? 'dt-live ' + (alive >= 2 ? 'hurt' : 'miss') : 'dt-live';
      if (live.className !== lc) live.className = lc;
    }
  }

  function renderHud() {
    renderTacBar();
  }

  /* 顶部控制条：时钟 / 楼层 / 进度（原终端读数区已并入） */
  /* v3.10.0 计划执行条：把战前的每一条选择变成一格可勾选的进度。
     完成变亮，撤退触发变红划掉。这是全托管下玩家能看到的「我的决定在生效」。
     只重绘变化的那一格——它挂在每帧路径上，整条 innerHTML 重建会让
     CSS 过渡每次被打回 0%，看到的是闪烁不是过渡。 */
  function renderPlanbar() {
    var host = $('tac-planbar');
    var h = state.hud;
    if (!host || !h) return;
    var p = state.plan || {};
    var pl = h.plan || {};
    var totalF = ((state.mission && state.mission.floors) || []).length || 1;

    var items = [];
    var prim = ENGINE.findEntry(state.mission, p.primaryEntry);
    items.push({ id: 'breach', k: prim ? prim.code + ' 门突入' : '突入', on: !!pl.breach });
    if (p.priority && p.priority !== 'threat' && pl.prioTotal) {
      items.push({
        id: 'prio',
        k: (PLAN_LABEL_PRIO[p.priority] || '优先') + ' ' + pl.prioKilled + '/' + pl.prioTotal,
        on: pl.prioKilled >= pl.prioTotal
      });
    }
    items.push({
      id: 'floor',
      k: '肃清楼层 ' + Math.min(pl.floors || 0, totalF) + '/' + totalF,
      on: pl.floors >= totalF
    });
    if (p.retreatHp || p.retreatLoss) {
      items.push({ id: 'ret', k: pl.retreat ? '已脱离' : '未触撤', on: false, bad: !!pl.retreat });
    }

    var sig = items.map(function (it) { return it.id + (it.on ? '1' : '0') + (it.bad ? 'b' : '') + it.k; }).join('|');
    if (host._sig === sig) return;
    host._sig = sig;
    host.innerHTML = items.map(function (it) {
      return '<span class="pb-item' + (it.on ? ' on' : '') + (it.bad ? ' bad' : '') +
        '"><i aria-hidden="true"></i>' + esc(it.k) + '</span>';
    }).join('');
  }

  function renderTacBar() {
    var h = state.hud;
    if (!h) return;
    renderPlanbar();
    var timeText = fmtClock(h.time);
    var clock = $('tac-clock');
    if (clock && clock.textContent !== timeText) clock.textContent = timeText;

    var ses = state.rtSession;
    var prog = $('tac-progress-fill');
    if (prog && ses) {
      var pct = Math.min(100, Math.round(ses.elapsed() / Math.max(1, ses.timeLimit()) * 100));
      if (h._pct !== pct) {
        h._pct = pct;
        prog.style.width = pct + '%';
      }
    }
    var floorEl = $('tac-floor');
    if (floorEl) {
      var view = state.tac && state.tac.getView ? state.tac.getView() : null;
      var fno = (view && typeof view.floor === 'number' ? view.floor : 0) + 1;
      var total = ((state.mission && state.mission.floors) || []).length || 1;
      var txt = 'F' + fno + '/' + total;
      if (floorEl.textContent !== txt) {
        floorEl.textContent = txt;
        flipFloorNo(floorEl);
      }
    }
  }

  /* 楼层号翻牌：换层时数字从上滑入，配合地图的淡入让「上去了」有明确的一拍 */
  function flipFloorNo(el) {
    if (!el || !el.classList || !motionOK()) return;
    el.classList.remove('flip');
    /* 强制重排：不加这句，连续两次切层之间类名移除和添加在同一帧，
       动画不会重播，第二次换层就没有翻牌效果。 */
    void el.offsetWidth;
    el.classList.add('flip');
  }

  /* ---------- 宏观指令面板（右列第三段） ---------- */
  var GEAR_LABEL = { flash: '闪光', smoke: '烟雾', frag: '破片', emp: 'EMP', teargas: '催泪' };

  /* v3.10.0 全托管：战中原有的姿态/焦点/道具/撤退四组指令整块取消。
     这里改成「计划回执」——把玩家在战前下的选择原样列出来，
     暂停时能确认计划正在执行，但改不了。要改就回战前。 */
  var PLAN_LABEL_SWEEP = { none: '就近', lr: '先左后右', tb: '先上后下', near: '贴脸优先' };
  var PLAN_LABEL_PRIO = { threat: '默认威胁', task: '任务目标', armor: '装甲', volatile: '自爆', weak: '残血' };
  var PLAN_LABEL_GEAR = { auto: '自动', pre: '破门前', blocked: '受阻时', last: '留到最后' };

  function renderCmdPanel() {
    var host = $('cmd-readout');
    if (!host) return;
    var p = state.plan || {};
    var rows = [];
    function push(k, v) {
      if (!v) return;
      rows.push('<div class="cr-row"><span class="cr-k">' + esc(k) +
        '</span><span class="cr-v">' + esc(v) + '</span></div>');
    }
    var primary = ENGINE.findEntry(state.mission, p.primaryEntry);
    var secondary = ENGINE.findEntry(state.mission, p.secondaryEntry);
    var formation = ENGINE.getFormation(p.formation);
    push('主攻', primary ? primary.code + ' ' + primary.label : '—');
    push('支援', secondary ? secondary.code + ' ' + secondary.label : '不设');
    push('队形', formation ? formation.name : '—');
    push('清扫', PLAN_LABEL_SWEEP[p.sweepOrder] || '就近');
    push('优先', PLAN_LABEL_PRIO[p.priority] || '默认威胁');
    var ret = [];
    if (p.retreatHp) ret.push('血量 ' + p.retreatHp + '%');
    if (p.retreatLoss) ret.push('减员 ' + p.retreatLoss);
    push('撤退', ret.length ? ret.join(' / ') : '不设');
    push('换弹', Math.round((typeof p.reloadAt === 'number' ? p.reloadAt : 0.35) * 100) + '%');
    push('投掷', PLAN_LABEL_GEAR[p.gearWhen] || '自动');
    host.innerHTML = rows.join('');
  }

  /* 指令执行：全部经引擎会话接口，恢复后按决策拍生效 */
  function issueCmd(type, id) {
    var ses = state.rtSession;
    var ui = state.cmdUi;
    if (!ses || !ui) return;
    if (type === 'posture') {
      ui.posture = ses.setPosture(id);
    } else if (type === 'gear') {
      ui.pendingGear = id;
      renderCmdPanel();
      return;
    } else if (type === 'gear-op') {
      var type2 = ui.pendingGear;
      if (!type2) return;
      var res = ses.gearOrder(id, type2, ui.focusId || null);
      if (!res.ok) { toast(res.msg || '指令无法执行'); return; }
      ui.gear = ses.commands().gear;
      ui.pendingGear = null;
    } else if (type === 'retreat') {
      ui.retreat = ses.setRetreat(!ui.retreat);
    }
    AUDIO.click();
    renderCmdPanel();
  }

  var PHASE_LABEL = {
    standby: '待命 · 链路静默',
    approach: '接敌前 · 入口集结',
    breach: '突入 · 破门作业',
    fight: '交火 · 压制推进',
    clear: '清场 · 区域确认',
    exfil: '撤离 · 情报回收'
  };

  function setPhase(p) {
    if (!state.hud || !p) return;
    if (state.hud.phase === p) return;
    state.hud.phase = p;
  }

  function updateHudFromEvent(e) {
    var h = state.hud;
    if (!h || !e) return;
    if (typeof e.round === 'number' && e.round > 0) h.round = e.round;
    /* 肃清进度与当前查看的楼层分别显示。引擎每个楼层只发一次事件。 */
    if (e.kind === 'floorClear') {
      showTacBanner('F' + (e.floor + 1) + ' 肃清 · 补给完成', 'good');
      if (h.plan) h.plan.floors++;
    }
    /* 计划执行进度：突入、优先目标击杀、自主撤退三个节点 */
    if (h.plan) {
      if (e.kind === 'breach') h.plan.breach = true;
      if (e.kind === 'engage' && e.result === 'down' && e.targetId &&
        (h.plan.prioIds || []).indexOf(e.targetId) >= 0) {
        h.plan.prioKilled = (h.plan.prioKilled || 0) + 1;
      }
      if (e.kind === 'cmd' && e.what === 'autoRetreat') h.plan.retreat = true;
    }
    if (e.kind === 'engage' && e.shots) h.shots += e.shots;
    if (e.kind === 'radio' && e.key === 'suppress') h.shots += 20;

      /* 威胁计数：击倒、自爆、技能清场各扣一次 */
      if (e.kind === 'engage' && e.result === 'down') dropThreat(1);
      if (e.kind === 'frag' && e.killedIds) dropThreat(e.killedIds.length);
      if (e.kind === 'sniper' && e.result === 'hit') dropThreat(1);
      if (e.kind === 'volatile') dropThreat(1);
      if (e.kind === 'skill' && e.downIds) dropThreat(e.downIds.length);

      if (e.kind === 'breach' || e.kind === 'entry' || e.kind === 'radio' && e.key === 'stack') setPhase('breach');
      else if (e.kind === 'engage' || e.kind === 'enemyVolley' || e.kind === 'sniper' ||
               e.kind === 'throwable' || e.kind === 'frag' || e.kind === 'casualty' ||
               e.kind === 'wound' || e.kind === 'downed' || e.kind === 'revive') setPhase('fight');
      else if (e.kind === 'clear' || e.kind === 'capture' || e.kind === 'caseSecure') setPhase('clear');
      else if (e.kind === 'end') setPhase('exfil');

      if (e.kind === 'wound' || e.kind === 'medkit') {
        var vw = h.vitals && h.vitals[e.opId];
        if (vw) { vw.hp = e.hp; vw.hpMax = e.hpMax; }
        h.ops[e.opId] = 'ok';
        renderSkillRail();
      }
      if (e.kind === 'downed') {
        h.ops[e.opId] = 'downed';
        var vd = h.vitals && h.vitals[e.opId];
        if (vd) { vd.hp = 0; }
        renderSkillRail();
      }
      if (e.kind === 'casualtyEvacuated') {
        h.ops[e.opId] = 'wia';
        renderSkillRail();
      }
      if (e.kind === 'bleedout') {
        h.ops[e.opId] = 'kia';
        renderSkillRail();
      }
      if (e.kind === 'revive') {
        h.ops[e.victimId] = 'ok';
        var vr = h.vitals && h.vitals[e.victimId];
        if (vr) { vr.hp = e.hp; vr.hpMax = e.hpMax; }
        renderSkillRail();
      }
      if (e.kind === 'casualty') {
        h.ops[e.opId] = e.severity;
        renderSkillRail();
      }
      if (e.kind === 'charge' && Array.isArray(e.charges)) {
        e.charges.forEach(function (c) {
          h.charge[c.opId] = { charge: c.charge || 0, max: c.chargeMax || 0 };
        });
        renderSkillRail();
      }
      if (e.kind === 'skill') {
        var ci = h.charge[e.opId];
        if (ci) {
          ci.charge = 0;
          if (e.timing === 'breach') ci.max = 0;
        }
        renderSkillRail();
      }
      if (e.kind === 'end' && state.sim && state.sim.stats) {
        h.shots = state.sim.stats.roundsFired;
        (state.sim.stats.operatorStates || []).forEach(function (o) {
          if (o.id) h.ops[o.id] = o.status;
        });
      }
  renderHud();
  }

  function dropThreat(n) {
    var h = state.hud;
    if (!h || !n) return;
    h.threat = Math.max(0, (h.threat || 0) - n);
  }

  function gunKind(opId) {
    var list = state.deployRoster || state.roster || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id !== opId) continue;
      var w = list[i].weapon;
      if (w === '冲锋枪' || w === 'smg') return 'smg';
      if (w === '手枪' || w === 'pistol') return 'pistol';
      return 'rifle';
    }
    return 'rifle';
  }

  function playLineSound(line) {
    if (!state.settings.sound) return;
    var e = line.event;
    if (line.kind === 'radio') {
      if (line.important) AUDIO.radio(true);
      else AUDIO.comms();
    }
    if (!e) return;

    switch (e.kind) {
      case 'breach':
        AUDIO.breach();
        break;
      case 'entry':
      case 'advance':
        AUDIO.step();
        break;
      case 'move':
        if (e.side === 'op') AUDIO.step();
        else if (e.reason === 'charge' || e.reason === 'rout') AUDIO.step();
        break;
      case 'drag':
        AUDIO.step();
        break;
      case 'engage': {
        var kind = gunKind(e.opId);
        /* v3.13.0：判定侧已改成单发，声音仍按「一串三发」给，
           否则每次开火只有一声孤零零的枪响，反而更像回合制。 */
        var volleys = 3;
        if (e.result === 'jam' || e.result === 'dry') {
          AUDIO.click();
        } else if (e.result === 'armor') {
          AUDIO.shot(kind);
          AUDIO.armor();
        } else if (e.result === 'miss') {
          AUDIO.burst(volleys, kind);
          AUDIO.whiz();
        } else {
          AUDIO.burst(volleys, kind);
          AUDIO.flesh();
        }
        break;
      }
      case 'enemyShot':
        /* 敌人打偏：画面有弹道，声音也必须有，否则「隐形开火」只解决一半 */
        AUDIO.enemyShot();
        break;
      case 'enemyVolley':
        AUDIO.burst(Math.min(3, (e.shooterIds || []).length), 'enemy');
        AUDIO.whiz();
        break;
      case 'sniper':
        if (e.result === 'hit') { AUDIO.shot('rifle'); AUDIO.flesh(); }
        break;
      case 'sniperShot':
        /* 4+1 狙击支援：场外一发，音效比队员射击更重 */
        AUDIO.shot('rifle');
        if (e.result === 'kill' || e.result === 'pin') AUDIO.flesh();
        break;
      case 'sniperReady':
        AUDIO.click();
        break;
      case 'skill':
        AUDIO.skill();
        break;
      case 'armorBreak':
        AUDIO.armor();
        break;
      case 'volatile':
      case 'frag':
        AUDIO.breach();
        AUDIO.armor();
        screenImpact(e.kind === 'volatile');
        break;
      case 'throwable':
        if (e.type === 'flash' || e.type === 'emp') {
          AUDIO.flash();
          AUDIO.stun();
        } else {
          AUDIO.comms();
        }
        break;
      case 'lurkerReveal':
        AUDIO.alarm();
        break;
      case 'casualty':
        AUDIO.casualty();
        AUDIO.flesh();
        screenImpact(false);
        break;
      case 'medkit':
        AUDIO.tick();
        break;
      case 'hostageDown':
      case 'hvtDown':
      case 'hvtEscaped':
      case 'escapeDone':
        AUDIO.alarm();
        screenImpact(true);
        break;
      case 'end':
        if (e.success) AUDIO.success();
        else AUDIO.fail();
        break;
      default:
        break;
    }
  }


  function finishPlayback(fromSkip) {
    var pb = state.playback;
    if (!pb || pb.done) return;
    pb.done = true;

    /* 实时会话收尾：结算成完整结果，补投尾段事件，登记战绩 */
    if (pb.rt) {
      if (pb.rafId) cancelAnimationFrame(pb.rafId);
      pb.rafId = null;
      var ses = state.rtSession;
      if (ses) {
        var result = ses.result();
        var tail = ses.drain();
        for (var ti = 0; ti < tail.length; ti++) rtDeliver(tail[ti]);
        state.sim = result;
        state.rtSession = null;
        recordResult(result);
        try { window.CQB_RT = null; } catch (err) { /* non-browser */ }
      }
    }
    $('btn-pause').disabled = true;
    renderTacStatus('已结束', 'done');
    $('screen-tac').classList.add('battle-ended');
    hideTacBanner();
    AUDIO.ambientOff();

    var stats = state.sim.stats;
    state.hud.time = stats.time;
    state.hud.shots = stats.roundsFired;
    if (state.hud.plan && stats.enemiesTotal > 0 && stats.enemiesDown === stats.enemiesTotal) {
      state.hud.plan.floors = ((state.mission && state.mission.floors) || []).length || 1;
    }
    (stats.operatorStates || []).forEach(function (o) {
      if (o.id) state.hud.ops[o.id] = o.status;
    });
    /* 战后状态卡要显示「本局结束时剩多少血」，不能用战役层状态重建——
       那里已经是结算后的旧伤数据，血量会被抹掉 */
    var endStates = {};
    (stats.operatorStates || []).forEach(function (s) { if (s.id) endStates[s.id] = s; });
    (state.deployRoster || state.roster || []).forEach(function (o) {
      var st = state.run && state.run.squad ? state.run.squad[o.id] : null;
      var os = endStates[o.id];
      var pre = state.preMissionSquad && state.preMissionSquad[o.id];
      var startHp = DATA.operatorMaxHp(o, pre ? (pre.injury || 0) : 0);
      state.hud.vitals[o.id] = {
        pollution: st ? (st.pollution || 0) : 0,
        injury: st ? (st.injury || 0) : 0,
        hp: os && typeof os.hp === 'number' ? os.hp : startHp,
        hpMax: os && os.hpMax ? os.hpMax : startHp
      };
    });
    renderHud();
    renderSkillRail();

    if (state.tac) state.tac.finalize(stats);

    $('btn-to-report').classList.remove('hidden');
    $('btn-speed').disabled = true;

    if (fromSkip) {
      if (stats.success) AUDIO.success();
      else AUDIO.fail();
    }
  }

  /* ---------- 战后报告（决策 #29：删复盘标签，只留结算 + 人员与装备） ---------- */
  function showDebriefFromSim() {
    state.debriefMission = state.mission.id;
    state.debriefNode = state.node;
    state.debriefRecord = state.node ? state.run.records[state.node.id] : null;
    state.debriefTab = 'result';
    state.aarFresh = true;
    renderDebrief();
    showScreen('debrief');
    playDebriefEntry();
  }

  /* 战报错峰入场：只在这一屏第一次打开时播。
     切页签会重渲染 innerHTML，如果挂在渲染里就会每次切都闪一遍。 */
  function playDebriefEntry() {
    if (!state.aarFresh) return;
    state.aarFresh = false;
    var body = $('debrief-body');
    if (!body || !motionOK()) return;
    var blocks = body.querySelectorAll(
      '.result-banner, #aar-slot, .debrief-tabs, .tab-pane:not(.hidden) > *');
    for (var i = 0; i < blocks.length; i++) {
      blocks[i].style.setProperty('--i', String(i));
      blocks[i].classList.add('aar-in');
    }
  }

  var REPORT_REASON = {
    '目标完成': '收容目标达成，区域控制恢复。',
    '人质未能生还': '人质未能生还，救援行动失败。',
    '情报被带离': '样本被携带体带离，回收失败。',
    '目标死亡': '收容目标死亡，活体收容失败。',
    '目标逃脱': '收容目标脱离控制。',
    '清剿超时，残敌仍具威胁': '清剿窗口耗尽，残存收容体仍具威胁。',
    '人质或目标死亡': '人质或收容目标死亡。',
    '人质在破片手雷中死亡。': '破片覆盖人质所在区域，人质死亡。',
    /* 曾出现同键两条，后者恒定覆盖前者且构建报 duplicate-object-key；只留生效的那条。 */
    '抓捕目标在破片手雷中死亡。': '破片覆盖收容目标所在区域，目标死亡。',
    '小队主动撤离，目标未达成': '小队主动脱离接触，行动未能收尾。',
    '行动失败': '行动未达成预定目标。'
  };

  function reportReason(reason) {
    if (!reason) return '无可用结论。';
    return REPORT_REASON[reason] || reason;
  }

  function specialCostLines(costs, opStates) {
    if (!costs) return '';
    var names = {};
    (opStates || []).forEach(function (o) { names[o.id] = o.callsign; });
    var parts = [];
    Object.keys(costs.pollution || {}).forEach(function (id) {
      parts.push((names[id] || id) + ' 污染 +' + costs.pollution[id]);
    });
    Object.keys(costs.injury || {}).forEach(function (id) {
      parts.push((names[id] || id) + ' 伤势 +' + costs.injury[id]);
    });
    if (costs.backlash) parts.push('收容反噬 · 警戒 +' + costs.backlash);
    return parts.map(function (t) { return '<li class="warn">' + esc(t) + '</li>'; }).join('');
  }

  function renderDebrief() {
    var m = state.mission;
    if (!m) return;
    var sim = (state.sim && state.sim.mission && state.sim.mission.id === state.debriefMission) ? state.sim : null;
    var rec = state.debriefRecord;
    var stats = sim ? sim.stats : (rec ? rec.stats : null);
    if (!stats) {
      toast('没有可用的行动记录');
      return;
    }
    var node = state.debriefNode || state.node || {};
    var diff = RUN.difficultyById(state.run.difficulty);
    var success = !!stats.success;
    var grade = stats.grade || (success ? 'B' : 'F');
    var statusLabel = success ? '任务完成' : '任务未完成';
    var kiaCount = stats.kia || 0, downedCount = stats.downed || 0;
    var personnel = kiaCount || downedCount ?
      [kiaCount ? kiaCount + ' 人阵亡' : '', downedCount ? downedCount + ' 人倒地' : ''].filter(Boolean).join(' · ') : '全员返回';
    if (stats.casualtyEvacuated) personnel += ' · ' + stats.casualtyEvacuated + ' 人重伤撤出';

    var primaryStats =
      statCell('用时', fmtClock(stats.time)) +
      statCell('清除收容体', stats.enemiesDown + ' <small>/ ' + stats.enemiesTotal + '</small>') +
      statCell('全队失血', (stats.hpLost || 0) + ' <small>点</small>');

    var statsHtml =
      statCell('耗弹', stats.roundsFired + ' <small>/ ' + stats.initialRounds + ' 发</small>') +
      statCell('命中', stats.hits + ' <small>次</small>') +
      statCell('现场收容', (stats.contained || 0) + ' <small>具</small>' +
        (stats.samples ? ' · 样本 ' + stats.samples : '')) +
      statCell('突入噪音', stats.noise === 0 ? '无声' : stats.noise);
    if (stats.downed) statsHtml += statCell('倒地', stats.downed + ' <small>人</small>');
    if (stats.casualtyEvacuated) statsHtml += statCell('重伤撤出', stats.casualtyEvacuated + ' <small>人</small>');
    if (stats.kia) statsHtml += statCell('阵亡', stats.kia + ' <small>人</small>');

    if (stats.hostage) statsHtml += statCell('人质', ({ safe: '安全', extracted: '已撤出', dead: '死亡' })[stats.hostage] || '未撤出');
    if (stats.hvt) {
      var hvtText = stats.hvt === 'captured' ? '已控制' : stats.hvt === 'killed' ? '死亡' : stats.hvt === 'escaped' ? '逃脱' : '—';
      statsHtml += statCell('载体状态', hvtText);
    }
    if (stats.sniper && (stats.sniper.shots || stats.sniper.kills)) {
      statsHtml += statCell('狙击支援',
        stats.sniper.shots + ' <small>发</small> ' + stats.sniper.kills + ' <small>杀</small>' +
        (stats.sniper.bossDown ? ' · BOSS' : '') +
        (stats.sniper.pins ? ' · 压制 ' + stats.sniper.pins : ''));
    }

    var flags = (stats.flags || []).map(function (f) {
      return '<li class="' + (f.tone || 'info') + '">' + esc(f.text) + '</li>';
    }).join('');

    var ops = (stats.operatorStates || []).map(function (o) {
      var cls = o.status === 'kia' ? 'kia' :
        (o.status === 'downed' ? 'downed' : (o.status === 'wia' ? 'wia' : 'ok'));
      var hasHp = typeof o.hp === 'number' && o.hpMax;
      var hpTxt = hasHp ? (o.hp + '/' + o.hpMax) : '—';
      var hpLow = hasHp && o.hp / o.hpMax <= 0.34;
      var statusText = o.casualtyEvacuated ? '重伤撤出' : (ROLE_LABEL[o.status] || o.status);
      return '<tr>' +
        '<td class="name">' + esc(o.callsign) +
          (o.name ? '<span class="op-name">' + esc(o.name) + '</span>' : '') + '</td>' +
        '<td>' + esc(o.role) + '</td>' +
        '<td class="' + cls + '">' + esc(statusText) + '</td>' +
        '<td class="hp-cell' + (hpLow ? ' low' : '') + '">' + hpTxt + '</td>' +
        '<td>' + o.shots + '</td>' +
        '<td>' + o.hits + '</td>' +
      '</tr>';
    }).join('');

    var specialNotes = (stats.specialNotes || []).map(function (n) {
      return '<li>' + esc(n) + '</li>';
    }).join('');
    var skillCasts = (stats.skillCasts || []).map(function (sc) {
      return '<li class="good">' + esc(sc.callsign) + ' · 专属技能「' + esc(sc.name) + '」· ' + esc(qualityName(sc.quality)) + '</li>';
    }).join('');
    if (!specialNotes && !skillCasts) specialNotes = '<li class="info">本场未触发异常装备或专属技能。</li>';
    specialNotes += skillCasts;
    specialNotes += specialCostLines(stats.specialCosts, stats.operatorStates);

    var consequences = [];
    if (rec && rec.rewards && rec.rewards.intel) consequences.push('情报点 +' + rec.rewards.intel);
    if (rec && rec.notes) rec.notes.forEach(function (n) { consequences.push(n); });
    consequences.push('区域警戒 ' + (state.run.alert || 0));
    if (state.run.pendingLoot) consequences.push('战利品待领取');
    var consequenceHtml = consequences.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('');

    var resultHtml =
      '<div class="stat-grid">' + statsHtml + '</div>' +
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">行动结算</h3></div>' +
        '<div class="panel-body"><ul class="flag-list">' + consequenceHtml + '</ul></div>' +
      '</div>' +
      (flags ? '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">关键因素</h3></div>' +
        '<div class="panel-body"><ul class="flag-list">' + flags + '</ul></div>' +
      '</div>' : '');

    var rosterHtml =
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">人员状态</h3></div>' +
        '<div class="panel-body">' +
          '<table class="op-table"><thead><tr><th>呼号 / 姓名</th><th>角色</th><th>状态</th><th>血量</th><th>射击</th><th>命中</th></tr></thead>' +
          '<tbody>' + ops + '</tbody></table>' +
        '</div>' +
      '</div>' +
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">装备与技能记录</h3></div>' +
        '<div class="panel-body"><ul class="flag-list">' + specialNotes + '</ul></div>' +
      '</div>';

    $('debrief-body').innerHTML =
      '<div class="result-banner ' + (success ? 'success' : 'fail') + '">' +
        '<div class="result-top">' +
          '<div class="grade-box"><span class="g">' + esc(grade) + '</span><span class="g-label">评级</span></div>' +
          '<div class="result-info">' +
            '<div class="result-kicker">' + esc(m.op || node.title || '行动') + ' · ' + esc(diff.name) + '</div>' +
            '<div class="result-outcomes"><div><span>任务结果</span><h2 class="result-title">' + statusLabel + '</h2></div>' +
              '<div><span>人员结果</span><p class="result-personnel">' + esc(personnel) + '</p></div></div>' +
            '<p class="result-reason">' + esc(reportReason(stats.reason)) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="stat-grid headline-stats">' + primaryStats + '</div>' +
      '</div>' +
      '<div class="debrief-tabs">' +
        segTabsHTML('debrief', state.debriefTab === 'roster' ? 'roster' : 'result', [
          { id: 'result', label: '战果' },
          { id: 'roster', label: '人员与装备' }
        ]) +
      '</div>' +
      '<div class="debrief-grid">' +
        '<div class="tab-pane debrief-pane-result' + (state.debriefTab === 'roster' ? ' hidden' : '') + '">' + resultHtml + '</div>' +
        '<div class="tab-pane debrief-pane-roster' + (state.debriefTab === 'roster' ? '' : ' hidden') + '">' + rosterHtml + '</div>' +
      '</div>' +
      '<div id="aar-slot"></div>';

    var returnBtn = $('btn-return');
    if (returnBtn) returnBtn.textContent = '返回行动大厅';

    /* 有高光时才挂载回放。切页签保留已挂载的回放。 */
    var slot = $('aar-slot');
    if (slot) {
      slot.innerHTML = '';
      if (window.CQBAar && window.CQBAar.mount) {
        window.CQBAar.mount(slot, stats, m);
      }
    }

    var body = $('debrief-body');
    body.scrollTop = 0;
  }

  function statCell(k, v) {
    return '<div class="stat"><span class="k">' + esc(k) + '</span><span class="v">' + v + '</span></div>';
  }

  /* ---------- 战利品与整备 ---------- */
  function finishNodeFlow() {
    state.sim = null;
    state.node = null;
    state.mission = null;
    state.rtSession = null;
    state.playback = null;
    goLobby();
  }

  function openLootModal() {
    var loot = state.run.pendingLoot;
    if (!loot) { finishNodeFlow(); return; }
    var choices = loot.choices.map(function (id) { return RUN.specialById(id); }).filter(Boolean);
    var armory = state.meta.armory || [];
    var cards = choices.map(function (sp) {
      /* 后期池子见底时会补入已拥有的件：明确标出来并说明折算规则，
         不要让玩家以为自己捡到了第二件。 */
      var dup = armory.indexOf(sp.id) >= 0;
      return '<button class="loot-card r' + sp.rarity + (dup ? ' dup' : '') + '" data-loot="' + sp.id + '">' +
        '<div class="loot-top"><span class="loot-code">' + esc(sp.code) + '</span>' +
          '<span class="loot-rarity">' + rarityLabel(sp.rarity) + '</span>' +
          (dup ? '<span class="loot-dup-tag">已持有 · 折算情报 +3</span>' : '') +
        '</div>' +
        '<div class="loot-name">' + esc(sp.name) + '</div>' +
        '<div class="loot-source">' + esc(sp.source) + ' · ' + esc(sp.theme) + '</div>' +
        '<div class="loot-ability">词条「' + esc(sp.ability) + '」</div>' +
        '<div class="loot-desc">' + esc(sp.desc) + '</div>' +
        '<div class="loot-cost">' + esc(costText(sp)) + '</div>' +
      '</button>';
    }).join('');

    var reroll = state.meta.intel >= 1
      ? '<button class="btn ghost small" data-reroll>重掷 · 1 情报点</button>'
      : '<button class="btn ghost small" disabled>重掷 · 情报点不足</button>';

    openModal(
      '<div class="modal-kicker">SALVAGE / 异常装备回收</div>' +
      '<h3>选择一件战利品</h3>' +
      '<p>从现场回收的异常装备中选一件。选择后解锁蓝图，并分配给一名队员；未分配的会进入小队库存。已持有的件折算为情报点。</p>' +
      '<div class="loot-grid">' + cards + '</div>' +
      '<div class="loot-actions">' + reroll + '<span class="fine">当前情报点 ' + state.meta.intel + '</span></div>',
      function (modal) {
        var root = $('modal-root');
        root.onclick = null;
        modal.querySelectorAll('[data-loot]').forEach(function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-loot');
            var res = RUN.pickLoot(state.run, state.meta, id);
            RUN.saveMeta(state.meta);
            saveRun();
            closeModal();
            if (res && res.duplicate) {
              toast('《' + res.sp.name + '》已在军械库，折算情报点 +' + res.intel);
              renderHome();
              finishNodeFlow();
              return;
            }
            openAssignModal(id);
          };
        });
        var rr = modal.querySelector('[data-reroll]');
        if (rr) {
          rr.onclick = function () {
            if (state.meta.intel < 1) return;
            state.meta.intel -= 1;
            state.run.pendingLoot.choices = RUN.makeLootChoices(state.run, state.meta, loot.tier);
            RUN.saveMeta(state.meta);
            saveRun();
            closeModal();
            openLootModal();
          };
        }
      }
    );
  }

  function openAssignModal(itemId) {
    var sp = RUN.specialById(itemId);
    if (!sp) { finishNodeFlow(); return; }
    var roster = state.roster || buildRoster();
    var buttons = roster.map(function (o) {
      var st = state.run.squad[o.id] || {};
      var current = st.special ? RUN.specialLabel(st.special) : '空槽';
      var disabled = st.status === 'kia' ? ' disabled' : '';
      return '<button class="assign-op" data-assign="' + o.id + '"' + disabled + '>' +
        '<span class="ao-name">' + esc(o.callsign) + ' · ' + esc(o.codename || o.name) + '</span>' +
        '<span class="ao-current">' + (st.status === 'kia' ? '阵亡' : '当前：' + esc(current)) + '</span>' +
      '</button>';
    }).join('');

    openModal(
      '<div class="modal-kicker">ASSIGN / 分配异常装备</div>' +
      '<h3>' + esc(sp.code + ' ' + sp.name) + '</h3>' +
      '<p>词条「' + esc(sp.ability) + '」· ' + esc(sp.short) + '<br>' + esc(sp.desc) + '</p>' +
      '<div class="assign-list">' + buttons + '</div>' +
      '<div class="modal-actions"><button class="btn ghost" data-hold>暂存到库存</button></div>',
      function (modal) {
        var root = $('modal-root');
        root.onclick = null;
        modal.querySelectorAll('[data-assign]').forEach(function (btn) {
          btn.onclick = function () {
            RUN.assignSpecial(state.run, btn.getAttribute('data-assign'), itemId);
            saveRun();
            closeModal();
            renderHome();
            finishNodeFlow();
          };
        });
        modal.querySelector('[data-hold]').onclick = function () {
          closeModal();
          renderHome();
          finishNodeFlow();
        };
      }
    );
  }

  function openPrep() {
    if (state.run && state.run.status === 'active') { openNodeMission(state.run.node); }
    else { startAction(); }
  }

  function openLegacyArmory() {
    var roster = state.roster || buildRoster();
    var rows = roster.map(function (o) {
      var st = state.run.squad[o.id] || {};
      var sp = st.special ? RUN.specialById(st.special) : null;
      return '<button class="prep-row" data-op="' + o.id + '"' + (st.status === 'kia' ? ' disabled' : '') + '>' +
        '<img src="' + portraitSrc(o) + '" alt=""' + portraitStyle(o) + '>' +
        '<span class="pr-main"><b>' + esc(o.callsign) + ' · ' + esc(o.codename || o.name) + '</b><span>' + (sp ? sp.code + ' ' + sp.name : '空槽') + '</span></span>' +
        '<span class="pr-state">' + (st.status === 'kia' ? '阵亡' : st.status === 'wia' ? '停职' : '可部署') + '</span>' +
      '</button>';
    }).join('');

    var inv = state.run.inventory.length
      ? state.run.inventory.map(function (id) {
          var sp = RUN.specialById(id);
          return sp ? '<span class="inv-chip">' + esc(sp.code + ' ' + sp.name) + '</span>' : '';
        }).join('')
      : '<span class="fine">库存为空</span>';

    openModal(
      '<div class="modal-kicker">ARMORY / 整备</div>' +
      '<h3>分配异常装备</h3>' +
      '<p>每名队员 1 个特殊槽。特殊装备不占常规预算，整局保留；点击队员更换或卸下。</p>' +
      '<div class="prep-list">' + rows + '</div>' +
      '<div class="inv-box"><div class="inv-title">库存</div>' + inv + '</div>' +
      '<div class="modal-actions"><button class="btn primary" data-close>完成</button></div>',
      function (modal) {
        modal.querySelector('[data-close]').onclick = function () {
          closeModal();
          renderHome();
          renderLanding();
        };
        modal.querySelectorAll('[data-op]').forEach(function (btn) {
          btn.onclick = function () {
            openGearPicker(btn.getAttribute('data-op'));
          };
        });
      }
    );
  }

  function openGearPicker(opId) {
    var o = (state.roster || buildRoster()).filter(function (x) { return x.id === opId; })[0];
    if (!o) return;
    var st = state.run.squad[opId] || {};
    if (st.status === 'kia') { toast('该队员已阵亡'); return; }
    var items = state.run.inventory.map(function (id) {
      var sp = RUN.specialById(id);
      if (!sp) return '';
      return '<button class="choice-card" data-pick="' + id + '">' +
        '<div class="cc-name">' + esc(sp.code + ' ' + sp.name) + '<span class="loot-rarity">' + rarityLabel(sp.rarity) + '</span></div>' +
        '<div class="cc-desc">' + esc(sp.short) + ' · ' + esc(costText(sp)) + '</div>' +
      '</button>';
    }).join('');
    if (!items) items = '<p class="fine">库存里没有可分配的异常装备。</p>';

    openModal(
      '<div class="modal-kicker">ASSIGN / ' + esc(o.callsign) + '</div>' +
      '<h3>' + esc(o.codename || o.name) + ' · 异常装备</h3>' +
      '<p>当前：' + (st.special ? esc(RUN.specialLabel(st.special)) : '空槽') + '</p>' +
      '<div class="choice-list">' + items + '</div>' +
      '<div class="modal-actions">' +
        (st.special ? '<button class="btn ghost" data-unequip>卸下当前装备</button>' : '') +
        '<button class="btn ghost" data-back>返回整备</button>' +
      '</div>',
      function (modal) {
        modal.querySelectorAll('[data-pick]').forEach(function (btn) {
          btn.onclick = function () {
            RUN.assignSpecial(state.run, opId, btn.getAttribute('data-pick'));
            saveRun();
            closeModal();
            openPrep();
          };
        });
        var un = modal.querySelector('[data-unequip]');
        if (un) un.onclick = function () {
          RUN.unequipSpecial(state.run, opId);
          saveRun();
          closeModal();
          openPrep();
        };
        modal.querySelector('[data-back]').onclick = function () {
          closeModal();
          openPrep();
        };
      }
    );
  }

  /* ---------- 异常档案（v3.6.0） ----------
     清单 → 可翻阅的档案：每件收容物都有等级、收容措施、异常表现与附录。
     附录按「累计携带场次」解锁，读的是 meta.specialUse，不是单局数据。 */
  function archiveStateOf(sp, meta) {
    var owned = meta.armory.indexOf(sp.id) >= 0;
    var unlocked = meta.blueprints.indexOf(sp.id) >= 0;
    return owned ? 'owned' : (unlocked ? 'known' : 'locked');
  }

  /* ---------- 档案馆（v3.15.0） ----------
     从 v3.6.0 的「收容物弹窗」升级为独立页面，三个页签：
       relic  收容物：沿用原有列表与详情（数据源 RUN.SPECIALS）
       elite  精英：读 CHARS.ELITE_POOL，空池时显示四职业待建档席位
       custom 自设：读 CQBArchive.ENTRIES，指挥官以后亲自填
     页面只读 meta，不写档；拆解仍走 openSalvage。 */
  var ARCHIVE_TABS = [
    { id: 'relic', name: '收容物', sub: 'RELIC' },
    { id: 'elite', name: '精英', sub: 'ELITE' },
    { id: 'custom', name: '自设', sub: 'CUSTOM' }
  ];
  var ELITE_SLOTS = [
    { cls: 'scout', code: 'EL-SC', role: '尖兵' },
    { cls: 'breacher', code: 'EL-BR', role: '破门手' },
    { cls: 'assaulter', code: 'EL-AS', role: '突击手' },
    { cls: 'gunner', code: 'EL-GN', role: '机枪手' }
  ];

  function archiveTab() {
    return state.archiveTab || 'relic';
  }

  function openArchive(tab) {
    if (tab) state.archiveTab = tab;
    if (currentScreen() !== 'archive') state.overlayReturn = currentScreen();
    renderArchive();
    showScreen('archive');
  }

  function renderArchive() {
    var meta = state.meta || RUN.loadMeta();
    state.meta = meta;
    var tabs = $('archive-tabs');
    var body = $('archive-body');
    if (!body) return;
    var cur = archiveTab();
    if (tabs) {
      tabs.innerHTML = ARCHIVE_TABS.map(function (t) {
        var on = t.id === cur;
        return '<button class="arc-tab' + (on ? ' on' : '') + '" data-arc-tab="' + t.id + '" role="tab" aria-selected="' + on + '">' +
          '<b>' + esc(t.name) + '</b><span>' + esc(t.sub) + '</span>' +
        '</button>';
      }).join('');
    }
    body.innerHTML = cur === 'elite' ? archiveEliteHTML(meta)
      : cur === 'custom' ? archiveCustomHTML(meta)
      : archiveRelicHTML(meta);
    body.scrollTop = 0;
  }

  function archiveRelicHTML(meta) {
    var armory = meta.armory || [];
    var rows = RUN.SPECIALS.map(function (sp) {
      var st = archiveStateOf(sp, meta);
      var g = RUN.gradeById(sp.grade);
      var label = sp.permanent ? (st === 'owned' ? '永久配发' : '待封存') :
        (st === 'owned' ? '已持有' : st === 'known' ? '可掉落' : '未解锁');
      return '<button class="archive-row ' + st + ' g-' + esc(sp.grade) + '" data-archive="' + esc(sp.id) + '">' +
        '<span class="ar-code">' + esc(sp.code) + '</span>' +
        '<span class="ar-name">' + esc(sp.name) +
          '<small>' + esc(sp.theme) + ' · ' + esc(sp.source) + '</small></span>' +
        '<span class="ar-grade">' + esc(g.name) + '</span>' +
        '<span class="ar-state">' + label + '</span>' +
        '<span class="ar-arrow">›</span>' +
      '</button>';
    }).join('');

    return '<div class="arc-summary">' +
        '<span><b>军械库</b>' + armory.length + ' / ' + RUN.SPECIALS.length + ' 件</span>' +
        '<span><b>蓝图</b>' + meta.blueprints.length + ' / ' + RUN.SPECIALS.length + '</span>' +
        '<span><b>样本</b>' + (meta.samples || 0) + '</span>' +
        '<span><b>情报</b>' + (meta.intel || 0) + '</span>' +
      '</div>' +
      '<div class="archive-list">' + rows + '</div>' +
      '<p class="arc-note">收容等级决定维持成本：游移与活性每场固定扣资源，溃散阵亡必失。附录按累计携带场次解锁。</p>';
  }

  function elitePool() {
    var pool = (CHARS && Array.isArray(CHARS.ELITE_POOL)) ? CHARS.ELITE_POOL : [];
    return pool.filter(function (s) { return s && typeof s === 'object' && s.id && s.name; });
  }

  function eliteOwned(meta, spec) {
    if (!spec) return false;
    var recruited = Array.isArray(meta.recruitedElites) ? meta.recruitedElites : [];
    if (recruited.indexOf(spec.id) >= 0) return true;
    return (meta.characters || []).some(function (c) { return c && c.eliteId === spec.id; });
  }

  function archiveEliteHTML(meta) {
    var pool = elitePool();
    var recruited = (meta.recruitedElites || []).length;
    var head = '<div class="arc-summary">' +
        '<span><b>精英编制</b>' + pool.length + ' 名已建档</span>' +
        '<span><b>已归队</b>' + recruited + '</span>' +
        '<span><b>常规批招募率</b>' + eliteRateText() + '</span>' +
      '</div>';

    if (!pool.length) {
      var slots = ELITE_SLOTS.map(function (s) {
        return '<div class="arc-slot">' +
          '<span class="as-code">' + esc(s.code) + '</span>' +
          '<span class="as-role">' + esc(s.role) + '</span>' +
          '<span class="as-state">档案未建立</span>' +
        '</div>';
      }).join('');
      return head +
        '<div class="arc-empty">' +
          '<div class="ae-mark">ELITE / STANDBY</div>' +
          '<h4>精英档案尚未建立</h4>' +
          '<p>有符合条件的精英时，常规招募可出现精英候选。每名精英在同一存档只可招募一次。</p>' +
          '<div class="arc-slots">' + slots + '</div>' +
          '<p class="fine">建档字段：姓名 / 代号 / 职业 / 属性 / 特质 / 专属技能 / 档案正文。</p>' +
        '</div>';
    }

    var cards = pool.map(function (spec) {
      var owned = eliteOwned(meta, spec);
      var cls = spec.cls || 'scout';
      var roleName = '未知职业';
      ELITE_SLOTS.forEach(function (s) { if (s.cls === cls) roleName = s.role; });
      var profile = Object.assign({}, spec, { eliteId: spec.id });
      return '<button class="arc-elite' + (owned ? ' owned' : '') + '" data-elite="' + esc(spec.id) + '">' +
        '<img src="' + portraitSrc(profile) + '" alt=""' + portraitStyle(profile) + '>' +
        '<span class="ae-body">' +
          '<b>' + esc(spec.codename || spec.name) + (owned ? '<i class="ae-flag">在役</i>' : '') + '</b>' +
          '<span class="ae-name">' + esc(spec.name) + ' · ' + esc(roleName) + '</span>' +
          '<span class="ae-line">' + esc(spec.tagline || spec.subtitle || (spec.skill && spec.skill.short) || '档案待补') + '</span>' +
        '</span>' +
        '<span class="ar-arrow">›</span>' +
      '</button>';
    }).join('');

    return head + '<div class="arc-elite-list">' + cards + '</div>' +
      '<p class="arc-note">精英全档唯一，招募后不再出现。履历与附录按归队后的行动场次解锁。</p>';
  }

  function archiveCustomHTML(meta) {
    var arc = window.CQBArchive || {};
    var entries = Array.isArray(arc.ENTRIES) ? arc.ENTRIES : [];
    var runs = meta.runs || 0;
    var visible = entries.filter(function (e) {
      return e && (!e.unlockRuns || runs >= e.unlockRuns);
    });
    var head = '<div class="arc-summary">' +
        '<span><b>自设档案</b>' + visible.length + ' / ' + entries.length + ' 条</span>' +
        '<span><b>历史行动</b>' + runs + '</span>' +
      '</div>';

    if (!visible.length) {
      return head +
        '<div class="arc-empty">' +
          '<div class="ae-mark">CUSTOM / EMPTY</div>' +
          '<h4>档案柜为空</h4>' +
          '<p>这里存放指挥官亲自设计的东西：人物、地点、组织、事件、物品。给我一段设定，我会按档案格式写进去。</p>' +
          '<div class="arc-kinds">' + (arc.KINDS || []).map(function (k) {
            return '<span class="ak-chip">' + esc(k.name) + '</span>';
          }).join('') + '</div>' +
          '<p class="fine">编号建议 AC-001 起，按类别连续编号。</p>' +
        '</div>';
    }

    var rows = visible.map(function (e) {
      var kind = arc.kindName ? arc.kindName(e.kind) : '未分类';
      return '<button class="archive-row custom" data-custom="' + esc(e.id) + '">' +
        '<span class="ar-code">' + esc(e.code || '—') + '</span>' +
        '<span class="ar-name">' + esc(e.title || '未命名') +
          '<small>' + esc(kind) + (e.subtitle ? ' · ' + esc(e.subtitle) : '') + '</small></span>' +
        '<span class="ar-arrow">›</span>' +
      '</button>';
    }).join('');

    return head + '<div class="archive-list">' + rows + '</div>';
  }

  function openCustomEntry(id) {
    var arc = window.CQBArchive || {};
    var e = arc.byId ? arc.byId(id) : null;
    if (!e) return;
    var facts = (e.facts || []).map(function (f) {
      return '<div class="ce-fact"><span>' + esc(f.k || '') + '</span><b>' + esc(f.v || '') + '</b></div>';
    }).join('');
    var body = (e.body || []).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
    var tags = (e.tags || []).map(function (t) { return '<span class="ce-tag">' + esc(t) + '</span>'; }).join('');
    openModal(
      '<div class="modal-kicker">' + esc(e.code || 'CUSTOM') + ' / ' + esc(arc.kindName ? arc.kindName(e.kind) : '档案') + '</div>' +
      '<h3>' + esc(e.title || '未命名') + '</h3>' +
      (e.subtitle ? '<p class="ad-meta">' + esc(e.subtitle) + '</p>' : '') +
      (tags ? '<div class="ce-tags">' + tags + '</div>' : '') +
      (facts ? '<div class="ce-facts">' + facts + '</div>' : '') +
      (e.quote ? '<blockquote class="ad-desc">' + esc(e.quote) + '</blockquote>' : '') +
      '<div class="ce-body">' + body + '</div>' +
      (e.redacted ? '<p class="ce-redacted">████ ██████ ████ ███████ ██ ████</p>' : '') +
      '<div class="modal-actions"><button class="btn primary" data-close>关闭</button></div>',
      function (modal) {
        modal.querySelector('[data-close]').onclick = closeModal;
      }
    );
  }

  function openEliteEntry(id) {
    var spec = null;
    elitePool().forEach(function (s) { if (s.id === id) spec = s; });
    if (!spec) return;
    var meta = state.meta;
    var owned = eliteOwned(meta, spec);
    var cls = spec.cls || 'scout';
    var roleName = '未知职业';
    ELITE_SLOTS.forEach(function (s) { if (s.cls === cls) roleName = s.role; });
    var stats = spec.stats || {};
    var statRow = ['aim', 'mobility', 'endurance', 'tech', 'will'].map(function (k) {
      var label = { aim: '命中', mobility: '机动', endurance: '耐力', tech: '技术', will: '意志' }[k];
      var v = (typeof stats[k] === 'number') ? stats[k] : '—';
      return '<div class="ce-fact"><span>' + label + '</span><b>' + v + '</b></div>';
    }).join('');
    if (typeof spec.hpMax === 'number') {
      statRow += '<div class="ce-fact"><span>基础生命</span><b>' + spec.hpMax + '</b></div>';
    }
    var traits = (spec.traits || []).map(function (t) {
      var name = typeof t === 'string' ? t : (t.name || t.id || '');
      var text = typeof t === 'string' ? '' : (t.text || '');
      return '<li><b>' + esc(name) + '</b>' + (text ? ' · ' + esc(text) : '') + '</li>';
    }).join('');
    var skill = spec.skill || {};
    var body = (spec.bio || []).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
    openModal(
      '<div class="modal-kicker">ELITE / ' + esc(spec.code || spec.id) + '</div>' +
      '<h3 class="ad-title">' + esc(spec.codename || spec.name) +
        '<span class="ad-grade g-breaching">' + esc(roleName) + '</span></h3>' +
      '<div class="elite-profile-heading"><img src="' + portraitSrc(Object.assign({}, spec, { eliteId: spec.id })) + '" alt="">' +
        '<p class="ad-meta">' + esc(spec.name) + ' · ' + (owned ? '已归队' : '未招募') + '</p></div>' +
      (spec.quote ? '<blockquote class="ad-desc">' + esc(spec.quote) + '</blockquote>' : '') +
      '<div class="ad-body">' +
        '<div class="ad-col">' +
          '<h4 class="cd-h">属性</h4><div class="ce-facts">' + statRow + '</div>' +
          '<h4 class="cd-h">特质</h4>' + (traits ? '<ul class="ad-annex">' + traits + '</ul>' : '<p class="fine">无</p>') +
        '</div>' +
        '<div class="ad-col">' +
          '<h4 class="cd-h">专属技能</h4>' +
          '<p class="ad-effect">' + esc(skill.name || '—') + (skill.timing === 'passive' ? ' · 被动' : '') + '</p>' +
          '<p class="ad-cost">' + esc(skill.short || '') + '</p>' +
          '<p class="ad-grade-note">' + esc(skill.desc || '') + '</p>' +
          '<h4 class="cd-h">档案</h4>' +
          '<div class="ce-body">' + (body || '<p class="fine">正文待补。</p>') + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="modal-actions"><button class="btn primary" data-close>关闭</button></div>',
      function (modal) {
        modal.querySelector('[data-close]').onclick = closeModal;
      }
    );
  }

  function openArchiveEntry(id) {
    var sp = RUN.specialById(id);
    if (!sp) return;
    var meta = state.meta;
    var g = RUN.gradeById(sp.grade);
    var owned = meta.armory.indexOf(id) >= 0;
    var unlocked = meta.blueprints.indexOf(id) >= 0;
    var uses = RUN.specialUseCount(meta, id);
    var capture = sp.permanent && meta.echoCapture;
    var captureDetails = capture ? '<h4 class="cd-h">首次封存记录</h4><p class="ad-effect">' +
      esc(capture.title || capture.action) + ' · F' + (capture.floor + 1) + ' · ' + fmtClock(capture.time) +
      (capture.operator ? ' · ' + esc(capture.operator) : '') + '</p>' : '';
    var detailState = sp.permanent ? (owned ? '永久配发' : '待封存并完成主目标') :
      (owned ? '已持有' : unlocked ? '蓝图已解锁' : '未解锁');
    var stars = '';
    for (var i = 0; i < (sp.rarity || 1); i++) stars += '★';

    var measures = (sp.measures || []).map(function (m) {
      return '<li>' + esc(m) + '</li>';
    }).join('');

    var annex = (sp.annex || []).map(function (a, idx) {
      var open = uses >= (a.at || 1);
      return '<li class="annex ' + (open ? 'open' : 'sealed') + '">' +
        '<span class="ax-no">附录 ' + (idx + 1 < 10 ? '0' : '') + (idx + 1) + '</span>' +
        '<span class="ax-text">' + (open ? esc(a.text) : '未解锁 · 携带出场 ' + (a.at || 1) + ' 次后解密（当前 ' + uses + '）') + '</span>' +
      '</li>';
    }).join('');

    openModal(
      '<div class="modal-kicker">' + esc(sp.code) + ' / ' + esc(g.tag) + '</div>' +
      '<h3 class="ad-title">' + esc(sp.name) +
        '<span class="ad-grade g-' + esc(sp.grade) + '">' + esc(g.name) + '</span></h3>' +
      '<p class="ad-meta">' + esc(sp.theme) + ' · ' + esc(sp.source) + ' · ' + stars +
        ' · ' + detailState + '</p>' +
      '<div class="ad-body">' +
        '<div class="ad-col">' +
          '<h4 class="cd-h">收容措施</h4>' +
          '<ol class="ad-measures">' + measures + '</ol>' +
          '<h4 class="cd-h">异常表现</h4>' +
          '<blockquote class="ad-desc">' + esc(contentUpdates.content().archive[id] || sp.desc) + '</blockquote>' + captureDetails +
        '</div>' +
        '<div class="ad-col">' +
          '<h4 class="cd-h">效能</h4>' +
          '<p class="ad-effect">' + esc(sp.ability) + ' · ' + esc(sp.short) + '</p>' +
          '<p class="ad-cost">' + esc(costText(sp)) + '</p>' +
          '<p class="ad-grade-note">' + esc(g.desc) + '</p>' +
          (annex ? '<h4 class="cd-h">附录</h4><ul class="ad-annex">' + annex + '</ul>' : '') +
        '</div>' +
      '</div>' +
      '<div class="modal-actions">' +
        (RUN.canSalvage(meta, id) ? '<button class="btn ghost danger" data-salvage="' + esc(sp.id) + '">拆解 · +' + RUN.salvageValue(sp) + ' 情报点</button>' : '') +
        '<button class="btn ghost" data-back-archive>返回档案</button>' +
        '<button class="btn primary" data-close>关闭</button>' +
      '</div>',
      function (modal) {
        modal.querySelector('[data-close]').onclick = closeModal;
        var back = modal.querySelector('[data-back-archive]');
        if (back) back.onclick = function () { AUDIO.click(); openArchive('relic'); };
        var sv = modal.querySelector('[data-salvage]');
        if (sv) sv.onclick = function () { AUDIO.click(); openSalvage(sv.getAttribute('data-salvage')); };
      }
    );
  }

  /* 拆解确认：实物换情报点，蓝图不动。若正有人装备，先讲清楚会被卸下。 */
  function openSalvage(id) {
    var sp = RUN.specialById(id);
    if (!sp) return;
    var gain = RUN.salvageValue(sp);
    var bearers = [];
    if (state.run && state.run.squad) {
      Object.keys(state.run.squad).forEach(function (k) {
        var st = state.run.squad[k];
        if (st && st.special === id) bearers.push(st.callsign || k);
      });
    }
    openModal(
      '<div class="modal-kicker">SALVAGE / 现场拆解</div>' +
      '<h3>拆解《' + esc(sp.name) + '》</h3>' +
      '<p>拆解后这件从军械库移除，换取 <b>情报点 +' + gain + '</b>。' +
        '蓝图不会消失——以后仍可以从战利品里重新抽到它。</p>' +
      (bearers.length
        ? '<p class="fine">' + esc(bearers.join('、')) + ' 正装备此件，拆解后会一并卸下。</p>'
        : '') +
      '<div class="modal-actions">' +
        '<button class="btn ghost" data-cancel>取消</button>' +
        '<button class="btn primary" data-confirm>确认拆解 · +' + gain + '</button>' +
      '</div>',
      function (modal) {
        modal.querySelector('[data-cancel]').onclick = closeModal;
        modal.querySelector('[data-confirm]').onclick = function () {
          var r = RUN.salvageSpecial(state.meta, state.run, id);
          if (!r) { toast('拆解失败'); return; }
          RUN.saveMeta(state.meta);
          if (state.run && typeof saveRun === 'function') saveRun();
          AUDIO.click();
          toast('已拆解《' + r.sp.name + '》· 情报点 +' + r.gain);
          openArchive('relic');
        };
      }
    );
  }

  /* ---------- 模态 ---------- */
  function openModal(html, onMount) {
    var root = $('modal-root');
    root.style.pointerEvents = '';
    root.innerHTML = '<div class="modal">' + html + '</div>';
    root.classList.add('open');
    root.setAttribute('aria-hidden', 'false');
    root.onclick = function (e) {
      if (e.target === root) closeModal();
    };
    if (onMount) onMount(root.firstElementChild);
  }

  function closeModal() {
    var root = $('modal-root');
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
    root.style.pointerEvents = 'none';
    if (root.settingsTrigger) {
      root.settingsTrigger.focus({ preventScroll: true });
      root.settingsTrigger = null;
    }
    setTimeout(function () {
      if (!root.classList.contains('open')) root.innerHTML = '';
    }, 260);
  }

  /* ---------- 基地：招募、角色池与编成 ---------- */
  var STAT_LABELS = [
    { k: 'aim', label: '命中' },
    { k: 'mobility', label: '机动' },
    { k: 'endurance', label: '体质' },
    { k: 'tech', label: '技术' },
    { k: 'will', label: '意志' }
  ];

  function statsGridHTML(c) {
    return '<div class="char-stats">' + STAT_LABELS.map(function (s) {
      return '<span class="char-stat"><i>' + s.label + '</i><b>' + (c.stats ? c.stats[s.k] : '—') + '</b></span>';
    }).join('') + '</div>';
  }

  function skillChargeMax(skill) {
    return skill && skill.timing !== 'passive' ? (skill.cost || 6) : 0;
  }

  /* v3.5.4：技能块重排。旧版把「品质 / 名字 / 来源」和「描述 / 充能」挤成四行
     同级信息，来源小字还常常把名字顶掉。现在固定三层：
       ① 品质徽章 + 技能名（可省略）+ 来源（右上角，独占右侧、超出省略）
       ② 带数值的一句话（主信息，字号提一档）
       ③ 充能 + 「详情 ›」（弱化，点击整张卡看全文） */
  function skillBlockHTML(c, opts) {
    if (!c.skill) return '<div class="char-skill dim">无专属技能</div>';
    /* 候选卡还没有角色档案，点不开详情，别给它挂一个按了没反应的入口 */
    var showMore = !(opts && opts.noMore);
    var s = c.skill;
    var q = s.quality || 'common';
    var chargeLine = s.timing === 'passive' ? '被动 · 无需充能' :
      (s.timing === 'support' ? '支援 · 常驻生效' : '充能 ' + skillChargeMax(s));
    var line = CHARS ? CHARS.skillLine(c) : (s.short || '');
    return '<div class="char-skill q-' + esc(q) + '">' +
      '<div class="cs-head"><span class="quality-badge q-' + esc(q) + '">' + esc(qualityName(q)) + '</span>' +
      '<b>' + esc(s.name) + '</b>' +
      '<small class="cs-src" title="' + esc(s.source || '') + '">' + esc(s.source || '') + '</small></div>' +
      '<p class="cs-line">' + esc(line) + '</p>' +
      '<div class="cs-foot"><span class="cs-charge">' +
        chargeLine +
      '</span>' + (showMore ? '<span class="cs-more">详情 ›</span>' : '') + '</div>' +
    '</div>';
  }

  function traitChipsHTML(c) {
    if (!c.traits || !c.traits.length) return '';
    return '<div class="char-traits">' + c.traits.map(function (t) {
      return '<span class="trait-chip ' + (t.tone === 'bad' ? 'bad' : 'good') + '" title="' + esc(t.text || '') + '">' + esc(t.name) + '</span>';
    }).join('') + '</div>';
  }

  function candidateCardHTML(c) {
    var q = c.skill ? c.skill.quality : 'common';
    var isElite = !!c.elite || !!c.eliteId;
    var isSniper = isSniperClass(c);
    return '<div class="candidate-card ' + (isElite ? 'elite ' : '') + (isSniper ? 'sniper ' : '') + 'q-' + esc(q) + '">' +
      '<div class="cc-head">' +
        '<img src="' + portraitSrc(c) + '" alt=""' + portraitStyle(c) + '>' +
        '<div class="cc-id"><b>' + esc(c.codename) + '</b><span>' + esc(c.name) + '</span><i>' + esc(c.role) +
          ' · Lv.' + (c.level || 1) + (isElite ? ' · 生命 ' + DATA.operatorMaxHp(c, c.injury) : '') + '</i></div>' +
        (isSniper ? '<span class="sniper-badge">狙击支援</span>' : '') +
        (isElite ? '<span class="elite-badge">精英</span>' : '') +
        /* 品质徽章只在技能块里出现一次（v3.5.4）：原先卡头右上还有一个，
           同一张卡上并排两个「普通」既冗余又抢注意力。 */
      '</div>' +
      statsGridHTML(c) +
      (isElite ? traitChipsHTML(c) : '') +
      skillBlockHTML(c, { noMore: true }) +
      (isSniper ? '<div class="sniper-note">独立支援槽 · 不占出击位 · 每 20 秒充能一发</div>' : '') +
      '<button class="btn ghost small cc-recruit" aria-pressed="false" data-recruit-candidate="' + esc(c.id) + '">选择</button>' +
    '</div>';
  }

  /* 支援职业（狙击手）判定：独立槽位，不进 4 人编成 */
  function isSniperClass(c) {
    if (!c || !c.cls) return false;
    if (RUN && RUN.isSupportChar) return RUN.isSupportChar(c);
    return c.cls === 'sniper';
  }

  function batchHTML(batch, index, revealed) {
    var isSniper = !!batch.sniper || batch.cls === 'sniper';
    var tag = batch.elite ? '精英招募'
      : isSniper ? '狙击支援'
      : batch.tag === 'initial' ? '初始招募'
      : batch.tag === 'emergency' ? '应急招募' : '常规招募';
    var cls = CHARS && CHARS.classById ? CHARS.classById(batch.cls) : { role: '未知' };
    var skip = batch.tag === 'initial' ? '' :
      '<button class="btn ghost small" data-skip-batch aria-expanded="false">跳过本批</button>';
    var skipReview = batch.tag === 'initial' ? '' :
      '<div class="recruit-skip-review" data-skip-review hidden><span>' +
      (batch.elite ? '跳过将放弃当前精英候选。' : '跳过后将移除本批候选。') + '</span>' +
      '<button class="btn ghost small" data-skip-cancel>取消</button>' +
      '<button class="btn primary small" data-skip-confirm>确认跳过</button></div>';
    /* 初始批与已出现精英的批次不提供刷新。 */
    var reroll = (batch.tag === 'initial' || batch.elite)
      ? ''
      : '<button class="btn ghost small" data-reroll-batch="' + esc(batch.id) + '">刷新 · 1 情报点</button>';
    var sealed = revealed ? '' : '<div data-recruit-sealed>' +
      '<button type="button" class="btn primary small" data-reveal-batch>揭晓候选</button>' +
      '<div class="recruit-grid" aria-hidden="true">' + batch.candidates.map(function () {
        return '<div class="recruit-card-back"><i></i></div>';
      }).join('') + '</div></div>';
    return '<section class="recruit-batch ' + esc(batch.tag) + (batch.elite ? ' elite' : '') + (isSniper ? ' sniper' : '') + '">' +
      '<div class="rb-head"><span class="rb-title">批次 ' + (index + 1) + ' · ' + esc(isSniper ? '狙击支援' : cls.role) + '</span>' +
      '<span class="rb-tag">' + tag + '</span>' + reroll + skip + '</div>' + skipReview + sealed +
      '<div class="recruit-reveal-controls" data-recruit-revealing hidden><span role="status">候选揭晓中</span>' +
      '<button type="button" class="btn ghost small" data-skip-reveal>跳过动画</button></div>' +
      '<div class="recruit-grid" data-recruit-grid' + (revealed ? '' : ' hidden') + '>' +
        (revealed ? batch.candidates.map(candidateCardHTML).join('') : '') + '</div>' +
      '<div class="recruit-confirm"' + (revealed ? '' : ' hidden') + '><span data-recruit-selection aria-live="polite">选择候选人</span>' +
      '<button type="button" class="btn primary small" data-recruit-confirm disabled>确认招募</button></div>' +
    '</section>';
  }

  function openInitialRecruit(onDone) {
    var meta = state.meta;
    RUN.startInitialRecruitment(meta);
    RUN.saveMeta(meta);
    if (!RUN.initialRecruitPending(meta)) {
      meta.initialRecruitDone = true;
      RUN.saveMeta(meta);
      if (onDone) onDone();
      return;
    }
    openRecruit({ initial: true, onDone: onDone });
  }

  function openRecruit(opts, focusBatchId) {
    opts = opts || {};
    var meta = state.meta;
    if (!meta) return;
    var all = (meta.recruitOffers || []).slice();
    var offers = opts.initial
      ? all.filter(function (b) { return b.tag === 'initial'; }).slice(0, 1)
      : all;
    if (!offers.length) {
      closeModal();
      if (opts.initial && opts.onDone) { opts.onDone(); return; }
      if (!opts.revealed) toast('没有待处理的招募批次');
      renderLanding();
      if (state.run) renderHome();
      return;
    }
    // The batch object is replaced on refresh, even though its saved ID stays the same.
    var revealed = opts.revealed || (opts.revealed = new WeakSet());
    var pendingInitial = RUN.initialRecruitPending(meta);
    var title = opts.initial
      ? '初始招募 · 第 ' + (5 - pendingInitial) + ' / 4 批'
      : '基地招募 · 待处理 ' + all.length + ' 批';
    var progress = '';
    if (opts.initial) {
      var doneBatches = 4 - pendingInitial;
      progress = '<div class="recruit-progress">' + [0, 1, 2, 3].map(function (i) {
        return '<i class="' + (i < doneBatches ? 'done' : (i === doneBatches ? 'cur' : 'todo')) + '"></i>';
      }).join('') + '</div>';
    }
    var intro = opts.initial
      ? '<p>揭晓候选后，每批选一名干员并确认。四批分别覆盖尖兵、破门手、突击手、机枪手。特质在入队时揭示。</p>'
      : '<p>战后获得 2 批招募机会，可累积、可跳过。每批揭晓后最多选 1 人并确认，入队时揭示 2 条特质。<b>狙击支援批</b>三选一，独立支援槽，不占出击位。</p>';
    intro += elitePoolEnabled()
      ? '<p class="elite-note">有可招募精英时，常规候选每批有 ' + eliteRateText() + ' 概率出现精英。狙击支援批独立抽取。</p>'
      : '';

    openModal(
      '<div class="modal-kicker">RECRUIT / 角色招募</div>' +
      '<h3>' + esc(title) + '</h3>' + progress + intro +
      '<div class="recruit-list">' + offers.map(function (b, i) { return batchHTML(b, i, revealed.has(b)); }).join('') + '</div>' +
      '<div class="modal-actions">' +
        '<button class="btn ghost" data-close-recruit>' + (opts.initial ? '稍后继续' : '关闭') + '</button>' +
      '</div>',
      function (modal) {
        modal.classList.add('recruit-modal');
        modal.querySelectorAll('.recruit-batch').forEach(function (section, i) {
          var batch = offers[i];
          var sealed = section.querySelector('[data-recruit-sealed]');
          var grid = section.querySelector('[data-recruit-grid]');
          var revealControls = section.querySelector('[data-recruit-revealing]');
          var skipReveal = section.querySelector('[data-skip-reveal]');
          var summary = section.querySelector('[data-recruit-selection]');
          var confirm = section.querySelector('[data-recruit-confirm]');
          var skip = section.querySelector('[data-skip-batch]');
          var skipReview = section.querySelector('[data-skip-review]');
          var selected = null;
          var choices = [];
          var revealTimer;

          function finishReveal(moveFocus) {
            clearTimeout(revealTimer);
            moveFocus = moveFocus || document.activeElement === skipReveal;
            section.classList.remove('recruit-reveal');
            grid.onanimationend = null;
            revealControls.hidden = true;
            confirm.parentElement.hidden = false;
            choices.forEach(function (btn) { btn.disabled = false; });
            if (moveFocus && choices.length && modal.isConnected && modal.parentElement.classList.contains('open')) {
              choices[0].focus({ preventScroll: true });
            }
          }

          function revealBatch() {
            if (!sealed) return;
            var moveFocus = sealed.contains(document.activeElement);
            sealed.remove();
            sealed = null;
            grid.innerHTML = batch.candidates.map(candidateCardHTML).join('');
            revealed.add(batch);
            bindChoices();
            grid.hidden = false;
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
              finishReveal(moveFocus);
              grid.scrollIntoView({ block: 'start' });
              return;
            }
            choices.forEach(function (btn) { btn.disabled = true; });
            revealControls.hidden = false;
            section.classList.add('recruit-reveal');
            revealControls.scrollIntoView({ block: 'start' });
            var remaining = choices.length;
            grid.onanimationend = function (event) {
              if (event.target.parentElement === grid && --remaining === 0) finishReveal();
            };
            // A removed modal or a changed motion preference may cancel CSS animation events.
            revealTimer = setTimeout(finishReveal, 650);
            if (moveFocus) skipReveal.focus({ preventScroll: true });
          }

          if (sealed) {
            var revealButton = sealed.querySelector('[data-reveal-batch]');
            revealButton.onclick = revealBatch;
            if (focusBatchId === true || batch.id === focusBatchId) revealButton.focus();
          } else bindChoices();
          skipReveal.onclick = function () { finishReveal(true); };

          function selectCandidate(candidate) {
            selected = candidate;
            choices.forEach(function (choice, index) {
              var active = candidate === batch.candidates[index];
              choice.setAttribute('aria-pressed', String(active));
              choice.closest('.candidate-card').classList.toggle('selected', active);
            });
            summary.textContent = candidate ? '已选：' + candidate.codename : '选择候选人';
            confirm.disabled = !candidate;
          }

          function bindChoices() {
            choices = grid.querySelectorAll('[data-recruit-candidate]');
            choices.forEach(function (btn, index) {
              btn.onclick = function () {
                if (skip) {
                  skipReview.hidden = true;
                  skip.setAttribute('aria-expanded', 'false');
                }
                var candidate = batch.candidates[index];
                selectCandidate(selected === candidate ? null : candidate);
              };
            });
          }
          confirm.onclick = function () {
            if (!selected) return;
            var c = RUN.claimRecruit(meta, batch.id, selected.id);
            if (!c) { toast('招募失败'); return; }
            confirm.disabled = true;
            RUN.saveMeta(meta);
            refreshRoster();
            var traits = (c.traits || []).map(function (t) { return t.name; }).join(' / ') || '无';
            toast((c.elite ? '精英 ' : '') + c.codename + ' 入队 · 特质：' + traits);
            if (!opts.initial || RUN.initialRecruitPending(meta)) {
              openRecruit(opts, opts.initial);
            } else {
              closeModal();
              if (opts.onDone) opts.onDone();
              else openSquadManager();
            }
          };
          if (skip) {
            var cancel = skipReview.querySelector('[data-skip-cancel]');
            skip.onclick = function () {
              selectCandidate(null);
              skipReview.hidden = false;
              skip.setAttribute('aria-expanded', 'true');
              cancel.focus();
            };
            cancel.onclick = function () {
              skipReview.hidden = true;
              skip.setAttribute('aria-expanded', 'false');
              skip.focus();
            };
            skipReview.querySelector('[data-skip-confirm]').onclick = function () {
              if (!RUN.skipRecruitBatch(meta, batch.id)) return;
              RUN.saveMeta(meta);
              openRecruit(opts);
            };
          }
        });
        modal.querySelectorAll('[data-reroll-batch]').forEach(function (btn) {
          btn.onclick = function () {
            var batchId = btn.getAttribute('data-reroll-batch');
            var r = RUN.rerollRecruitBatch(meta, batchId);
            if (!r) { toast('刷新失败'); return; }
            if (r.error === 'intel') { toast('情报点不足（需要 1 点）'); return; }
            if (r.error) { toast('该批次不可刷新'); return; }
            RUN.saveMeta(meta);
            AUDIO.click();
            toast('候选已刷新 · 情报点 -' + r.cost);
            openRecruit(opts, batchId);
          };
        });
        var closeBtn = modal.querySelector('[data-close-recruit]');
        if (closeBtn) closeBtn.onclick = function () {
          closeModal();
          renderLanding();
          if (state.run) renderHome();
        };
      }
    );
  }

  function openEmergencyRecruit() {
    var meta = state.meta;
    if (!meta) return;
    if (!Array.isArray(meta.characters)) return;
    if (!meta.initialRecruitDone) { toast('先完成初始招募'); return; }
    if (meta.characters.length >= 4) { toast('角色池已满 4 人，无需应急招募'); return; }
    var batch = RUN.ensureEmergencyOffer(meta);
    RUN.saveMeta(meta);
    if (!batch) { toast('本轮应急招募已使用'); return; }
    openRecruit({});
  }

  function openSquadManager() {
    var meta = state.meta;
    if (!meta) return;
    if (currentScreen() !== 'roster') state.overlayReturn = currentScreen();
    renderSquadScreen();
    showScreen('roster');
  }

  /* 花名册 4+1 槽位条（步骤 5）：把「4 常规 + 1 狙击」从文字说明变成可见槽位，
     空缺槽直接给出招募/编入的入口，避免玩家在长卡片列表里数人头。 */
  function slotStripHTML(chars, selected, sniperChar) {
    var byId = {};
    chars.forEach(function (c) { byId[c.id] = c; });
    var out = '';
    for (var i = 0; i < 4; i++) {
      var c = byId[selected[i]];
      if (c) {
        out += '<button class="slot sl-fill" data-slot-char="' + esc(c.id) + '" title="定位到 ' + esc(c.codename) + '">' +
          '<img src="' + portraitSrc(c) + '" alt=""' + portraitStyle(c) + '>' +
          '<span class="sl-body">' +
            '<span class="sl-tag">SLOT ' + (i + 1) + '</span>' +
            '<b>' + esc(c.codename) + '</b>' +
            '<i>' + esc(c.role) + ' · Lv.' + (c.level || 1) + '</i>' +
          '</span>' +
        '</button>';
      } else {
        out += '<button class="slot sl-empty" data-slot-empty="' + (i + 1) + '">' +
          '<span class="sl-plus">+</span>' +
          '<span class="sl-tag">SLOT ' + (i + 1) + '</span>' +
          '<b>空缺</b><i>可招募 / 编入</i>' +
        '</button>';
      }
    }
    out += '<button class="slot slot-sniper' + (sniperChar ? ' sl-fill' : ' sl-empty') + '" data-slot-sniper="1">' +
      (sniperChar ? '<img src="' + portraitSrc(sniperChar) + '" alt=""' + portraitStyle(sniperChar) + '>'
        : '<span class="sl-plus">+</span>') +
      '<span class="sl-body">' +
        '<span class="sl-tag">SUPPORT</span>' +
        '<b>' + (sniperChar ? esc(sniperChar.codename) : '狙击空缺') + '</b>' +
        '<i>' + (sniperChar ? '狙击支援 · 场外' : '战后 40% 出批') + '</i>' +
      '</span>' +
    '</button>';
    return '<div class="slot-strip">' + out + '</div>';
  }

  function renderSquadScreen() {
    var meta = state.meta;
    if (!meta) return;
    var allChars = meta.characters || [];
    /* 4+1 槽位（步骤 4）：狙击手独立槽，不参与出击编成 */
    var sniperChar = RUN.sniperOf(meta);
    var chars = allChars.filter(function (c) { return !isSniperClass(c); });
    var selected = meta.squadIds || [];
    var rs = state.settings.roster || defaultRosterSettings();
    var squadName = rs.squadName || 'BR-04';
    var pending = (meta.recruitOffers || []).length;
    var emergencyPending = (meta.recruitOffers || []).some(function (b) { return b.tag === 'emergency'; });
    var emergencyAvailable = chars.length < 4 && meta.initialRecruitDone &&
      (!meta.emergencyUsed || emergencyPending);

    var cards = chars.map(function (c) {
      var on = selected.indexOf(c.id) >= 0;
      var runState = (state.run && state.run.squad) ? state.run.squad[c.id] : null;
      var status = runState && runState.status === 'kia' ? '<span class="char-flag kia">本局阵亡</span>'
        : runState && runState.status === 'wia' ? '<span class="char-flag wia">停职</span>' : '';
      /* 旧伤直接扣起始血量上限，编成时就要看见，否则玩家不知道为什么只有 8 点。
         v3.15.0：没有进行中的行动时 runState 为空，回退到角色档案里的 injury——
         否则从首页「队伍」进来会显示满血，进战斗才发现少了 2 点。 */
      var wound = runState ? Math.min(6, runState.injury || 0) : Math.min(6, c.injury || 0);
      var hpTop = DATA.operatorMaxHp(c, wound);
      var hpLine = (runState && runState.status === 'kia') ? '' :
        ' · 血 ' + hpTop + '/' + hpTop + (wound ? '（旧伤扣减 ' + (DATA.operatorMaxHp(c, 0) - hpTop) + '）' : '');
      var cStatus = (runState && runState.status === 'wia') ? 'wia' : c.status;
      var cWia = cStatus === 'wia';
      return '<div class="char-card ' + (on ? 'deployed' : '') + (c.elite ? ' elite' : '') + '" data-char-detail="' + esc(c.id) + '" role="button" tabindex="0">' +
        '<div class="char-head">' +
          '<img src="' + portraitSrc(c) + '" alt=""' + portraitStyle(c) + '>' +
          '<div class="char-id"><b>' + esc(c.codename) + (c.elite ? ' <span class="elite-badge">精英</span>' : '') + '</b><span>' + esc(c.name) + '</span>' +
            '<i>' + esc(c.role) + ' · Lv.' + (c.level || 1) + esc(hpLine) + '</i></div>' +
          status +
        '</div>' +
        statsGridHTML(c) +
        traitChipsHTML(c) +
        skillBlockHTML(c) +
        '<div class="char-actions">' +
          '<button class="chip-btn ' + (on ? 'on' : '') + '" data-toggle-char="' + esc(c.id) + '"' +
            (cWia ? ' disabled' : '') + '>' +
            (cWia ? '停职中' : (on ? '已编入出击' : '编入出击')) + '</button>' +
          (c.elite ? '' : '<button class="btn ghost small" data-rename-char="' + esc(c.id) + '">改名</button>') +
          '<button class="btn ghost small" data-dismiss-char="' + esc(c.id) + '">解雇</button>' +
        '</div>' +
     '</div>';
    }).join('');

    /* 4+1 的「1」：狙击支援独立槽（黑金主题，带充能与战绩说明） */
    var sniperSlot = '<div class="sniper-slot ' + (sniperChar ? 'filled' : 'empty') + '">' +
      '<div class="ss-head"><span class="ss-kicker">SUPPORT SLOT</span><b>狙击支援</b>' +
        (sniperChar ? '<span class="sniper-badge">在场</span>' : '<span class="ss-empty-tag">空缺</span>') + '</div>' +
      (sniperChar
        ? '<div class="ss-body">' +
            '<img src="' + portraitSrc(sniperChar) + '" alt=""' + portraitStyle(sniperChar) + '>' +
            '<div class="ss-id"><b>' + esc(sniperChar.codename) + '</b>' +
              '<span>' + esc(sniperChar.name) + ' · Lv.' + (sniperChar.level || 1) + '</span>' +
              '<i>每 20 秒充能 1 发 · 甲壳/精英伤害减半 · 不受伤无污染</i></div>' +
            '<div class="ss-stats"><span>狙杀 <b>' + (sniperChar.snipes || 0) + '</b></span>' +
              '<span>表现分 <b>' + (sniperChar.sniperScore || 0) + '</b></span>' +
              (sniperChar.sniperBoss ? '<span>BOSS <b>' + sniperChar.sniperBoss + '</b></span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="ss-actions"><span class="fine">出击时自动提供突入前观察手狙击与战斗内充能支援。</span>' +
            '<button class="btn ghost small" data-unsniper>卸下</button></div>'
        : '<div class="ss-body empty-body"><p>独立支援槽空缺。</p>' +
            '<span class="fine">战后招募批有 40% 概率出现狙击候选批（三选一）。狙击手不占 4 人出击位。</span></div>') +
    '</div>';

    /* v3.5.1 布局修复：竖屏 412×915 下角色池溢出 122px，底部支援槽说明被截断。
       三处腾挪，功能与文案都不变：
       ① 顶栏左上的「‹」已经能返回，删掉底部重复的整行返回键（省 60px）；
       ② 招募按钮并入标题行，没有待处理招募时不再渲染一整行禁用按钮（省 61px）；
       ③ 卡片内的间距在 #screen-roster 作用域下收紧（省 26px）。 */
    var recruitAct =
      (pending ? '<button class="btn primary small" data-open-recruit>招募 · ' + pending + ' 批</button>' : '') +
      (emergencyAvailable ? '<button class="btn ghost small" data-emergency-recruit>应急 3 选 1</button>' : '');

    $('roster-body').innerHTML =
      '<div class="sheet-head">' +
        '<div class="sh-main">' +
          '<div class="sheet-title">角色池 ' + chars.length + ' 人 · 出击 ' + selected.length + ' / 4</div>' +
          /* 说明固定单行：右侧挂上「招募 + 应急」两个按钮时标题区只剩 211px，
             原句（29 字）会被省略号截在「获得经验并…」。这里收到 22 字，
             完整含义放 title，宽屏与无按钮时不受影响。 */
          '<p class="sheet-note" title="选择 1–4 人出击；阵亡永久移除，幸存者获得经验并升级。">' +
            '选择 1–4 人出击；阵亡永久移除，幸存者升级。</p>' +
        '</div>' +
        (recruitAct ? '<div class="sh-act">' + recruitAct + '</div>' : '') +
      '</div>' +
      slotStripHTML(chars, selected, sniperChar) +
      '<div class="base-name-row">' +
        '<label>小队代号</label>' +
        '<input id="squad-name-input" class="text-input" type="text" maxlength="12" value="' + esc(squadName) + '">' +
        '<button class="btn ghost small" data-save-squad-name>保存</button>' +
      '</div>' +
      (cards ? '<div class="char-grid">' + cards + '</div>' : '<p class="fine">角色池为空。先完成初始招募。</p>') +
      sniperSlot;
  }

  function toggleDeployChar(id) {
    var meta = state.meta;
    if (!meta) return;
    var idx = meta.squadIds.indexOf(id);
    if (idx >= 0) {
      if (meta.squadIds.length <= 1) { toast('至少保留 1 名出击队员'); return; }
      if (state.run && state.run.squad) {
        var st = state.run.squad[id];
        if (st && st.special) {
          state.run.inventory.push(st.special);
          st.special = null;
        }
      }
      meta.squadIds.splice(idx, 1);
    } else {
      if (meta.squadIds.length >= 4) { toast('出击人数上限为 4'); return; }
      var target = findMetaChar(id);
      if (target && target.status === 'wia') {
        toast('队员停职中，需休养后归队（每场行动污染 −10）');
        return;
      }
      meta.squadIds.push(id);
    }
    RUN.saveMeta(meta);
    refreshRoster();
    if (state.run) renderHome();
    renderSquadScreen();
  }

  /* v3.5.4：队员详情。卡片里只能放「技能名 + 一句带数值的话」，
     完整的技能描述、持续时长、充能换算和特质全文都收进这个弹层。
     属性额外给一个全队均值参照——单看「命中 66」新手不知道算高还是低。 */
  function careerDetailHTML(c) {
    if (RUN.isSupportChar(c)) return '';
    var rows = RUN.CAREER_TRAITS.map(function (def) {
      var track = c.career && c.career[def.id];
      if (!track) return '';
      var active = RUN.careerActive(c, def);
      var complete = track.sources.length >= def.threshold;
      var status = complete ? (active ? def.effect : '已恢复') : def.event + ' ' + track.sources.length + '/' + def.threshold;
      if (def.id === 'downed' && active) status += ' · 后备轮休 ' + track.rests.length + '/' + RUN.CAREER_REST;
      var sources = track.sources.map(function (entry) {
        var label = entry.title || entry.action;
        if (entry.title) label += '（' + entry.action + '）';
        return '<li>' + esc(label) + ' · ' + fmtClock(entry.time) + ' ' + esc(def.event) +
          (entry.target ? ' · ' + esc(entry.target) : '') + '</li>';
      }).join('');
      return '<details class="cd-career-track"><summary><b>' + esc(def.name) + '</b> · ' + esc(status) +
        '</summary><ul>' + sources + '</ul></details>';
    }).join('');
    return '<section class="cd-career"><h4 class="cd-h">经历与特长</h4>' +
      (rows || '<p class="cd-empty">待记录封存、救援或倒地后的生还经历。</p>') + '</section>';
  }

  function openCharDetail(id) {
    var c = findMetaChar(id);
    if (!c) return;
    /* 均值要对整个角色池算。注意 buildRoster() 返回的是 operative，不带 stats，
       直接从 meta.characters 取原始档案。 */
    var pool = (state.meta && Array.isArray(state.meta.characters)) ? state.meta.characters : [];
    var avg = {};
    STAT_LABELS.forEach(function (s) {
      var sum = 0, n = 0;
      pool.forEach(function (o) {
        var v = o.stats ? Number(o.stats[s.k]) : NaN;
        if (isFinite(v)) { sum += v; n++; }
      });
      avg[s.k] = n ? Math.round(sum / n) : 0;
    });

    var statCells = STAT_LABELS.map(function (s) {
      var v = (c.stats && c.stats[s.k] != null) ? c.stats[s.k] : '—';
      var diff = typeof v === 'number' ? v - avg[s.k] : 0;
      var tone = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
      return '<span class="cd-stat ' + tone + '"><i>' + s.label + '</i><b>' + v + '</b>' +
        '<em>队均 ' + avg[s.k] + '</em></span>';
    }).join('');

    var traitHtml = (c.traits || []).length
      ? c.traits.map(function (t) {
          return '<li class="cd-trait ' + (t.tone === 'bad' ? 'bad' : 'good') + '">' +
            '<b>' + esc(t.name) + '</b><span>' + esc(t.text || '') + '</span></li>';
        }).join('')
      : '<li class="cd-trait"><span>无特质</span></li>';

    var s = c.skill;
    var skillHtml = '';
    if (!s) {
      skillHtml = '<p class="cd-empty">无专属技能</p>';
    } else {
      var q = s.quality || 'common';
      var line = CHARS ? CHARS.skillLine(c) : (s.short || '');
      var durationText = CHARS.skillDurationText(s);
      var isPassive = s.timing === 'passive';
      var chargeMax = skillChargeMax(s);
      var chargeTxt = s.timing === 'support'
        ? '常驻生效 · 不占充能'
        : chargeMax + ' 点 · 实时约 ' + Math.round(chargeMax * 5) + ' 秒（命中更快）';
      skillHtml =
        '<div class="cd-skill q-' + esc(q) + '">' +
          '<div class="cds-head">' +
            '<span class="quality-badge q-' + esc(q) + '">' + esc(qualityName(q)) + '</span>' +
            '<b>' + esc(s.name) + '</b>' +
            '<small>' + esc(s.source || '') + '</small>' +
          '</div>' +
          '<p class="cds-desc">' + esc(s.desc || s.short || '') + '</p>' +
          '<dl class="cds-facts">' +
            '<div><dt>效果</dt><dd>' + esc(line) + '</dd></div>' +
            (durationText ? '<div><dt>持续</dt><dd>' + esc(durationText) + ' · 实时按 ×4 拍结算</dd></div>' : '') +
            (isPassive ? '<div><dt>类型</dt><dd>被动</dd></div>' : '<div><dt>充能</dt><dd>' + esc(chargeTxt) + '</dd></div>') +
          '</dl>' +
        '</div>';
    }

    var xpTarget = CHARS.xpToNext(c.level);
    var growth = CHARS.classById(c.cls).growth || [];
    var growthLabels = STAT_LABELS.filter(function (stat) {
      return growth.indexOf(stat.k) >= 0 && c.stats[stat.k] < 99;
    }).map(function (stat) { return stat.label; }).join('、');
    var growthHtml;
    if (RUN.isSupportChar(c)) {
      growthHtml = '<p>场外狙击支援使用表现分。</p>';
    } else {
      var nextGrowth = growthLabels ? '下一级 ' + esc(growthLabels) + '各 +1（属性最高 99）' : '本职属性已达 99';
      growthHtml = '<p><b>' + c.xp + ' / ' + xpTarget + ' XP</b> · ' + nextGrowth + '</p>' +
        '<progress aria-label="升级经验" max="' + xpTarget + '" value="' + Math.min(xpTarget, c.xp) + '"></progress>';
    }

    var st = (state.run && state.run.squad && state.run.squad[c.id]) || {};
    var on = (state.meta.squadIds || []).indexOf(c.id) >= 0;
    var savedInjury = state.run && state.run.squad && state.run.squad[c.id] ? st.injury : c.injury;
    var hpMax = DATA.operatorMaxHp(c, savedInjury || 0);

    openModal(
      '<div class="modal-kicker">ROSTER / 队员档案</div>' +
      '<div class="cd-head">' +
        '<img src="' + portraitSrc(c) + '" alt=""' + portraitStyle(c) + '>' +
        '<div class="cd-id"><b>' + esc(c.codename) + (c.elite ? ' <span class="elite-badge">精英</span>' : '') + '</b>' +
          '<span>' + esc(c.name) + '</span>' +
          '<i>' + esc(c.role) + ' · Lv.' + (c.level || 1) + ' · 生命 ' + hpMax + '</i></div>' +
        '<span class="cd-tag ' + (on ? 'on' : '') + '">' + (on ? '已编入' : '待编入') + '</span>' +
      '</div>' +
      '<div class="cd-wrap">' +
        '<div class="cd-stats">' + statCells + '</div>' +
        '<div class="cd-col-skill"><h4 class="cd-h">专属技能</h4>' + skillHtml +
          '<div class="cd-growth"><h4 class="cd-h">专业成长</h4>' + growthHtml + '</div></div>' +
        '<div class="cd-col-main"><h4 class="cd-h">特质</h4><ul class="cd-traits">' + traitHtml + '</ul>' + careerDetailHTML(c) + '</div>' +
      '</div>' +
      '<div class="modal-actions">' +
        '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" data-toggle>' + (on ? '移出出击' : '编入出击') + '</button>' +
      '</div>',
      function (modal) {
        modal.querySelector('[data-close]').onclick = function () { closeModal(); };
        modal.querySelector('[data-toggle]').onclick = function () {
          AUDIO.click();
          toggleDeployChar(c.id);
          closeModal();
          openCharDetail(c.id);
        };
      }
    );
  }

  function openRenameCharacter(id) {
    var c = findMetaChar(id);
    if (!c) return;
    if (c.elite) { toast('精英角色使用固定姓名与代号'); return; }
    openModal(
      '<div class="modal-kicker">ROSTER / 队员档案</div>' +
      '<h3>' + esc(c.codename) + ' · ' + esc(c.role) + '</h3>' +
      '<div class="field"><label>姓名</label><input id="char-name" class="text-input" type="text" maxlength="12" value="' + esc(c.name) + '"></div>' +
      '<div class="field"><label>代号</label><input id="char-codename" class="text-input" type="text" maxlength="12" value="' + esc(c.codename) + '"></div>' +
      '<p class="fine">' + esc((c.traits || []).map(function (t) { return t.name + '：' + t.text; }).join('　')) + '</p>' +
      '<div class="modal-actions">' +
        '<button class="btn ghost" data-back>返回</button>' +
        '<button class="btn primary" data-save>保存</button>' +
      '</div>',
      function (modal) {
        modal.querySelector('[data-back]').onclick = function () { openSquadManager(); };
        modal.querySelector('[data-save]').onclick = function () {
          var name = modal.querySelector('#char-name').value.trim().slice(0, 12) || c.name;
          var codename = modal.querySelector('#char-codename').value.trim().slice(0, 12) || c.codename;
          c.name = name;
          c.codename = codename;
          RUN.saveMeta(state.meta);
          refreshRoster();
          if (state.run) renderHome();
          openSquadManager();
        };
      }
    );
  }

  function confirmDismissCharacter(id) {
    var c = findMetaChar(id);
    if (!c) return;
    openModal(
      '<div class="modal-kicker">DISMISS / 解雇</div>' +
      '<h3>解雇 ' + esc(c.codename) + '？</h3>' +
      '<p>解雇免费，但该角色的等级、经验与专属技能将永久失去。若正在行动中，该角色会立即移出本局小队。</p>' +
      '<div class="modal-actions">' +
        '<button class="btn ghost" data-back>取消</button>' +
        '<button class="btn primary danger" data-ok>确认解雇</button>' +
      '</div>',
      function (modal) {
        modal.querySelector('[data-back]').onclick = function () { openSquadManager(); };
        modal.querySelector('[data-ok]').onclick = function () {
          RUN.dismissCharacter(state.meta, id);
          if (state.run && state.run.squad) {
            var st = state.run.squad[id];
            if (st && st.special) {
              state.run.inventory.push(st.special);
              st.special = null;
            }
            delete state.run.squad[id];
            delete state.run.callsigns[id];
            saveRun();
          }
          RUN.saveMeta(state.meta);
          refreshRoster();
          if (state.run) renderHome();
          openSquadManager();
          toast('已解雇 ' + c.codename);
        };
      }
    );
  }

  function openRoster() {
    openSquadManager();
  }

  /* ---------- 荣誉榜 ----------
     v3.5.2：只列阵亡者的姓名与死因。刻意不显示等级、装备、战绩与 K/D——
     榜上留的是人，不是数据面板；数字一多，纪念就变成了排行榜。 */
  function renderHonor() {
    var meta = state.meta || RUN.loadMeta();
    state.meta = meta;
    var roll = Array.isArray(meta.honorRoll) ? meta.honorRoll : [];

    var head =
      '<div class="sheet-head honor-head">' +
        '<div class="sh-main">' +
          '<div class="sheet-title">阵亡名单 · ' + roll.length + ' 人</div>' +
          '<p class="sheet-note">' +
            (roll.length
              ? '他们的名字留在这里。角色池里已经没有他们了。'
              : '还没有人留在这里。') +
          '</p>' +
        '</div>' +
      '</div>';

    var list;
    if (!roll.length) {
      list = '<div class="honor-empty">' +
        '<div class="he-mark" aria-hidden="true">—</div>' +
        '<p><b>暂无阵亡记录</b></p>' +
        '<p class="fine">行动中没能救回来的队员，名字会被记在这里。</p>' +
      '</div>';
    } else {
      list = '<div class="honor-list">' + roll.map(function (r, i) {
        var idx = (i + 1 < 10 ? '0' : '') + (i + 1);
        return '<div class="honor-row">' +
          '<span class="hr-idx">' + idx + '</span>' +
          '<span class="hr-who">' +
            '<b class="hr-name">' + esc(r.name || '无名') + '</b>' +
            (r.codename ? '<i class="hr-code">' + esc(r.codename) + '</i>' : '') +
          '</span>' +
          '<span class="hr-cause">' + esc(r.cause || '失血过多') + '</span>' +
        '</div>';
      }).join('') + '</div>';
    }

    $('honor-body').innerHTML = head + list;
  }

  function openHonor() {
    if (currentScreen() !== 'honor') state.overlayReturn = currentScreen();
    renderHonor();
    showScreen('honor');
  }

  /* ---------- 新手引导（v3.5.5） ---------- */
  /* 只讲第一场行动的主线：开始 → 招募 → 难度 → 出击 → 暂停 / 指令 / 头顶标签 → 交给玩家。
     招募与难度两步开穿透，玩家自己点，引导只负责框住并等状态变化；
     其余步骤由「下一步」代按，避免新手在遮罩下乱点把状态搞乱。 */
  function tourPause() {
    var pb = state.playback;
    if (!pb || pb.done || pb.paused) return;
    togglePause();
  }

  function tourResume() {
    var pb = state.playback;
    if (!pb || pb.done || !pb.paused) return;
    togglePause();
  }

  function tourSteps() {
    function recruitDone() { return !!(state.meta && state.meta.initialRecruitDone); }
    return [
      {
        target: '#btn-start-action',
        side: ['up', 'right'],
        title: '一次行动，一场现场战斗',
        body: '每次点这里，都会现场生成一座 2～4 层的设施——楼层、布防、目标和暗区全部随机。' +
              '没有关卡列表，打完一场回大厅准备下一场。<b>阵亡是永久的</b>，名字会进荣誉榜。',
        enter: function (done) {
          if (currentScreen() !== 'landing') showLanding();
          done();
        },
        nextDo: function () { startAction(); }
      },
      {
        show: function () { return !recruitDone(); },
        noHole: true,
        dock: 'top',
        wide: true,
        pass: true,
        reserveTop: true,
        requireReady: true,
        title: '先挑 4 名干员',
        body: '每批点<b>揭晓候选</b>，选一名干员并确认。四批选完后自动继续。',
        enter: function (done) {
          if (!document.querySelector('#modal-root.open .recruit-list')) openInitialRecruit();
          done();
        },
        waitFor: recruitDone
      },
      {
        noHole: true,
        dock: 'top',
        wide: true,
        pass: true,
        title: '难度是四个旋钮',
        body: '每层敌量、障碍与暗区密度、增援频率，以及战斗期的命中 / 伤害 / 射速 / 血量倍率。' +
              '第一次玩选「标准」就好，选完直接进大厅。',
        enter: function (done) {
          var onTac = currentScreen() === 'tac';
          if (!document.querySelector('.difficulty-list') && !onTac) startAction();
          done();
        },
        waitFor: function () { return currentScreen() === 'home' || currentScreen() === 'tac'; }
      },
      {
        target: '#btn-deploy',
        side: ['left', 'up'],
        title: '情报卡与出击',
        body: '左侧显示本场推荐出击名单。点「出击」查看确认页。想换人或配装时，点「调整整备」。',
        nextDo: function () {
          var b = $('btn-deploy');
          if (b && !b.disabled) b.click();
        }
      },
      {
        noHole: true,
        dock: 'top',
        title: '确认出击',
        body: '确认任务、名单和装备后即可观战。出现缺员或重伤时，先确认风险。',
        pass: true,
        waitFor: function () { return currentScreen() === 'tac'; }
      },
      {
        target: '#btn-pause',
        side: ['down', 'left'],
        title: '暂停只是用来看',
        body: '战斗是实时的。暂停不要钱，但它<b>不再能下达任何指令</b>——' +
              '冻结时间只能让你看清谁在干什么、还剩几个人，右侧指令栏是只读回执。' +
              '要继续就再点一次。',
        enter: function (done) {
          var tries = 0;
          (function waitTac() {
            if (currentScreen() === 'tac') {
              tourPause();
              done();
              return;
            }
            if (++tries > 30) { done(); return; }
            setTimeout(waitTac, 160);
          })();
        }
      },
      {
        target: '#tac-planbar',
        side: ['down', 'up'],
        title: '顶上这条是计划的执行进度',
        body: '破门、逐层肃清、优先目标、撤退判断——每一步都在这里留痕。' +
              '你没下过任何指令，但屏幕上能看出小队正在按你说的打。'
      },
      {
        target: '#tac-wrap',
        side: ['up', 'down'],
        title: '头顶的字就是意图',
        body: '队员头顶标着「推进 / 找射界 / 救援 / 撤离」，敌人也有。' +
              '人挤在一起时同文案会合并成一个，看不到全部就以右侧小队卡为准。'
      },
      {
        noHole: true,
        title: '接下来交给你',
        body: '战后报告会列出伤亡、回收与经验。手册随时从右上角「?」打开，里面有更细的数值说明。',
        nextLabel: '开始战斗',
        nextDo: function () { tourResume(); }
      }
    ];
  }

  function startTour() {
    if (!window.CQBTour) return;
    if (window.CQBTour.active()) return;
    if (!state.meta) state.meta = RUN.loadMeta();
    window.CQBTour.define(tourSteps()).start({
      onFinish: function (completed) {
        /* 跳过也算看过：不然每次进首页都弹一遍，比不弹更烦 */
        state.settings.tourDone = true;
        saveSettings();
        if (completed) toast('引导结束 · 玩法与引导随时可在右上角「?」里重看');
      }
    });
  }

  function openHelp() {
    if (currentScreen() !== 'help') state.overlayReturn = currentScreen();
    renderHelp(state.helpTab || 'base');
    showScreen('help');
  }

  function helpSections() {
    return [
    {
      id: 'base',
      label: '行动',
      html:
        '<div class="help-section">' +
          '<h4>一次行动 = 一场战斗</h4>' +
          '<p>每次「开始行动」都会程序化生成一座 2–4 层的设施：楼层结构、房间、障碍、入口、楼梯井、暗区、布防与目标全部随机。目标类型包括清剿、抓捕、人质回收、设备破坏与样品回收。<b>不存在任务链</b>：打完一场，回大厅准备下一次。' +
          '<em>角色、情报点与蓝图跨行动保留；阵亡永久；团灭结束本局。</em></p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>行动大厅</h4>' +
          '<p>大厅预览当前编成。点「战前整备」，依次选择<b>参战队员 → 异常装备 → 作战方针</b>，最后确认出击。每次新战斗都要经过三步；同一场的楼层切换不重复整备。' +
          '<em>每次「出击确认」都可切换行动难度：影响敌量、敌命中/伤害/射速/血量、暗区概率、增援强度，以及经验与回收。</em></p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>全托管：只在战前说话</h4>' +
          '<p>战斗过程零输入。进现场后你不会也不能下任何指令——姿态、集火、道具、撤退全部由小队自己判断。' +
          '你只需要选择<b>隐蔽渗透、快速清剿、救援保全</b>中的一种整体方针。' +
          '入口、常规装备、投掷、换弹与交战细节由小队自动配置。' +
          '每名队员最多一件异常装备，可以全部不带；返回上一步保留本次选择，确认出击前不会改动正式编成和装备。' +
          '<em>计划一旦确认不可修改；想换打法只能放弃本局重开。</em></p>' +
        '</div>',
    },
    {
      id: 'combat',
      label: '战斗',
      html:
        '<div class="help-section">' +
          '<h4>实时与暂停</h4>' +
          '<p>战斗按真实时间推进，内部以固定步长模拟。随时点「暂停」冻结时间（画面与特效继续渲染），恢复后不补帧；速度只有 1× 与 2× 两档。' +
          '<em>暂停只是用来看：它不再解锁任何指令，右侧指令栏变成只读回执。</em></p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>计划执行与回执</h4>' +
          '<p>顶栏下方那条是计划执行进度，随战况逐段点亮：' +
          '<b>破门</b>（突入完成）→ <b>肃清</b>（当前层 / 总层数）→ <b>优先目标</b>（已击倒 / 总数）→ <b>撤退</b>（未触发 / 已脱离）。<br>' +
          '右侧指令栏不再是按钮，而是把战前计划翻译成当前状态：打谁优先、换弹点、投掷时机、撤退门槛各显示为一行回执。' +
          '每清空一层会播报「F2 肃清 · 全队补给」，并回血、补满弹匣、补两个备用弹匣。</p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>楼层与盲区</h4>' +
          '<p>顶控制条显示当前层 / 总层数。小队只对同层目标索敌与开火；未到达的层是盲区，大厅的楼层缩略图只是估算，实际布防以接敌为准。残敌躲到别层时小队会自动走楼梯井换层（穿越约 3 秒，期间不能开火）；对局后段残敌也会主动下楼合围。</p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>暗区</h4>' +
          '<p>照明失效区会压低视距（22 → 12）并降低命中（−15%）。夜战任务整体视距受限；热成像或夜视装备可以抵消部分惩罚。暗区中的敌人可能处于伏击状态。</p>' +
        '</div>',
    },
    {
      id: 'squad',
      label: '队伍',
      html:
        '<div class="help-section">' +
          '<h4>4+1 槽位</h4>' +
          '<p>出击编成是 4 名常规队员 + 1 名狙击手独立槽。狙击手不进楼、不受伤、无污染，只提供场外支援：每 20 秒充能一发（多层 28 秒），自动选择高价值目标——看护人质者、机枪手、HVT、甲壳/精英/BOSS；常规敌一发失能，重甲目标伤害减半，HVT 只压制不击杀。' +
          '<em>单层局携带 2 发、多层每层 +1 发；弹尽后充能环变灰。战后按歼敌与目标结算表现分。</em></p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>招募</h4>' +
          '<p>开局四批同职业 3 选 1；每场战斗后获得 2 批招募，可累积、可跳过。每批最多招募 1 人，入队时揭示 2 条特质。已有狙击手时不再产出狙击批；狙击批占常规批次的 40%。角色池不足 4 人时可应急招募一次。</p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>血量、旧伤与污染</h4>' +
          '<p>每名队员有独立血量。倒地后有 90 秒流血窗口，队友会尝试救援（约 6 秒）；未被救起即阵亡，永久移出角色池。战斗结束时的剩余血量转化为旧伤（0–6），每点旧伤让下一场生命上限扣减：普通队员 10 点，精英 1 点；普通最低 60，精英最低 6。异常装备的污染累计到 100 会让队员停职。</p>' +
        '</div>' +
        '<div class="help-section">' +
          '<h4>胜负条件</h4>' +
          '<p>所有目标类型都要求清光现场的活跃收容体；人质要活着、抓捕目标不能被击毙或逃脱、样本箱不能被带离。目标达成即在原地结算，不需要走回入口。时限耗尽、全队失去行动能力或主动撤离都判定失败；成功后可在基地领取战利品（3 件异常装备选 1）。</p>' +
        '</div>',
    },
    { id: 'content', label: '内容更新', html: contentSettingsHTML() }
    ];
  }

  function contentVersion(rev) {
    return rev === 0 ? '内置版' : 'v' + rev;
  }

  function contentSettingsHTML() {
    var update = contentUpdates.status();
    var disabled = update.busy ? ' disabled' : '';
    var html = '<div class="help-section"><h4>当前内容 ' + contentVersion(update.active) + '</h4>' +
      '<p>更新异常装备档案、行动简报和任务类型权重。简报与任务权重在生成新行动时生效。</p>' +
      '<p role="status" data-content-status>' + esc(contentMessage || (update.configured ?
        '可手动检查 GitHub Releases 上的更新。' : '尚未配置更新来源。')) + '</p>';
    if (update.configured) html += '<button class="btn ghost" data-content-action="check"' + disabled + '>检查更新</button> ';
    if (update.offered) {
      var size = Math.max(0.1, Math.ceil(update.offered.bytes / 102.4) / 10);
      html += '<p>可用版本 ' + contentVersion(update.offered.revision) + ' · 约 ' + size + ' KiB</p>' +
        '<p>' + esc(update.offered.notes) + '</p>' +
        '<button class="btn primary" data-content-action="download"' + disabled + '>确认下载</button> ';
    }
    if (update.latest && update.active !== update.latest) {
      html += '<button class="btn ghost" data-content-action="' + update.latest + '"' + disabled + '>启用 ' + contentVersion(update.latest) + '</button> ';
    }
    if (update.previous && update.active !== update.previous) {
      html += '<button class="btn ghost" data-content-action="' + update.previous + '"' + disabled + '>切换到 ' + contentVersion(update.previous) + '</button> ';
    }
    if (update.active) html += '<button class="btn ghost" data-content-action="0"' + disabled + '>恢复内置版</button>';
    return html + '</div>';
  }

  function handleContentAction(action) {
    var notices = {
      busy: '正在处理更新。', network: '无法获取更新，请稍后重试。',
      invalid: '更新校验失败，已保留当前版本。', storage: '保存失败，已保留当前版本。',
      current: '没有比本机缓存更新的版本。', available: '签名清单已验证。',
      installed: '更新已启用。', selected: '已切换内容版本。'
    };
    function refresh() {
      if (currentScreen() === 'help' && state.helpTab === 'content') renderHelp('content');
    }
    function report(result) {
      contentMessage = notices[result];
      refresh();
    }
    if (action === 'check' || action === 'download') {
      contentMessage = action === 'check' ? '正在检查更新…' : '正在下载并校验…';
      contentUpdates[action](report);
      refresh();
    } else if (/^(0|[1-9]\d{0,9})$/.test(action)) {
      report(contentUpdates.select(Number(action)) ? 'selected' : 'storage');
    }
  }

  function renderHelp(tab) {
    var sections = helpSections();
    state.helpTab = tab;
    var cur = sections.filter(function (s) { return s.id === tab; })[0] || sections[0];
    $('help-body').innerHTML =
      '<div class="help-tabs">' +
        segTabsHTML('help', cur.id, sections.map(function (s) { return { id: s.id, label: s.label }; })) +
      '</div>' +
      /* 重看入口放页首：手册很长，藏到底部的按钮等于没有 */
      '<div class="help-tour-row">' +
        '<button class="help-tour-link" data-start-tour>第一次玩？走一遍新手引导 ›</button>' +
      '</div>' +
      '<div class="help-pane">' + cur.html + '</div>' +
      '<div class="sheet-foot">' +
        '<button class="btn ghost wide" data-overlay-back="help">返回</button>' +
      '</div>';
  }

  /* ---------- 声音 ---------- */
  function updateSoundBtn() {
    var b = $('btn-sound');
    if (!b) return;
    b.textContent = state.settings.sound ? '开启' : '关闭';
    b.setAttribute('aria-pressed', String(state.settings.sound));
  }

  function toggleSound() {
    state.settings.sound = !state.settings.sound;
    AUDIO.setEnabled(state.settings.sound);
    saveSettings();
    updateSoundBtn();
    toast(state.settings.sound ? '声音已开启' : '声音已关闭');
  }

  function openSettings(trigger) {
    openModal(
      '<h3 id="settings-title">设置</h3>' +
      '<div class="settings-row"><span>游戏声音</span><button id="btn-sound" type="button" class="btn ghost" aria-label="游戏声音"></button></div>' +
      '<div class="settings-row"><span>界面主题</span><button type="button" class="btn ghost" data-settings-theme aria-label="浅色主题"></button></div>' +
      '<div class="modal-actions"><button class="btn primary" data-close-settings>完成</button></div>',
      function (modal) {
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'settings-title');
        modal.classList.add('settings-modal');
        var theme = modal.querySelector('[data-settings-theme]');
        function syncThemeLabel() {
          var light = state.settings.theme === 'light';
          theme.textContent = light ? '浅色' : '深色';
          theme.setAttribute('aria-pressed', String(light));
        }
        var close = modal.querySelector('[data-close-settings]');
        close.onclick = closeModal;
        theme.onclick = function () { toggleTheme(); syncThemeLabel(); };
        $('btn-sound').onclick = toggleSound;
        updateSoundBtn();
        syncThemeLabel();
        $('modal-root').settingsTrigger = trigger;
        close.focus({ preventScroll: true });
      }
    );
  }

  /* ---------- 初始化 ---------- */
  /* 队员完整详情（暂停时点击极简卡）：血/污染/伤势/技能/代号 */
  function openOpSheet(opId) {
    var pb = state.playback;
    if (!pb || !pb.paused) {
      if (pb && !pb.done) toast('暂停后可查看队员详情');
      return;
    }
    var roster = state.deployRoster || state.roster || [];
    var o = null;
    roster.forEach(function (x) { if (x.id === opId) o = x; });
    if (!o) return;
    var st = (state.hud && state.hud.ops ? state.hud.ops[opId] : 'ok') || 'ok';
    var vitals = (state.hud && state.hud.vitals && state.hud.vitals[opId]) || {};
    var chargeInfo = (state.hud && state.hud.charge && state.hud.charge[opId]) || { charge: 0, max: skillChargeMax(o.skill) };
    var isPassive = o.skill && o.skill.timing === 'passive';
    var runSt = (state.run && state.run.squad) ? state.run.squad[opId] : null;
    /* v3.15.0：没有进行中的行动时回退到角色档案，否则详情页会把旧伤显示成 0 */
    var inj = runSt ? (runSt.injury || 0) : (o.injury || 0);
    var pol = runSt ? (runSt.pollution || 0) : (o.pollution || 0);
    var hpTop = vitals.hpMax || DATA.operatorMaxHp(o, inj);
    var hpNow = typeof vitals.hp === 'number' ? vitals.hp : hpTop;
    var hpPct = Math.max(0, Math.min(100, Math.round(hpNow / Math.max(1, hpTop) * 100)));
    var q = o.skill ? o.skill.quality : 'common';

    openModal(
      '<div class="modal-kicker">队员详情</div>' +
      '<div class="op-sheet-head">' +
        '<img class="op-sheet-img" src="' + portraitSrc(o) + '" alt=""' + portraitStyle(o) + '>' +
        '<div><h3>' + esc(o.callsign) + ' · ' + esc(o.codename || o.name) + '</h3>' +
        '<p class="fine">' + esc(o.role) + ' · Lv.' + (o.level || 1) + ' · ' + esc(ROLE_LABEL[st] || st) + '</p></div>' +
      '</div>' +
      '<div class="stat-grid op-sheet-stats">' +
        statCell('血量', hpNow + ' / ' + hpTop) +
        statCell('旧伤', inj + ' / 6') +
        statCell('污染', pol + ' / 100') +
        (isPassive ? statCell('技能类型', '被动') :
          statCell('技能充能', o.skill ? (chargeInfo.charge + ' / ' + Math.max(1, chargeInfo.max)) : '—')) +
      '</div>' +
      (o.skill
        ? '<div class="op-sheet-skill"><div class="cs-head"><span class="quality-badge q-' + esc(q) + '">' + esc(qualityName(q)) + '</span>' +
          '<b>' + esc(o.skill.name) + '</b><small>' + esc(o.skill.source || '') + '</small></div>' +
          '<p>' + esc(o.skill.short || o.skill.desc || '') + '</p></div>'
        : '<p class="fine">无专属技能。</p>') +
      '<div class="modal-actions"><button class="btn ghost" data-close>关闭</button></div>',
      function (modal) {
        modal.classList.add('battle-op-modal');
        modal.querySelector('[data-close]').onclick = closeModal;
      }
    );
  }

  function gameBack() {
    if (state.ordering) return true;
    var modal = $('modal-root');
    if (modal && modal.getAttribute('aria-hidden') === 'false') {
      var cancel = modal.querySelector('[data-prep-review]');
      if (cancel || modal.querySelector('[data-close-settings]')) { closeModal(); return true; }
      if (currentScreen() === 'plan') { closeModal(); return true; }
      return false;
    }
    if (currentScreen() === 'plan') { preparationBack(); return true; }
    if (dockOpen) { setDock(false); return true; }
    if (currentScreen() === 'home') { showLanding(); return true; }
    if (['roster', 'help', 'honor', 'archive'].indexOf(currentScreen()) >= 0) { closeOverlay(); return true; }
    return false;
  }
  window.CQBBack = gameBack;

  function bindEvents() {
    $('btn-roster').addEventListener('click', openRoster);
    $('btn-archive').addEventListener('click', function () { AUDIO.click(); openArchive(); });
    document.querySelectorAll('[data-open-settings]').forEach(function (btn) {
      btn.addEventListener('click', function () { AUDIO.click(); openSettings(btn); });
    });
    var themeBtns = document.querySelectorAll('[data-theme-toggle]');
    for (var ti = 0; ti < themeBtns.length; ti++) {
      themeBtns[ti].addEventListener('click', toggleTheme);
    }
    $('btn-help').addEventListener('click', openHelp);
    $('btn-start-action').addEventListener('click', function () { AUDIO.click(); startAction(); });

    /* ---------- 落地页 ---------- */
    $('screen-landing').addEventListener('click', function (e) {
      if (e.target.closest('[data-landing-prep]')) {
        AUDIO.click();
        openPrep();
        return;
      }
      if (e.target.closest('[data-landing-archive]')) { AUDIO.click(); openArchive(); return; }
      if (e.target.closest('[data-landing-help]')) { AUDIO.click(); openHelp(); return; }
      if (e.target.closest('[data-squad-manage]')) { AUDIO.click(); openSquadManager(); return; }
    });

    /* ---------- 行动大厅 ---------- */
    $('screen-home').addEventListener('click', function (e) {
      var routeAction = e.target.closest('[data-route-action]');
      if (routeAction) {
        AUDIO.click();
        var ra = routeAction.getAttribute('data-route-action');
        if (ra === 'roster') openRoster();
        else if (ra === 'archive') openArchive();
        else if (ra === 'honor') openHonor();
        else if (ra === 'help') openHelp();
        return;
      }
      if (e.target.closest('#btn-adjust-prep')) { AUDIO.click(); openPrep(); return; }
      if (e.target.closest('[data-lobby-recruit]')) { AUDIO.click(); openRecruit({}); return; }
      if (e.target.closest('[data-lobby-roster]')) { AUDIO.click(); openSquadManager(); return; }
      if (e.target.closest('[data-pending-loot]')) { AUDIO.click(); openLootModal(); return; }
    });

    var deploy = $('btn-deploy');
    if (deploy) {
      deploy.addEventListener('click', function () {
        if (this.disabled) return;
        AUDIO.click();
        if (!state.run || state.run.status !== 'active') {
          chooseDifficulty(function (difficultyId) {
            var run = createFreshRun(difficultyId, { keepState: true });
            if (!run) { toast('没有可部署的队员'); return; }
            state.run = run;
            goLobby();
            openNodeMission(run.node, true);
          });
          return;
        }
        openNodeMission(state.run.node, true);
      });
    }

    /* ---------- 返回 ---------- */
    var back = document.querySelector('[data-back="home"]');
    if (back) back.addEventListener('click', function () { AUDIO.click(); goLobby(); });

    var backLanding = document.querySelector('[data-back="landing"]');
    if (backLanding) backLanding.addEventListener('click', function () { AUDIO.click(); showLanding(); });

    /* ---------- 实时战斗 ---------- */
    $('btn-pause').addEventListener('click', function () { togglePause(); AUDIO.click(); });

    /* v3.9.0 指挥舱：顶栏读数开合，遮罩/✕ 关闭，Esc 也关 */
    if ($('tac-dock-toggle')) {
      $('tac-dock-toggle').addEventListener('click', function () { toggleDock(); });
    }
    if ($('tac-dock-close')) {
      $('tac-dock-close').addEventListener('click', function () { setDock(false); });
    }
    if ($('tac-dock-scrim')) {
      $('tac-dock-scrim').addEventListener('click', function () { setDock(false); });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && gameBack()) e.preventDefault();
    });


    $('btn-speed').addEventListener('click', function () {
      var pb = state.playback;
      if (!pb || pb.done) return;
      pb.speed = pb.speed === 1 ? 2 : 1;
      $('btn-speed').textContent = pb.speed + '×';
      AUDIO.click();
    });

    $('btn-to-report').addEventListener('click', function () { AUDIO.click(); showDebriefFromSim(); });

    $('screen-tac').addEventListener('click', function (e) {
      var t;
      if ((t = e.target.closest('[data-op-sheet]'))) {
        AUDIO.click();
        var opId = t.getAttribute('data-op-sheet');
        if (state.rtSession && state.tac && state.tac.setViewFloor) {
          var op = state.rtSession.snapshot().operators.find(function (unit) { return unit.id === opId; });
          if (op && op.entered && !op.outside) state.tac.setViewFloor(op.floor || 0);
        }
        openOpSheet(opId);
        return;
      }
      if ((t = e.target.closest('[data-cmd-posture]'))) {
        issueCmd('posture', t.getAttribute('data-cmd-posture'));
        return;
      }
      if ((t = e.target.closest('[data-cmd-focus]'))) {
        var mode = t.getAttribute('data-cmd-focus');
        if (mode === 'clear') {
          if (state.rtSession) state.rtSession.setFocus(null);
          state.cmdUi.focusId = null;
          state.cmdUi.focusMode = false;
          var hh = $('tac-focus-hint');
          if (hh) hh.classList.add('hidden');
          AUDIO.click();
          renderCmdPanel();
        } else {
          AUDIO.click();
          toggleFocusMode();
        }
        return;
      }
      if ((t = e.target.closest('[data-cmd-contain]'))) {
        var cmode = t.getAttribute('data-cmd-contain');
        if (cmode === 'clear') {
          if (state.rtSession) state.rtSession.setContain(null);
          state.cmdUi.containId = null;
          state.cmdUi.containLabel = '';
          state.cmdUi.containMode = false;
          var ch = $('tac-focus-hint');
          if (ch) ch.classList.add('hidden');
          AUDIO.click();
          renderCmdPanel();
        } else {
          AUDIO.click();
          toggleContainMode();
        }
        return;
      }
      if ((t = e.target.closest('[data-cmd-gear-op]'))) {
        issueCmd('gear-op', t.getAttribute('data-cmd-gear-op'));
        return;
      }
      if ((t = e.target.closest('[data-cmd-gear-cancel]'))) {
        state.cmdUi.pendingGear = null;
        AUDIO.click();
        renderCmdPanel();
        return;
      }
      if ((t = e.target.closest('[data-cmd-gear]'))) {
        issueCmd('gear', t.getAttribute('data-cmd-gear'));
        return;
      }
      if ((t = e.target.closest('[data-cmd-retreat]'))) {
        issueCmd('retreat');
      }
    });

    $('btn-return').addEventListener('click', function () { AUDIO.click(); finishNodeFlow(); });

    $('debrief-body').addEventListener('click', function (e) {
      var tab = e.target.closest('[data-debrief-tab]');
      if (!tab) return;
      var selected = tab.getAttribute('data-debrief-tab');
      if (state.debriefTab === selected) return;
      state.debriefTab = selected;
      AUDIO.click();
      var body = $('debrief-body');
      body.querySelectorAll('[data-debrief-tab]').forEach(function (button) {
        var active = button === tab;
        button.classList.toggle('on', active);
        button.setAttribute('aria-selected', String(active));
      });
      body.querySelector('.debrief-pane-result').classList.toggle('hidden', selected !== 'result');
      body.querySelector('.debrief-pane-roster').classList.toggle('hidden', selected !== 'roster');
    });

    /* ---------- 独立页：角色池 ---------- */
    $('roster-body').addEventListener('click', function (e) {
      var t;
      if ((t = e.target.closest('[data-toggle-char]'))) {
        AUDIO.click();
        toggleDeployChar(t.getAttribute('data-toggle-char'));
        return;
      }
      if ((t = e.target.closest('[data-rename-char]'))) {
        AUDIO.click();
        openRenameCharacter(t.getAttribute('data-rename-char'));
        return;
      }
      if ((t = e.target.closest('[data-dismiss-char]'))) {
        AUDIO.click();
        confirmDismissCharacter(t.getAttribute('data-dismiss-char'));
        return;
      }
      if ((t = e.target.closest('[data-unsniper]'))) {
        AUDIO.click();
        RUN.setSniper(state.meta, null);
        RUN.saveMeta(state.meta);
        renderSquadScreen();
        toast('狙击手已卸下支援槽');
        return;
      }
      if ((t = e.target.closest('[data-save-squad-name]'))) {
        var input = $('squad-name-input');
        var nextName = String((input && input.value) || '').trim().replace(/\s+/g, '').slice(0, 12) || 'BR-04';
        state.settings.roster.squadName = nextName;
        saveSettings();
        refreshRoster();
        if (state.run) renderHome();
        renderSquadScreen();
        toast('小队代号已保存 · ' + nextName);
        return;
      }
      if ((t = e.target.closest('[data-open-recruit]'))) { AUDIO.click(); openRecruit({}); return; }
      if ((t = e.target.closest('[data-emergency-recruit]'))) { AUDIO.click(); openEmergencyRecruit(); return; }
      /* 槽位条：已编入 → 滚到对应队员卡；空缺 → 直通招募；狙击槽 → 滚到支援槽 */
      if ((t = e.target.closest('[data-slot-char]'))) {
        AUDIO.click();
        var cid = t.getAttribute('data-slot-char');
        var anchor = document.querySelector('[data-toggle-char="' + cid + '"]');
        var card = anchor && anchor.closest ? anchor.closest('.char-card') : null;
        if (card) {
          if (card.scrollIntoView) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
          card.classList.add('flash');
          setTimeout(function () { card.classList.remove('flash'); }, 620);
        }
        return;
      }
      if ((t = e.target.closest('[data-slot-sniper]'))) {
        AUDIO.click();
        var sslot = document.querySelector('.sniper-slot');
        if (sslot && sslot.scrollIntoView) sslot.scrollIntoView({ block: 'center', behavior: 'smooth' });
        if (!RUN.sniperOf(state.meta)) toast('狙击支援槽空缺 · 战后招募有 40% 概率出现狙击批');
        return;
      }
      if ((t = e.target.closest('[data-slot-empty]'))) {
        AUDIO.click();
        if ((state.meta.recruitOffers || []).length) openRecruit({});
        else toast('空缺槽位：先处理战后招募，或从下方角色池编入队员');
        return;
      }
      /* v3.5.4：点卡片空白处看详情。所有按钮都已在上面的分支里 return，
         所以走到这里的一定不是「编入 / 改名 / 解雇」。 */
      if ((t = e.target.closest('[data-char-detail]'))) {
        AUDIO.click();
        openCharDetail(t.getAttribute('data-char-detail'));
        return;
      }
    });

    /* ---------- 独立页：手册 ---------- */
    $('help-body').addEventListener('click', function (e) {
      var updateButton = e.target.closest('[data-content-action]');
      if (updateButton) {
        AUDIO.click();
        handleContentAction(updateButton.getAttribute('data-content-action'));
        return;
      }
      if (e.target.closest('[data-start-tour]')) {
        AUDIO.click();
        state.overlayReturn = 'landing';
        showLanding();
        setTimeout(startTour, 260);
        return;
      }
      var tab = e.target.closest('[data-help-tab]');
      if (!tab) return;
      AUDIO.click();
      renderHelp(tab.getAttribute('data-help-tab'));
    });

    /* ---------- 独立页：档案馆 ---------- */
    $('screen-archive').addEventListener('click', function (e) {
      var tab = e.target.closest('[data-arc-tab]');
      if (tab) {
        AUDIO.click();
        state.archiveTab = tab.getAttribute('data-arc-tab');
        renderArchive();
        return;
      }
      var relic = e.target.closest('[data-archive]');
      if (relic) {
        AUDIO.click();
        openArchiveEntry(relic.getAttribute('data-archive'));
        return;
      }
      var elite = e.target.closest('[data-elite]');
      if (elite) {
        AUDIO.click();
        openEliteEntry(elite.getAttribute('data-elite'));
        return;
      }
      var custom = e.target.closest('[data-custom]');
      if (custom) {
        AUDIO.click();
        openCustomEntry(custom.getAttribute('data-custom'));
        return;
      }
    });

    /* ---------- 独立页返回 ---------- */
    document.addEventListener('click', function (e) {
      var back = e.target.closest ? e.target.closest('[data-overlay-back]') : null;
      if (!back) return;
      AUDIO.click();
      closeOverlay();
    });

    /* ---------- v3.10.0 作战计划屏 ----------
       chip 用委托而不是逐元素绑定：面板每次改一个开关就整块重渲染，
       逐元素绑会在重渲染后全部失效（v3.0 的指令面板踩过这个坑）。 */
    document.addEventListener('click', function (e) {
      var chip = e.target.closest ? e.target.closest('[data-plan-key]') : null;
      if (!chip) return;
      applyPlanChip(chip.getAttribute('data-plan-key'), chip.getAttribute('data-plan-val'));
    });

    $('btn-plan-back').addEventListener('click', function () { AUDIO.click(); preparationBack(); });
    $('btn-plan-cancel').addEventListener('click', function () { AUDIO.click(); leavePreparation(); });

    $('plan-body').addEventListener('click', function (e) {
      if (state.ordering || !state.prepDraft) return;
      var target = e.target.closest('button');
      if (!target || target.disabled) return;
      var d = state.prepDraft, result;
      if (target.hasAttribute('data-prep-member')) result = PREP.toggleMember(d, state.meta, target.getAttribute('data-prep-member'));
      else if (target.hasAttribute('data-prep-wearer')) state.prepOpId = target.getAttribute('data-prep-wearer');
      else if (target.hasAttribute('data-prep-item')) result = PREP.assign(d, state.run, state.prepOpId, target.getAttribute('data-prep-item') || null);
      else if (target.hasAttribute('data-prep-clear')) d.selectedIds.forEach(function (id) { d.specials[id] = null; });
      else if (target.hasAttribute('data-prep-posture')) d.posture = target.getAttribute('data-prep-posture');
      else if (target.hasAttribute('data-prep-page')) state.prepPages[d.step] += Number(target.getAttribute('data-prep-page'));
      else if (target.hasAttribute('data-prep-step')) {
        var step = Number(target.getAttribute('data-prep-step'));
        if (step > d.completed) return;
        if (step > d.step && !preparationValidation().ok) { prepNotice(preparationValidation().errors[0]); return; }
        d.step = step;
      } else return;
      if ((!result || result.ok) && target.matches('[data-prep-member], [data-prep-item], [data-prep-clear], [data-prep-posture]')) d.edited = true;
      AUDIO.click();
      var pageDirection = target.getAttribute('data-prep-page');
      renderPreparation();
      if (pageDirection !== null) {
        var pages = $('plan-body').querySelector('.prep-pages');
        var next = pages && (pages.querySelector('[data-prep-page="' + pageDirection + '"]:enabled') || pages.querySelector('button:enabled'));
        if (next) next.focus();
      }
      if (result && !result.ok) prepNotice(result.error || (result.errors && result.errors[0]) || '无法完成选择');
    });

    var planGo = $('btn-plan-go');
    if (planGo) planGo.addEventListener('click', function () {
      AUDIO.click();
      preparationNext();
    });

    document.addEventListener('pointerdown', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (b && !b.disabled && state.settings.sound) AUDIO.tick();
    }, true);
  }

  function init() {
    var contentStorage = null;
    try { contentStorage = window.localStorage; } catch (err) { /* store unavailable */ }
    contentUpdates = window.CQBContentUpdate.updater(window.CQBContentNative, contentStorage,
      RUN.SPECIALS.map(function (sp) { return sp.id; }));
    state.meta = RUN.loadMeta();
    state.settings = loadSettings();
    migrateLegacyProfile();
    state.run = loadRun();
    syncMetaFromRun(state.run);
    state.roster = buildRoster();
    if (state.run && state.run.status === 'active') {
      syncRunSquad(state.run, state.roster);
      saveRun();
    }
    AUDIO.setEnabled(state.settings.sound);
    updateSoundBtn();
    applyTheme(state.settings.theme);
    bindEvents();
    renderLanding();
    showScreen('landing');
    /* 只对真正的新档自动弹：runs 为 0 且没看过（跳过也算看过）。
       老玩家升级上来 runs > 0，不会被打断。 */
    if (!state.settings.tourDone && (!state.meta || !state.meta.runs)) {
      setTimeout(startTour, 680);
    }
  }

  init();
})();
