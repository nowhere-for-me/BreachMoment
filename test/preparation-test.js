/* 无头确定性回归：准备草稿隔离、4+1、外部失效、装备集合守恒。 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const PREP = require('../app/src/js/preparation.js');
let count = 0;
function test(name, fn) {
  try { fn(); count++; console.log('PASS ' + name); }
  catch (error) { console.error('FAIL ' + name); throw error; }
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function fixture() {
  const meta = RUN.defaultMeta();
  meta.characters = ['scout', 'breacher', 'assaulter', 'gunner', 'scout', 'sniper'].map((cls, i) => ({
    id: 'C' + (i + 1), cls, status: 'ok', injury: i, pollution: i * 9,
    elite: i === 4, eliteId: i === 4 ? 'elite_test' : null
  }));
  meta.squadIds = ['C1', 'C2', 'C3', 'C4'];
  meta.sniperId = 'C6';
  const run = {
    id: 1, status: 'active', inventory: ['quietBell', 'coldPlate'],
    squad: {
      C1: { special: 'emptyCup', injury: 4, pollution: 37, status: 'ok' },
      C2: { special: null, injury: 2, pollution: 41, status: 'ok' },
      C3: { special: 'foldPage', injury: 1, pollution: 12, status: 'ok' },
      C4: { special: null, injury: 0, pollution: 0, status: 'ok' },
      C6: { special: 'echoChamber', injury: 3, pollution: 81, status: 'ok' }
    },
    sentinel: { untouched: true }
  };
  return { meta, run };
}
function sameSources(before, meta, run) { assert.deepStrictEqual({ meta, run }, before); }
function physicalItems(run) {
  return run.inventory.concat(Object.values(run.squad).map(st => st && st.special).filter(Boolean));
}
function assertConserved(before, run) {
  const physical = physicalItems(run);
  assert.strictEqual(new Set(physical).size, physical.length, 'every item has exactly one location');
  assert.deepStrictEqual(physical.slice().sort(), before.slice().sort());
}

test('browser IIFE and CommonJS expose matching independent APIs', () => {
  const context = { CQBRun: RUN, CQBChars: CHARS };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/src/js/preparation.js'), 'utf8'), context);
  assert.deepStrictEqual(Object.keys(context.CQBPreparation).sort(), Object.keys(PREP).sort());
  assert.deepStrictEqual(PREP.STEPS, ['squad', 'gear', 'tactics', 'confirm']);
});

test('create yields specified shape and independent arrays; fresh posture is stealth', () => {
  const { meta, run } = fixture(), before = clone({ meta, run });
  const draft = PREP.create(meta, run, 'battle-1');
  assert.deepStrictEqual(draft, {
    key: 'battle-1', step: 0, selectedIds: ['C1', 'C2', 'C3', 'C4'],
    specials: { C1: 'emptyCup', C2: null, C3: 'foldPage', C4: null }, posture: 'stealth', completed: 0
  });
  draft.selectedIds.pop(); draft.specials.C1 = null;
  sameSources(before, meta, run);
});

test('autonomous recommendation benches the least fit member without rewriting a saved manual draft', () => {
  const { meta, run } = fixture();
  meta.characters[4].injury = 0;
  meta.characters[4].pollution = 0;
  const before = clone({ meta, run });
  const draft = PREP.create(meta, run, 'observer', { recommend: true });
  assert.deepEqual(draft.selectedIds, ['C2', 'C3', 'C4', 'C5']);
  assert(PREP.validate(draft, meta, run).ok);
  sameSources(before, meta, run);
  assert(PREP.toggleMember(draft, meta, 'C5').ok);
  assert(PREP.toggleMember(draft, meta, 'C1').ok);
  run.preparation = clone(draft);
  assert.deepEqual(PREP.create(meta, run, 'observer', { recommend: true }), draft);
});

test('fresh selection filters absent, duplicate, support and both meta/run disabled members without autofill', () => {
  const { meta, run } = fixture();
  meta.characters[1].status = 'wia'; run.squad.C3.status = 'kia';
  meta.squadIds = ['missing', 'C6', 'C2', 'C3', 'C1', 'C1'];
  assert.deepStrictEqual(PREP.create(meta, run, 'key').selectedIds, ['C1']);
  meta.squadIds = [];
  assert.deepStrictEqual(PREP.create(meta, run, 'key').selectedIds, []);
});

test('max four combat members; sniper never consumes a slot; owned elite is selectable', () => {
  const { meta, run } = fixture();
  meta.squadIds = ['C6', 'C1', 'C2', 'C3', 'C4', 'C5'];
  const d = PREP.create(meta, run, 'key');
  assert.strictEqual(d.selectedIds.length, 4);
  assert(!PREP.toggleMember(d, meta, 'C5').ok);
  assert(!PREP.toggleMember(d, meta, 'C6').ok);
  assert(PREP.toggleMember(d, meta, 'C4').ok);
  assert(PREP.toggleMember(d, meta, 'C5').ok);
  assert(PREP.validate(d, meta, run).ok);
  assert.strictEqual(meta.sniperId, 'C6');
});

test('toggle rejects all disabled states; removal allows clearing stale selections', () => {
  for (const status of ['wia', 'kia', 'lost', 'retired', 'injured']) {
    const { meta, run } = fixture();
    const d = PREP.create(meta, run, 'key');
    PREP.toggleMember(d, meta, 'C4');
    meta.characters[4].status = status;
    const before = clone(d);
    assert(!PREP.toggleMember(d, meta, 'C5').ok);
    assert.deepStrictEqual(d, before);
    meta.characters[0].status = status;
    assert(!PREP.validate(d, meta, run).ok);
    assert(PREP.toggleMember(d, meta, 'C1').ok);
  }
  const { meta, run } = fixture(), d = PREP.create(meta, run, 'key');
  d.selectedIds.slice().forEach(id => assert(PREP.toggleMember(d, meta, id).ok));
  assert.deepStrictEqual(d.selectedIds, []);
  assert.deepStrictEqual(d.specials, {});
  assert(!PREP.validate(d, meta, run).ok);
});

test('same-key resume keeps step, progress, posture, empty squad and equipment choices without aliases', () => {
  const { meta, run } = fixture();
  run.preparation = PREP.create(meta, run, 'battle-1');
  run.preparation.step = 3; run.preparation.completed = 7;
  run.preparation.posture = 'rescue'; run.preparation.specials.C1 = null;
  const before = clone({ meta, run });
  const d = PREP.create(meta, run, 'battle-1');
  assert.deepStrictEqual(d, run.preparation);
  d.selectedIds.pop(); d.specials.C2 = 'quietBell';
  sameSources(before, meta, run);
  run.preparation.selectedIds = []; run.preparation.specials = {};
  assert.deepStrictEqual(PREP.create(meta, run, 'battle-1').selectedIds, []);
  assert.strictEqual(PREP.create(meta, run, 'battle-2').step, 0);
  run.preparation.expired = true;
  assert.strictEqual(PREP.create(meta, run, 'battle-1').step, 0);
});

test('resume preserves invalidated choices for explicit validation rather than silent replacement', () => {
  const { meta, run } = fixture();
  run.preparation = PREP.create(meta, run, 'key');
  meta.characters[0].status = 'kia'; run.squad.C3.special = null;
  const resumed = PREP.create(meta, run, 'key');
  assert.deepStrictEqual(resumed.selectedIds, ['C1', 'C2', 'C3', 'C4']);
  assert.strictEqual(resumed.specials.C3, 'foldPage');
  assert(!PREP.validate(resumed, meta, run).ok);
});

test('availableItems unions ALL owners including sniper/bench and deduplicates without writes', () => {
  const { meta, run } = fixture();
  run.inventory.push('emptyCup', 'quietBell'); run.squad.unknown = { special: 'foldPage' };
  const before = clone({ meta, run });
  assert.deepStrictEqual(PREP.availableItems(run), ['quietBell', 'coldPlate', 'emptyCup', 'foldPage', 'echoChamber']);
  sameSources(before, meta, run);
  assert.deepStrictEqual(PREP.availableItems(null), []);
});

test('assign requires selected owner and physical item; transfer clears only draft owner; null unequips', () => {
  const { meta, run } = fixture(), before = clone({ meta, run });
  const d = PREP.create(meta, run, 'key');
  assert(PREP.assign(d, run, 'C2', 'emptyCup').ok);
  assert.strictEqual(d.specials.C1, null); assert.strictEqual(d.specials.C2, 'emptyCup');
  assert(PREP.assign(d, run, 'C2', 'quietBell').ok);
  assert(PREP.assign(d, run, 'C1', 'emptyCup').ok);
  assert(PREP.assign(d, run, 'C3', null).ok);
  assert(PREP.assign(d, run, 'C4', 'echoChamber').ok);
  for (const pair of [['C5', 'quietBell'], ['C1', 'boneNail'], ['C1', 'nonexistent'], ['C1', undefined]]) {
    const snapshot = clone(d);
    assert(!PREP.assign(d, run, pair[0], pair[1]).ok);
    assert.deepStrictEqual(d, snapshot);
  }
  assert(PREP.validate(d, meta, run).ok);
  sameSources(before, meta, run);
});

test('validation rejects malformed squad, duplicate member/items, hidden owner and unknown/absent items', () => {
  const { meta, run } = fixture();
  const cases = [
    d => { d.selectedIds = []; },
    d => { d.selectedIds.push('C5'); },
    d => { d.selectedIds[3] = 'C1'; },
    d => { d.selectedIds[3] = 'missing'; },
    d => { d.selectedIds[3] = 'C6'; },
    d => { d.specials.C2 = 'emptyCup'; },
    d => { d.specials.C5 = 'quietBell'; },
    d => { d.specials.C1 = 'boneNail'; },
    d => { d.specials.C1 = 'unknown'; },
    d => { d.specials.C1 = 5; },
    d => { d.posture = 'not-a-posture'; },
    d => { d.posture = 'toString'; },
    d => { d.expired = true; }
  ];
  for (const change of cases) {
    const d = PREP.create(meta, run, 'key'); change(d);
    const before = clone({ meta, run });
    assert(!PREP.validate(d, meta, run).ok);
    assert(!PREP.commit(d, meta, run).ok);
    sameSources(before, meta, run);
  }
  for (const d of [null, {}, { selectedIds: [] }]) assert(!PREP.validate(d, meta, run).ok);
});

test('each exported RUN posture validates and no gear is required', () => {
  const { meta, run } = fixture();
  for (const posture of RUN.POSTURES) {
    const d = PREP.create(meta, run, 'key');
    d.posture = posture.id;
    d.selectedIds.forEach(id => assert(PREP.assign(d, run, id, null).ok));
    assert(PREP.validate(d, meta, run).ok);
  }
});

test('external dismissal, state changes and salvage reject atomic commit', () => {
  for (const invalidate of [
    f => { f.meta.characters.shift(); },
    f => { f.meta.characters[0].status = 'wia'; },
    f => { f.meta.characters[0].cls = 'sniper'; },
    f => { f.run.squad.C1.status = 'kia'; },
    f => { f.run.squad.C1.status = 'wia'; },
    f => { f.run.squad.C1.special = null; }
  ]) {
    const f = fixture(), d = PREP.create(f.meta, f.run, 'key');
    invalidate(f);
    const before = clone(f), draftBefore = clone(d);
    const result = PREP.commit(d, f.meta, f.run);
    assert.strictEqual(result.ok, false); assert(result.errors.length > 0);
    assert.deepStrictEqual(f, before); assert.deepStrictEqual(d, draftBefore);
  }
});

test('commit inherits new member health, leaves every old health field intact, reclaims all benched gear', () => {
  const { meta, run } = fixture(), before = clone({ meta, run });
  const items = PREP.availableItems(run), d = PREP.create(meta, run, 'key');
  PREP.toggleMember(d, meta, 'C3'); PREP.toggleMember(d, meta, 'C4'); PREP.toggleMember(d, meta, 'C5');
  PREP.assign(d, run, 'C5', 'echoChamber'); PREP.assign(d, run, 'C2', 'quietBell');
  d.posture = 'assault'; const draftBefore = clone(d);
  assert(PREP.commit(d, meta, run).ok);
  assert.deepStrictEqual(meta.squadIds, ['C1', 'C2', 'C5']);
  assert.deepStrictEqual(run.squad.C5, { special: 'echoChamber', injury: 4, pollution: 36, status: 'ok' });
  for (const id of Object.keys(before.run.squad)) {
    for (const field of ['injury', 'pollution', 'status']) assert.strictEqual(run.squad[id][field], before.run.squad[id][field]);
  }
  assert.strictEqual(run.squad.C3.special, null); assert.strictEqual(run.squad.C6.special, null);
  assert.deepStrictEqual(run.inventory, ['coldPlate', 'foldPage']);
  assert.deepStrictEqual(meta.characters, before.meta.characters);
  assert.deepStrictEqual(run.sentinel, before.run.sentinel);
  assert.strictEqual(meta.sniperId, 'C6');
  assert.strictEqual(run.posture, undefined, 'posture belongs to draft, not run schema');
  assert.deepStrictEqual(d, draftBefore); assert.notStrictEqual(meta.squadIds, d.selectedIds);
  assertConserved(items, run);
  assert(PREP.commit(d, meta, run).ok); assertConserved(items, run);
});

test('no-equipment commit retains every physical item in inventory, even after clearing squad then reselecting', () => {
  const { meta, run } = fixture(), d = PREP.create(meta, run, 'key'), items = PREP.availableItems(run);
  d.selectedIds.slice().forEach(id => PREP.toggleMember(d, meta, id));
  PREP.toggleMember(d, meta, 'C5');
  assert(PREP.commit(d, meta, run).ok);
  assert.deepStrictEqual(meta.squadIds, ['C5']);
  assert.deepStrictEqual(run.inventory, items);
  assertConserved(items, run);
});

test('legacy duplicate physical locations are normalized, unknown inventory entries are not destroyed', () => {
  const { meta, run } = fixture();
  run.inventory.push('emptyCup', 'emptyCup', 'legacy-item');
  run.squad.bench = { special: 'quietBell', injury: 6, pollution: 99, status: 'wia' };
  const items = PREP.availableItems(run), d = PREP.create(meta, run, 'key');
  assert(PREP.commit(d, meta, run).ok);
  assertConserved(items, run); assert(run.inventory.includes('legacy-item'));
  assert.deepStrictEqual(run.squad.bench, { special: null, injury: 6, pollution: 99, status: 'wia' });
});

test('deterministic multi-edit sequence conserves draft pool and source data until final commit', () => {
  const { meta, run } = fixture(), before = clone({ meta, run }), items = PREP.availableItems(run);
  let d = PREP.create(meta, run, 'key');
  for (let i = 0; i < 100; i++) {
    const id = d.selectedIds[i % d.selectedIds.length], item = i % 3 ? items[i % items.length] : null;
    assert(PREP.assign(d, run, id, item).ok);
    if (i % 7 === 0) {
      const removed = d.selectedIds[0]; PREP.toggleMember(d, meta, removed); PREP.toggleMember(d, meta, removed);
    }
    assert(PREP.validate(d, meta, run).ok);
    const assigned = Object.values(d.specials).filter(Boolean);
    assert.strictEqual(new Set(assigned).size, assigned.length);
    assert.deepStrictEqual(PREP.availableItems(run), items);
    sameSources(before, meta, run);
  }
  assert(PREP.commit(d, meta, run).ok); assertConserved(items, run);
});
console.log('preparation-test: ' + count + ' checks passed');
