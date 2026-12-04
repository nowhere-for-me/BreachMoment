/* 破门时刻 · 本地 BGM / 音效。素材来源见 assets/audio/CREDITS.txt。 */
(function (root) {
  'use strict';

  var doc = root.document;
  var enabled = true;
  var unlocked = false;
  var scene = 'menu';
  var music = null;
  var voices = [];
  var clips = Object.create(null);
  var gateAt = Object.create(null);
  var burstTimers = [];
  var MAX_VOICES = 8;
  var DIR = 'audio/';
  var MUSIC = {
    menu: ['menu.mp3', 0.20],
    combat: ['combat.mp3', 0.14]
  };
  /* 文件、音量、最短重播间隔（ms）。重要提示和枪声高于脚步及界面回馈。 */
  var FX = {
    click: ['click.ogg', 0.12, 65],
    tick: ['tick.ogg', 0.07, 65],
    radio: ['radio.ogg', 0.20, 130],
    comms: ['radio.ogg', 0.10, 200],
    rifle: ['rifle.ogg', 0.31, 40],
    smg: ['smg.ogg', 0.24, 40],
    pistol: ['pistol.ogg', 0.25, 40],
    enemy: ['enemy.ogg', 0.19, 65],
    enemyShot: ['enemy.ogg', 0.14, 140],
    casing: ['armor.ogg', 0.08, 110],
    flesh: ['impact.ogg', 0.22, 55],
    armor: ['armor.ogg', 0.20, 80],
    whiz: ['whiz.ogg', 0.13, 160],
    step: ['step.ogg', 0.11, 130],
    stun: ['stun.ogg', 0.14, 300],
    skill: ['skill.ogg', 0.22, 400],
    breach: ['breach.ogg', 0.36, 180],
    flash: ['flash.ogg', 0.27, 200],
    casualty: ['fail.ogg', 0.20, 350],
    alarm: ['alarm.ogg', 0.26, 350],
    success: ['success.ogg', 0.26, 650],
    fail: ['fail.ogg', 0.28, 650]
  };

  function canPlay() {
    return enabled && unlocked && !(doc && doc.hidden) && typeof root.Audio === 'function';
  }

  function play(el) {
    try {
      var result = el.play();
      if (result && typeof result.catch === 'function') result.catch(function () {});
    } catch (err) { /* Older WebViews may throw instead of returning a promise. */ }
  }

  function pause(el, rewind) {
    el.pause();
    if (rewind) {
      try { el.currentTime = 0; } catch (err) { /* Metadata may still be loading. */ }
    }
  }

  function syncMusic() {
    if (!canPlay()) {
      if (music) pause(music, false);
      return;
    }
    var track = MUSIC[scene];
    if (!music) {
      music = new root.Audio();
      music.loop = true;
    }
    if (music.getAttribute('src') !== DIR + track[0]) {
      music.src = DIR + track[0];
      music.volume = track[1];
    }
    if (music.paused) play(music);
  }

  function setScene(next) {
    if (scene === next) return;
    scene = next;
    /* Clear queued shots from the prior combat scene before playing new audio. */
    cancelBursts();
    syncMusic();
  }

  function prepareEffects() {
    Object.keys(FX).forEach(function (key) {
      var file = FX[key][0];
      if (clips[file]) return;
      var clip = new root.Audio();
      clip.preload = 'auto';
      clip.src = DIR + file;
      clips[file] = clip;
    });
  }

  function effect(key, priority, group) {
    if (!canPlay()) return;
    var spec = FX[key];
    group = group || key;
    var now = Date.now();
    if (gateAt[group] !== undefined && now - gateAt[group] < spec[2]) return;

    var el = clips[spec[0]];
    var i;
    /* Keep only active media voices. Loud transient cues may replace quieter ones. */
    for (i = voices.length - 1; i >= 0; i--) {
      if (voices[i].el.paused || voices[i].el.ended) voices.splice(i, 1);
    }
    if (voices.length >= MAX_VOICES) {
      var quieter = -1;
      for (i = 0; i < voices.length; i++) {
        if (voices[i].priority < priority &&
            (quieter < 0 || voices[i].priority < voices[quieter].priority)) quieter = i;
      }
      if (quieter < 0) return;
      pause(voices[quieter].el, true);
      voices.splice(quieter, 1);
    }
    if (!el.paused && !el.ended) el = el.cloneNode(false);
    gateAt[group] = now;
    el.volume = spec[1];
    try { el.currentTime = 0; } catch (err) { /* First playback starts at zero. */ }
    voices.push({ el: el, priority: priority });
    play(el);
  }

  function cancelBursts() {
    burstTimers.forEach(function (id) { root.clearTimeout(id); });
    burstTimers = [];
  }

  function stopEffects() {
    cancelBursts();
    voices.forEach(function (voice) { pause(voice.el, true); });
    voices = [];
    gateAt = Object.create(null);
  }

  function unlock(e) {
    if (!e.isTrusted || e.key === 'Escape' || (e.key && e.metaKey)) return;
    if (e.type === 'pointerdown' && e.pointerType !== 'mouse') return;
    API.init();
  }

  var API = {
    init: function () {
      unlocked = true;
      if (canPlay() && !Object.keys(clips).length) prepareEffects();
      syncMusic();
    },
    setEnabled: function (value) {
      enabled = !!value;
      if (enabled && unlocked) API.init();
      else {
        stopEffects();
        syncMusic();
      }
    },
    isEnabled: function () { return enabled; },
    click: function () { effect('click', 1, 'ui'); },
    tick: function () { effect('tick', 1, 'ui'); },
    radio: function (important) { effect(important ? 'radio' : 'comms', 2, 'comms'); },
    comms: function () { effect('comms', 1, 'comms'); },
    shot: function (kind) {
      var key = kind === 'smg' || kind === 'pistol' || kind === 'enemy' ? kind : 'rifle';
      effect(key, key === 'enemy' ? 2 : 3, 'shot');
    },
    burst: function (n, kind) {
      if (!canPlay()) return;
      var count = Math.max(1, Math.min(4, n || 2));
      API.shot(kind);
      for (var i = 1; i < count; i++) {
        (function (delay) {
          var id = root.setTimeout(function () {
            burstTimers.splice(burstTimers.indexOf(id), 1);
            API.shot(kind);
          }, delay);
          burstTimers.push(id);
        })(i * 70);
      }
    },
    enemyShot: function () { effect('enemyShot', 2); },
    casing: function () { effect('casing', 1); },
    flesh: function () { effect('flesh', 2); },
    armor: function () { effect('armor', 2); },
    whiz: function () { effect('whiz', 1); },
    step: function () { effect('step', 1); },
    stun: function () { effect('stun', 2); },
    skill: function () { effect('skill', 2); },
    ambientOn: function () { setScene('combat'); },
    ambientOff: function () { setScene('menu'); },
    breach: function () { effect('breach', 4); },
    flash: function () { effect('flash', 3); },
    casualty: function () { effect('casualty', 3); },
    alarm: function () { effect('alarm', 3); },
    success: function () { effect('success', 4); },
    fail: function () { effect('fail', 4); }
  };

  if (doc) {
    /* Mouse pointerdown and the click generated by touch can unlock playback. */
    doc.addEventListener('pointerdown', unlock, true);
    doc.addEventListener('click', unlock, true);
    doc.addEventListener('keydown', unlock, true);
    doc.addEventListener('visibilitychange', function () {
      if (doc.hidden) {
        stopEffects();
        syncMusic();
      } else if (unlocked && enabled) {
        API.init();
      }
    });
  }
  root.CQBAudio = API;
})(typeof self !== 'undefined' ? self : this);
