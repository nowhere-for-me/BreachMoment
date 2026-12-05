'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// The view builds its static SVG with innerHTML and appends live nodes through
// DOM methods. Model those operations without a browser or a layout engine.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.listeners = new Map();
    this.textContent = '';
    this.markup = '';
    this.viewBoxWrites = 0;
    const classes = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const toggle = (name, on) => {
      const next = classes();
      if (on) next.add(name);
      else next.delete(name);
      this.className = [...next].join(' ');
    };
    this.classList = {
      contains: name => classes().has(name),
      toggle: (name, on = !classes().has(name)) => toggle(name, on),
      add: (...names) => names.forEach(name => toggle(name, true)),
      remove: (...names) => names.forEach(name => toggle(name, false))
    };
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'viewBox') this.viewBoxWrites++;
    if (name === 'style') {
      this.style = Object.fromEntries(String(value).split(';').filter(Boolean).map(rule => rule.split(':')));
    }
  }

  getAttribute(name) { return this.attributes.get(name) ?? null; }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get childElementCount() { return this.children.length; }
  get innerHTML() { return this.markup; }

  set innerHTML(html) {
    this.markup = html;
    this.textContent = '';
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    // Tacview emits paired and self-closing tags with double-quoted attributes.
    const stack = [this];
    for (const match of html.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
      const [, close, tag, attributes, selfClosing, text] = match;
      if (close) {
        assert.equal(stack.pop().tag, tag);
      } else if (tag) {
        const node = new Element(tag);
        for (const [, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) {
          node.setAttribute(name, value);
        }
        stack.at(-1).appendChild(node);
        if (!selfClosing) stack.push(node);
      } else {
        stack.at(-1).textContent += text;
      }
    }
    assert.equal(stack.length, 1);
  }

  appendChild(node) {
    node.parentNode = this;
    this.children.push(node);
    return node;
  }

  removeChild(node) {
    const index = this.children.indexOf(node);
    assert(index >= 0);
    this.children.splice(index, 1);
    node.parentNode = null;
    return node;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  querySelectorAll(selector) {
    const matches = node => {
      if (selector === '*') return true;
      if (selector.startsWith('.')) return selector.slice(1).split('.').every(c => node.classList.contains(c));
      if (selector.startsWith('#')) return node.getAttribute('id') === selector.slice(1);
      return node.tag === selector;
    };
    const result = [];
    for (const child of this.children) {
      if (matches(child)) result.push(child);
      result.push(...child.querySelectorAll(selector));
    }
    return result;
  }

  addEventListener(type, listener) { this.listeners.set(type, listener); }
  click() { this.listeners.get('click')({ type: 'click', target: this }); }
}

function makeBrowser() {
  let time = 1000;
  let id = 0;
  const frames = new Map();
  const timers = new Map();
  const sandbox = {
    CQB_DATA: require('../app/src/js/missions.js'),
    CQBTactics: require('../app/src/js/tactics.js'),
    document: { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) },
    matchMedia: () => ({ matches: false }),
    performance: { now: () => time },
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(frame) { frames.delete(frame); },
    setTimeout(fn, delay) { timers.set(++id, { at: time + delay, fn }); return id; },
    clearTimeout(timer) { timers.delete(timer); }
  };
  sandbox.self = sandbox.window = sandbox;
  const source = require.resolve('../app/src/js/tacview.js');
  vm.runInNewContext(fs.readFileSync(source, 'utf8'), sandbox, { filename: source });

  function advance(ms, afterFrame = () => {}) {
    const end = time + ms;
    while (time < end) {
      time = Math.min(time + 16, end);
      // Take a frame snapshot so callbacks scheduled this frame run on the next one.
      const currentFrames = [...frames.keys()];
      const dueTimers = [...timers.entries()].filter(([, timer]) => timer.at <= time);
      dueTimers.sort(([, a], [, b]) => a.at - b.at);
      for (const [key, timer] of dueTimers) {
        if (timers.delete(key)) timer.fn();
      }
      for (const key of currentFrames) {
        const fn = frames.get(key);
        if (frames.delete(key)) fn(time);
      }
      afterFrame();
    }
  }
  return { tac: sandbox.CQBTac, advance, pending: () => frames.size + timers.size };
}

