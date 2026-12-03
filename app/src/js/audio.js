/* 破门时刻 · 极简 WebAudio 音效（无外部资源） */
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var enabled = true;
  var noiseBuffer = null;

  function ensure() {
    if (!enabled) return null;
    try {
      if (!ctx) {
        var Ctx = root.AudioContext || root.webkitAudioContext;
        if (!Ctx) return null;
        ctx = new Ctx();
        master = ctx.createGain();
        master.gain.value = 0.22;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    } catch (e) {
      return null;
    }
  }

  function getNoise() {
    if (!ctx) return null;
    if (noiseBuffer) return noiseBuffer;
    var len = Math.floor(ctx.sampleRate * 1.2);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = noiseBuffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return noiseBuffer;
  }

  function tone(freq, dur, type, gain, slideTo) {
    var c = ensure();
    if (!c) return;
    try {
      var osc = c.createOscillator();
      var g = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, c.currentTime);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + dur);
      g.gain.setValueAtTime(0.0001, c.currentTime);
      g.gain.exponentialRampToValueAtTime(gain || 0.12, c.currentTime + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
      osc.connect(g);
      g.connect(master);
      osc.start();
      osc.stop(c.currentTime + dur + 0.02);
    } catch (e) { /* ignore */ }
  }

  function noise(dur, filterFreq, gain, type) {
    var c = ensure();
    if (!c) return;
    try {
      var src = c.createBufferSource();
      src.buffer = getNoise();
      var filter = c.createBiquadFilter();
      filter.type = type || 'lowpass';
      filter.frequency.value = filterFreq || 1200;
      var g = c.createGain();
      g.gain.setValueAtTime(gain || 0.2, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(master);
      src.start();
      src.stop(c.currentTime + dur + 0.02);
    } catch (e) { /* ignore */ }
  }

  /* ---------- 分层打击音 ---------- */
  var gateAt = {};

  /* 同类音效限流，避免连发时把主输出压爆 */
  function gate(key, ms) {
    var t = Date.now();
    if (gateAt[key] && t - gateAt[key] < ms) return false;
    gateAt[key] = t;
    return true;
  }

  var GUN = {
    rifle: { body: 165, tail: 62, noiseFreq: 1900, gain: 0.26 },
    smg: { body: 210, tail: 88, noiseFreq: 2400, gain: 0.19 },
    pistol: { body: 240, tail: 110, noiseFreq: 2600, gain: 0.17 },
    enemy: { body: 140, tail: 52, noiseFreq: 1500, gain: 0.22 }
  };

  var ambient = null;

  function startAmbient() {
    var c = ensure();
    if (!c || ambient) return;
    try {
      var src = c.createBufferSource();
      src.buffer = getNoise();
      src.loop = true;
      var filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 240;
      var g = c.createGain();
      g.gain.value = 0.0001;
      g.gain.exponentialRampToValueAtTime(0.05, c.currentTime + 0.9);
      src.connect(filter);
      filter.connect(g);
      g.connect(master);
      src.start();
      ambient = { src: src, gain: g };
    } catch (e) { /* ignore */ }
  }

  function stopAmbient() {
    if (!ambient || !ctx) return;
    try {
      ambient.gain.gain.cancelScheduledValues(ctx.currentTime);
      ambient.gain.gain.setValueAtTime(ambient.gain.gain.value || 0.0001, ctx.currentTime);
      ambient.gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
      ambient.src.stop(ctx.currentTime + 0.62);
    } catch (e) { /* ignore */ }
    ambient = null;
  }

  var API = {
    init: function () { ensure(); },
    setEnabled: function (v) {
      enabled = !!v;
      if (enabled) ensure();
      else stopAmbient();
    },
    isEnabled: function () { return enabled; },
    click: function () {
      tone(520, 0.03, 'square', 0.04);
    },
    tick: function () {
      tone(900, 0.018, 'square', 0.02);
    },
    radio: function (important) {
      tone(important ? 1320 : 1100, 0.035, 'square', important ? 0.055 : 0.03);
      noise(0.05, 2200, 0.018, 'highpass');
    },
    shot: function (kind) {
      var g = GUN[kind] || GUN.rifle;
      if (!gate('shot', 36)) return;
      noise(0.085, g.noiseFreq, g.gain);
      tone(g.body, 0.06, 'triangle', g.gain * 0.6, g.tail);
    },
    /* 连发：按发数排开，最后一发略重 */
    burst: function (n, kind) {
      var count = Math.max(1, Math.min(4, n || 2));
      for (var i = 0; i < count; i++) {
        (function (i) {
          setTimeout(function () { API.shot(kind); }, i * 70);
        })(i);
      }
    },
    /* v3.13.0：敌方打偏的枪声。旧版打偏是无声的，敌人只有命中你时才
       存在——听到的射速不足实际的两成。这里门限放到 140ms：六七个
       敌人同时开火时全放会糊成白噪声，抽样后仍能听出「对面在压枪」。 */
    enemyShot: function () {
      if (!gate('enemyShot', 140)) return;
      var g = GUN.enemy;
      noise(0.07, g.noiseFreq, g.gain * 0.55);
      tone(g.body, 0.05, 'triangle', g.gain * 0.32, g.tail);
    },
    casing: function () {
      if (!gate('casing', 110)) return;
      tone(2600 + Math.random() * 900, 0.028, 'square', 0.022, 1400);
      noise(0.03, 6000, 0.016, 'highpass');
    },
    flesh: function () {
      if (!gate('flesh', 55)) return;
      noise(0.07, 700, 0.13);
      tone(96, 0.06, 'sine', 0.09, 58);
    },
    armor: function () {
      if (!gate('armor', 80)) return;
      tone(1800, 0.05, 'square', 0.045, 900);
      noise(0.06, 4200, 0.05, 'highpass');
    },
    whiz: function () {
      if (!gate('whiz', 160)) return;
      tone(2400, 0.085, 'sine', 0.028, 620);
      noise(0.07, 3600, 0.03, 'highpass');
    },
    step: function () {
      if (!gate('step', 130)) return;
      noise(0.06, 320, 0.055);
    },
    stun: function () {
      if (!gate('stun', 300)) return;
      tone(3100, 0.55, 'sine', 0.03, 2700);
      noise(0.18, 520, 0.05, 'lowpass');
    },
    skill: function () {
      if (!gate('skill', 400)) return;
      tone(620, 0.1, 'triangle', 0.05, 1240);
      setTimeout(function () { tone(1240, 0.14, 'sine', 0.035, 1560); }, 70);
    },
    comms: function () {
      if (!gate('comms', 200)) return;
      noise(0.06, 2000, 0.03, 'bandpass');
      tone(1500, 0.03, 'square', 0.018);
    },
    ambientOn: function () { startAmbient(); },
    ambientOff: function () { stopAmbient(); },
    breach: function () {
      noise(0.42, 520, 0.34);
      tone(70, 0.35, 'sine', 0.22, 38);
    },
    flash: function () {
      noise(0.22, 5200, 0.18, 'highpass');
      tone(2400, 0.14, 'sine', 0.08, 1200);
    },
    casualty: function () {
      tone(560, 0.16, 'sawtooth', 0.09, 320);
      noise(0.12, 900, 0.08);
    },
    alarm: function () {
      tone(720, 0.1, 'square', 0.05);
      setTimeout(function () { tone(520, 0.14, 'square', 0.05); }, 130);
    },
    success: function () {
      [523, 659, 784].forEach(function (f, i) {
        setTimeout(function () { tone(f, 0.22, 'sine', 0.07); }, i * 120);
      });
    },
    fail: function () {
      tone(220, 0.4, 'sine', 0.1, 110);
      setTimeout(function () { tone(150, 0.5, 'sine', 0.08, 70); }, 180);
    }
  };

  root.CQBAudio = API;
})(typeof self !== 'undefined' ? self : this);
