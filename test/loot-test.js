/* 无头测试：v3.15.0 收容物获取
   旧版在「未拥有不足 3 件」时回退到全量池，三选一里会出现已经装在
   队员身上的东西；pickLoot 还会把它再写进军械库一次。
   这里锁住四条契约：
   1. 还有 3 件以上没拥有时，候选里绝不出现已拥有；
   2. 只剩 1~2 件时，所有未拥有的必须都露出来，其余用已拥有补位；
   3. 候选自身不重复；
   4. 重复件折算情报点，不产生第二个副本。 */
'use strict';

global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');

const DATA = global.CQB_DATA;
const ALL = RUN.SPECIALS.filter(s => !s.permanent).map(s => s.id);

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function makeMeta(armory) {
  const meta = RUN.defaultMeta();
  meta.armory = (armory || []).slice();
  meta.blueprints = meta.armory.slice();
  meta.characters = DATA.SQUAD.map((o, i) => ({
    id: o.id, name: o.name, codename: o.codename || o.role, role: o.role,
    cls: o.cls, weapon: o.weapon, level: 1, hpMax: 10, acc: 0.6, exposure: 1,
    traits: [], skill: null, injury: 0, pollution: 0, status: 'ok'
  }));
  meta.squadIds = meta.characters.map(c => c.id);
  return meta;
}

function makeRun(meta, seed) {
  const roster = meta.characters.map((c, i) => Object.assign({}, c, { callsign: 'BR-04-' + (i + 1) }));
  return RUN.createRun(meta, seed, roster, 'standard');
}

console.log('== 1. 早期：未拥有充足 ==');
{
  const meta = makeMeta([]);
  const run = makeRun(meta, 1);
  const owned = new Set(run.inventory);
  let dupOwned = 0, dupSelf = 0;
  for (let i = 0; i < 40; i++) {
    const c = RUN.makeLootChoices(run, meta, 2);
    if (c.length !== 3) { dupOwned++; continue; }
    if (new Set(c).size !== c.length) dupSelf++;
    c.forEach(id => { if (owned.has(id) || id === RUN.ECHO.itemId) dupOwned++; });
  }
  check('40 次三选一都不含已拥有', dupOwned === 0, 'hits ' + dupOwned);
  check('候选内部不重复', dupSelf === 0, 'hits ' + dupSelf);
}

console.log('\n== 2. 后期：只剩 2 件未拥有 ==');
{
  const armory = ALL.slice(0, ALL.length - 2);
  const meta = makeMeta(armory);
  const run = makeRun(meta, 2);
  const left = ALL.slice(ALL.length - 2);
  let missing = 0, badSize = 0, dupSelf = 0;
  for (let i = 0; i < 30; i++) {
    const c = RUN.makeLootChoices(run, meta, 2);
    if (c.length !== 3) badSize++;
    if (new Set(c).size !== c.length) dupSelf++;
    left.forEach(id => { if (c.indexOf(id) < 0) missing++; });
  }
  check('剩余的两件每次都出现', missing === 0, 'miss ' + missing);
  check('候选仍是 3 个', badSize === 0, 'bad ' + badSize);
  check('候选内部不重复', dupSelf === 0, 'hits ' + dupSelf);
}

console.log('\n== 3. 全拥有：允许补位，但不重复 ==');
{
  const meta = makeMeta(ALL);
  const run = makeRun(meta, 3);
  let badSize = 0, dupSelf = 0;
  for (let i = 0; i < 20; i++) {
    const c = RUN.makeLootChoices(run, meta, 3);
    if (c.length !== 3) badSize++;
    if (new Set(c).size !== c.length) dupSelf++;
  }
  check('候选仍是 3 个', badSize === 0, 'bad ' + badSize);
  check('候选内部不重复', dupSelf === 0, 'hits ' + dupSelf);
}

console.log('\n== 4. 重复件折算情报 ==');
{
  const first = ALL[0];
  const meta = makeMeta([first]);
  const run = makeRun(meta, 4);
  run.pendingLoot = { nodeId: 'n1', tier: 2, choices: [first] };
  const before = meta.armory.length;
  const intelBefore = meta.intel || 0;
  const res = RUN.pickLoot(run, meta, first);
  check('返回 duplicate 标记', !!res && res.duplicate === true);
  check('军械库不重复增长', meta.armory.length === before, before + ' → ' + meta.armory.length);
  check('折算情报 +3', (meta.intel || 0) === intelBefore + 3, intelBefore + ' → ' + meta.intel);
  check('pendingLoot 已清空', run.pendingLoot === null);
}

console.log('\n== 5. 新件正常入库 ==');
{
  const meta = makeMeta([]);
  const run = makeRun(meta, 5);
  const pick = ALL[5];
  run.pendingLoot = { nodeId: 'n2', tier: 2, choices: [pick] };
  const res = RUN.pickLoot(run, meta, pick);
  check('返回非重复', !!res && res.duplicate === false);
  check('写入军械库', meta.armory.indexOf(pick) >= 0);
  check('写入小队库存', run.inventory.indexOf(pick) >= 0);
}

console.log('\n' + (failures ? 'FAILED: ' + failures : '全部通过'));
process.exit(failures ? 1 : 0);