const browser = makeBrowser();
const wrap = new Element('div');
const container = wrap.appendChild(new Element('div'));
const layout = (x, y, w, h) => ({ room: { x, y, w, h }, walls: [], covers: [] });
const ground = layout(10, 12, 100, 70);
const upper = layout(28, 24, 52, 44);
const entry = { id: 'west', code: 'W', x: 10, y: 36, arrow: 'right' };
const mission = {
  layout: ground,
  entries: [entry],
  floors: [{ name: 'Ground', layout: ground }, { name: 'Upper', layout: upper, entries: [] }],
  overwatch: { available: true, x: 18, y: 25 },
  case: { x: 68, y: 40, floor: 1 }
};
const op = (id, x, y, floor) => ({ id, x, y, floor, entered: true, status: 'ok', facing: 0, hp: 100, hpMax: 100 });
const enemy = (id, x, y, floor) => ({ id, x, y, floor, status: 'active', facing: Math.PI, hp: 100, hpMax: 100 });
let snap = {
  clock: 1,
  operators: [op('alpha', 26, 36, 0), op('bravo', 42, 44, 1)],
  enemies: [
    { ...enemy('guard', 100, 36, 0), behavior: 'guard' },
    enemy('upper', 56, 44, 1),
    enemy('unseen', 76, 36, 0)
  ],
  hostage: { x: 96, y: 40, floor: 0, status: 'safe' }
};
const view = browser.tac.create(container, { hold: true, snapshot: () => snap }, { primaryEntry: entry.id }, mission);
const svg = container.querySelector('.tac-live-svg');
const fogSvg = container.querySelector('.tac-fog-svg');
const mapSvg = container.querySelector('.tac-map-svg');
const layers = [mapSvg, fogSvg, svg];
const floorGroups = mapSvg.querySelectorAll('.tac-floor');
const floorButtons = wrap.querySelectorAll('.tac-floor-btn');
const units = Object.fromEntries(svg.querySelectorAll('.tac-unit').map(node => [node.getAttribute('data-id'), node]));

function overview(floor, { room }) {
  const box = svg.getAttribute('viewBox');
  const [x, y, w, h] = box.trim().split(/\s+/).map(Number);
  assert(x < room.x && y < room.y && x + w > room.x + room.w && y + h > room.y + room.h,
    `floor ${floor} overview includes the whole room with padding`);
  const camera = view.getView();
  assert.equal(camera.floor, floor);
  assert.equal(camera.zoom, 1);
  assert.equal(camera.w, w);
  assert.equal(camera.cx, x + w / 2);
  assert.equal(camera.cy, y + h / 2);
  for (const layer of layers) {
    assert.equal(layer.getAttribute('preserveAspectRatio'), 'xMidYMid meet');
    assert.equal(layer.getAttribute('viewBox'), box, 'all tactical layers line up');
  }
  floorGroups.forEach((node, i) => assert.equal(node.style.display === 'none', i !== floor));
  floorButtons.forEach((button, i) => {
    assert.equal(button.classList.contains('on'), i === floor);
    assert.equal(button.getAttribute('aria-pressed'), String(i === floor));
  });
  for (const selector of ['#tacFogRect', '#tacFogMask', '#tacFogMaskRect']) {
    const fog = fogSvg.querySelector(selector);
    assert.deepEqual(['x', 'y', 'width', 'height'].map(attr => Number(fog.getAttribute(attr))),
      [room.x, room.y, room.w, room.h], `${selector} matches the selected floor`);
  }
  const writes = layers.map(layer => layer.viewBoxWrites);
  return () => {
    assert.equal(svg.getAttribute('viewBox'), box, `floor ${floor} viewBox`);
    assert.deepEqual(layers.map(layer => layer.viewBoxWrites), writes, `floor ${floor} should not rewrite its viewBox`);
    assert.equal(container.style.transform || '', '', 'combat and movement should not transform the viewport');
  };
}

const tracers = () => svg.querySelectorAll('.tac-tracer');
const muzzles = () => svg.querySelectorAll('.tac-muzzle');
const impacts = () => svg.querySelectorAll('.tac-impact');
const assertClearShot = () => {
  assert.equal(tracers().length, 0, 'no lingering tracers');
  assert.equal(muzzles().length, 0, 'no lingering muzzle flashes');
  assert.equal(impacts().length, 0, 'no lingering impact marks');
  assert.equal(svg.querySelectorAll('.tac-unit.firing').length, 0, 'no lingering firing poses');
};

