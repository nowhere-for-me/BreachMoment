const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../app/src/js/audio.js'), 'utf8');
const assets = path.resolve(__dirname, '../app/src/main/assets');
const calls = [];
const listeners = {};
const timers = new Map();
let now = 0;
let nextTimer = 1;
let rejectNext = false;
let rejectedPlays = 0;

class Audio {
  constructor() {
    this.paused = true;
    this.currentTime = 0;
  }
  getAttribute(name) { return this[name]; }
  set src(value) {
    assert.match(value, /^audio\/[a-z]+\.(mp3|ogg)$/);
    const bytes = fs.readFileSync(path.join(assets, value));
    assert.ok(bytes.length > 1024, value);
    if (value.endsWith('.ogg')) assert.equal(bytes.toString('ascii', 0, 4), 'OggS', value);
    if (value.endsWith('.mp3')) {
      assert.ok(bytes.toString('ascii', 0, 3) === 'ID3' ||
        (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0), value);
    }
    this.file = value;
    this.paused = true;
    this.currentTime = 0;
  }
  get src() { return this.file; }
  cloneNode() {
    const clone = new Audio();
    clone.src = this.src;
    return clone;
  }
  play() {
    calls.push({ action: 'play', clip: this, file: this.src, volume: this.volume });
    if (rejectNext) {
      rejectNext = false;
      return Promise.reject(new Error('NotAllowedError')).catch(error => {
        rejectedPlays++;
        throw error;
      });
    }
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    calls.push({ action: 'pause', clip: this, file: this.src });
    this.paused = true;
  }
}

const root = {
  Audio,
  document: {
    hidden: false,
    addEventListener(type, handler) { listeners[type] = handler; }
  },
  setTimeout(handler, ms) {
    const id = nextTimer++;
    timers.set(id, { handler, at: now + ms });
    return id;
  },
  clearTimeout(id) { timers.delete(id); }
};
vm.runInNewContext(source, { self: root, Date: { now: () => now } });
const audio = root.CQBAudio;
const played = (file) => calls.filter(c => c.action === 'play' && c.file === 'audio/' + file);
const last = () => calls.at(-1);
const advance = (ms) => {
  const end = now + ms;
  Array.from(timers.entries()).sort((a, b) => a[1].at - b[1].at).forEach(([id, task]) => {
    if (task.at <= end && timers.delete(id)) {
      now = task.at;
      task.handler();
    }
  });
  now = end;
};

(async () => {
  audio.setEnabled(true);
  audio.ambientOn();
  audio.shot('rifle');
  listeners.click({ type: 'click', isTrusted: false });
  listeners.pointerdown({ type: 'pointerdown', pointerType: 'touch', isTrusted: true });
  assert.equal(calls.length, 0, 'Startup, a synthetic click and touch press must stay quiet');

  listeners.click({ type: 'click', isTrusted: true });
  assert.equal(last().file, 'audio/combat.mp3');
  const music = last().clip;
  assert.equal(music.loop, true);
  audio.ambientOn();
  assert.equal(played('combat.mp3').length, 1);

  audio.tick();
  audio.click();
  assert.equal(played('tick.ogg').length, 1);
  assert.equal(played('click.ogg').length, 0, 'Pointer tick and click share a cooldown');
  audio.burst(9, 'rifle');
  advance(210);
  assert.equal(played('rifle.ogg').length, 4, 'Burst length is capped and spaced');
  assert.ok(played('rifle.ogg')[0].volume > played('combat.mp3')[0].volume);

  audio.setEnabled(false);
  assert.equal(audio.isEnabled(), false);
  assert.equal(music.paused, true);
  assert.ok(calls.filter(c => c.action === 'play').every(c => c.clip.paused));
  audio.ambientOff();
  audio.breach();
  assert.equal(played('menu.mp3').length, 0);
  audio.setEnabled(true);
  assert.equal(last().file, 'audio/menu.mp3');
  assert.equal(last().clip, music, 'Scene changes reuse the unlocked media element');

  audio.ambientOn();
  audio.burst(4, 'pistol');
  assert.equal(timers.size, 3);
  audio.ambientOff();
  assert.equal(timers.size, 0);
  advance(250);
  assert.equal(played('pistol.ogg').length, 1);

  root.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(music.paused, true);
  audio.breach();
  assert.equal(played('breach.ogg').length, 0);
  root.document.hidden = false;
  listeners.visibilitychange();
  assert.equal(last().file, 'audio/menu.mp3');
  assert.equal(music.paused, false);

  rejectNext = true;
  audio.breach();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rejectedPlays, 1);
  advance(200);
  audio.breach();
  assert.equal(played('breach.ogg').length, 2);

  audio.setEnabled(false);
  audio.setEnabled(true);
  ['click', 'step', 'whiz', 'stun', 'casing', 'comms', 'skill', 'enemyShot'].forEach(name => audio[name]());
  audio.breach();
  const active = new Set(calls.filter(c => c.action === 'play' && !c.clip.paused && !c.clip.loop).map(c => c.clip));
  assert.equal(active.size, 8);
  assert.ok(active.has(last().clip), 'High-priority cue can replace a low-priority voice');
  console.log('audio-test passed (assets, activation, loop, master toggle, visibility, bursts and mix limits)');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