try {
  assert.equal(floorButtons.length, 2);
  assert.equal(floorGroups.length, 2);
  const groundBox = svg.getAttribute('viewBox');
  const stableGround = overview(0, ground);
  const advanceGround = ms => browser.advance(ms, stableGround);

  view.syncState(snap);
  view.handleEvent({ kind: 'breach', entryId: entry.id });
  view.handleEvent({ kind: 'bound', cover: ['alpha'] });
  advanceGround(400);
  const beforeWalk = units.alpha.style.transform;
  const cone = fogSvg.querySelector('.tac-vision-cone');
  const initialPoints = cone.getAttribute('points');
  for (let x = 28; x <= 88; x += 2) {
    snap = { ...snap, clock: snap.clock + 0.04, operators: [{ ...snap.operators[0], x }, snap.operators[1]] };
    view.syncState(snap);
    advanceGround(40);
  }
  advanceGround(400);
  view.syncState(snap);
  assert.notEqual(units.alpha.style.transform, beforeWalk, 'the operator moved inside the fixed frame');
  assert.equal(units.alpha.querySelector('.tac-halo'), null, 'operators have no glow even during cover rotation');
  assert.equal(svg.querySelector('.tac-trail.op'), null, 'walking does not emit a glowing operator trail');
  assert.equal(fogSvg.querySelector('.tac-vision-cone'), cone, 'walking reuses the vision polygon');
  assert.notEqual(cone.getAttribute('points'), initialPoints, 'the polygon follows the moving operator');
  assert.notEqual(units.guard.style.opacity, '0', 'the guard is in the operator’s vision cone');
  assert.equal(units.bravo.style.opacity, '0', 'the upstairs operator is hidden');
  assert.equal(units.CASE.style.opacity, '0', 'the upstairs objective is hidden');

  const weapon = units.alpha.querySelector('.tac-weapon');
  assert(weapon && weapon.getAttribute('transform'), 'operator has a visible weapon pose');
  const aimEast = weapon.getAttribute('transform');
  snap = { ...snap, operators: [{ ...snap.operators[0], facing: 0.4 }, snap.operators[1]] };
  view.syncState(snap);
  advanceGround(400);
  assert.notEqual(weapon.getAttribute('transform'), aimEast, 'weapon follows the operator’s aim');

  const healthy = snap;
  snap = { ...snap, operators: [{ ...snap.operators[0], hp: 40, status: 'downed' }, snap.operators[1]] };
  view.syncState(snap);
  assert(units.alpha.classList.contains('hp-empty'));
  assert(!units.alpha.classList.contains('hp-mid'));
  snap = { ...snap, operators: [{ ...snap.operators[0], status: 'ok' }, snap.operators[1]] };
  view.syncState(snap);
  assert(!units.alpha.classList.contains('hp-empty'));
  assert(units.alpha.classList.contains('hp-mid'), 'recovery restores the cached HP class');
  snap = healthy;
  view.syncState(snap);

  const friendly = { kind: 'engage', opId: 'alpha', targetId: 'guard', shots: 1, targetHp: 75, targetHpMax: 100 };
  const wound = { kind: 'wound', opId: 'alpha', sourceId: 'guard', hp: 75, hpMax: 100 };
  const sniper = { kind: 'sniperShot', targetId: 'guard', result: 'armor', floor: 0 };
  for (const [event, side, result] of [
    [{ ...friendly, result: 'hit' }, 'friendly', 'hit'],
    [{ ...friendly, result: 'miss' }, 'friendly', 'miss'],
    [{ ...friendly, result: 'armor' }, 'friendly', 'armor'],
    [{ kind: 'enemyShot', shooterId: 'guard', targetId: 'alpha' }, 'enemy', 'miss'],
    [wound, 'enemy', 'hit'],
    [sniper, 'sniper', 'armor']
  ]) {
    view.handleEvent(event);
    const label = `${side} ${result}`;
    assert.equal(tracers().length, 1, `${label} shows one immediate tracer`);
    assert(tracers()[0].classList.contains(side), `${label} tracer identifies the shooter`);
    assert(tracers()[0].classList.contains(result), `${label} tracer identifies the result`);
    assert.equal(muzzles().length, 1, `${label} shows one muzzle flash`);
    assert(muzzles()[0].classList.contains(side), `${label} muzzle identifies the shooter`);
    if (side === 'friendly') assert(units.alpha.classList.contains('firing'), 'the operator shows a firing pose');
    if (side === 'enemy') assert(units.guard.classList.contains('firing'), 'the visible enemy shows a firing pose');
    assert(impacts().some(node => node.classList.contains(result)), `${label} shows a matching impact`);
    stableGround();
    // Step through the cleanup window, catching any delayed extra bursts.
    const seen = new Set(tracers());
    browser.advance(1000, () => {
      stableGround();
      tracers().forEach(tracer => seen.add(tracer));
    });
    assert.equal(seen.size, 1, `${label} shows one tracer across the full effect`);
    assertClearShot();
  }

  assert.equal(units.unseen.style.opacity, '0', 'shooter behind the operator stays concealed by fog');
  view.handleEvent({ kind: 'enemyShot', shooterId: 'unseen', targetId: 'alpha' });
  assert.equal(tracers().length, 1, 'an unseen nearby shooter gives a short incoming cue');
  assert.equal(muzzles().length, 0, 'the incoming cue does not show the hidden muzzle');
  assert(Number(tracers()[0].getAttribute('x1')) > snap.enemies[2].x + 1,
    'the incoming cue starts well short of the unseen shooter');
  advanceGround(1000);
  assertClearShot();

  ground.walls.push({ x: 81, y: 31, w: 2, h: 10 });
  view.handleEvent({ kind: 'enemyShot', shooterId: 'unseen', targetId: 'alpha' });
  assertClearShot();
  ground.walls.pop();

  for (const event of [
    { ...friendly, result: 'jam', shots: 0 },
    { ...friendly, result: 'dry', shots: 0 },
    { ...wound, blast: true },
    { ...wound, damageKind: 'blast' },
    { kind: 'guardThreat' },
    { ...friendly, targetId: 'upper', result: 'hit' },
    { ...wound, sourceId: 'upper' },
    { kind: 'enemyShot', shooterId: 'upper', targetId: 'alpha' }
  ]) {
    view.handleEvent(event);
    const noShot = () => {
      assert.equal(tracers().length, 0, `${event.kind} should not show a tracer`);
      assert.equal(muzzles().length, 0, `${event.kind} should not show a muzzle flash`);
      stableGround();
    };
    noShot();
    if (event.blast || event.damageKind === 'blast') {
      assert(impacts().some(node => node.classList.contains('hit')), 'blast still shows an impact');
    }
    browser.advance(1000, noShot);
    assertClearShot();
  }

  view.handleEvent({ ...friendly, result: 'hit' });
  const impactLayer = svg.querySelector('.tac-impacts');
  assert(impactLayer.querySelector('.tac-impact.hit'), 'hit shows an impact above the unit layer');
  assert(svg.children.indexOf(impactLayer) > svg.children.indexOf(svg.querySelector('.tac-units')));
  view.handleEvent({ kind: 'throwable', type: 'smoke', floor: 0, x: 88, y: 36 });
  floorButtons[1].click();
  assert.notEqual(svg.getAttribute('viewBox'), groundBox, 'different floor geometry gets its own overview');
  const stableUpper = overview(1, upper);
  assert.equal(tracers().length, 0, 'floor switch clears live tracers');
  assert.equal(muzzles().length, 0, 'floor switch clears live muzzle flashes');
  assert.equal(impacts().length, 0, 'floor switch clears live impacts');
  assertClearShot();
  assert.equal(units.alpha.style.opacity, '0');
  assert.notEqual(units.bravo.style.opacity, '0');
  assert.equal(units.guard.style.opacity, '0');
  assert.notEqual(units.upper.style.opacity, '0');
  assert.notEqual(units.CASE.style.opacity, '0');
  view.handleEvent({ kind: 'enemyBlast', floor: 0, x: 88, y: 36 });
  floorButtons[1].click();
  view.setViewFloor(2);
  browser.advance(1000, () => {
    stableUpper();
    assert.equal(svg.querySelectorAll('.tac-burst').length, 0, 'previous-floor smoke and blasts stay offscreen');
  });
  assert.equal(view.getView().floor, 1);
  assertClearShot();

  // The app also uses this entry point when an operator arrives by stairs.
  view.setViewFloor(0);
  assert.equal(svg.getAttribute('viewBox'), groundBox, 'stair arrival keeps the same full floor overview');
  const stableReturn = overview(0, ground);
  view.syncState(snap);
  view.handleEvent({ kind: 'frag', depth: 'deep', killedIds: [] });
  view.finalize({ success: true });
  browser.advance(1000, stableReturn);
  assert(container.classList.contains('success'));
  view.handleEvent({ ...friendly, result: 'hit' });
  assert.equal(tracers().length, 1);
} finally {
  view.destroy();
}

assert.equal(container.childElementCount, 0, 'destroy removes the SVG');
assert.equal(wrap.querySelectorAll('.tac-floor-btn').length, 0, 'destroy removes the floor rail');
assert.equal(browser.pending(), 0, 'destroy cancels outstanding frames and effect timers');
// Keep the complete snapshot fixed while the render clock advances. This catches
// regressions where polygons follow the slower snapshot instead of each pose.
const liveBrowser = makeBrowser();
const liveWrap = new Element('div');
const liveContainer = liveWrap.appendChild(new Element('div'));
let livePose = [0, 26, 36, 0];
const liveSnap = { ...snap, operators: [op('alpha', 26, 36, 0)] };
const liveView = liveBrowser.tac.create(liveContainer, {
  hold: true,
  snapshot: () => liveSnap,
  renderPoses(visit) {
    visit('alpha', ...livePose);
    for (const e of liveSnap.enemies) visit(e.id, e.floor, e.x, e.y, e.facing);
  }
}, { primaryEntry: entry.id }, mission);
try {
  const marker = liveContainer.querySelector('.tac-unit.op');
  const weapon = marker.querySelector('.tac-weapon');
  const fogMask = liveContainer.querySelector('.tac-fog-vision');
  for (let i = 1; i <= 8; i++) {
    livePose = [0, 26 + i / 4, 36, i * 0.04];
    liveBrowser.advance(16);
    liveView.syncRenderPoses(false);
    liveView.syncRenderVision(1000 + i * 16);
    const points = liveContainer.querySelector('.tac-vision-cone').getAttribute('points');
    assert.equal(marker.style.transform, `translate(${livePose[1]}px, 36px)`);
    assert.equal(points.split(' ')[0], `${livePose[1]},36`);
    assert.equal(points, fogMask.querySelector('polygon').getAttribute('points'));
    const [x, y] = points.split(' ')[10].split(',').map(Number);
    const deg = Number(weapon.getAttribute('transform').slice(7, -1));
    assert(Math.abs(Math.atan2(y - 36, x - livePose[1]) * 180 / Math.PI - deg) < 0.1);
  }
  const aimAtPause = weapon.getAttribute('transform');
  liveView.handleEvent({ kind: 'engage', opId: 'alpha', targetId: 'guard', shots: 1, result: 'hit' });
  liveView.setFrozen(true);
  assert.equal(weapon.getAttribute('transform'), aimAtPause, 'shot playback keeps the operator aim from the interpolated pose');
  liveBrowser.advance(200);
  liveView.syncRenderVision(1328);
  assert.equal(weapon.getAttribute('transform'), aimAtPause);
  liveView.setFrozen(false);
  livePose = [1, 42, 44, 0];
  liveView.syncRenderPoses(false);
  liveView.syncRenderVision(1344);
  assert.equal(marker.style.visibility, 'hidden', 'departed floor marker vanishes before the next snapshot');
  assert.equal(liveContainer.querySelector('.tac-vision-cone'), null);
  liveSnap.operators[0] = op('alpha', 42, 44, 1);
  liveView.setViewFloor(1);
  assert.equal(marker.style.visibility, '');
  assert.equal(marker.style.transform, 'translate(42px, 44px)');
} finally {
  liveView.destroy();
}
console.log('PASS tacview overview, interpolated vision, floor selection and transient shot feedback');
