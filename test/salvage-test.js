/* 无头测试：v3.7.0 拆解与招募刷新
   1) 拆解把持有件换成情报点，数量按等级 2/4/7/12；
   2) 蓝图保留，以后还能从战利品里抽回来；
   3) 没持有的件不能拆；
   4) 拆解时清掉队员身上与背包里的同一件；
   5) 刷新招募批次扣 1 情报点，情报点不足 / 初始批 / 精英批都拒绝。 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

console.log('\n== 1. 拆解金额按等级 ==');
check('稳态 2 点', RUN.salvageValue({ grade: 'stable' }) === 2);
check('游移 4 点', RUN.salvageValue({ grade: 'drifting' }) === 4);
check('活性 7 点', RUN.salvageValue({ grade: 'active' }) === 7);
check('溃散 12 点', RUN.salvageValue({ grade: 'breaching' }) === 12);
check('未知等级兜底 2', RUN.salvageValue({ grade: 'nope' }) === 2);

console.log('\n== 2. 拆解生效 ==');
const meta = RUN.defaultMeta();
meta.armory = ['quietBell', 'twinMirror'];
meta.blueprints = ['quietBell', 'twinMirror'];
meta.intel = 0;
const before = meta.intel;
const r1 = RUN.salvageSpecial(meta, null, 'twinMirror');
check('返回拆解结果', !!r1 && r1.sp.id === 'twinMirror');
check('情报点按溃散档 +12', meta.intel === before + 12, 'intel=' + meta.intel);
check('军械库少一件', meta.armory.indexOf('twinMirror') < 0);
check('蓝图仍在', meta.blueprints.indexOf('twinMirror') >= 0);

console.log('\n== 3. 未持有不能拆 ==');
check('重复拆解返回 null', RUN.salvageSpecial(meta, null, 'twinMirror') === null);
check('canSalvage 为 false', RUN.canSalvage(meta, 'twinMirror') === false);
check('乱 id 返回 null', RUN.salvageSpecial(meta, null, 'nope') === null);

console.log('\n== 4. 拆解同步卸装 ==');
const roster = global.CQB_DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const run = RUN.createRun(meta, 7, roster);
run.inventory = ['quietBell'];
Object.keys(run.squad).forEach(k => { run.squad[k].special = null; });
const firstOp = Object.keys(run.squad)[0];
run.squad[firstOp].special = 'quietBell';
const r2 = RUN.salvageSpecial(meta, run, 'quietBell');
check('背包里已移除', run.inventory.indexOf('quietBell') < 0);
check('队员身上已卸下', run.squad[firstOp].special === null);
check('返回被卸下的呼号', (r2.unequipped || []).length === 1, (r2.unequipped || []).join(','));

console.log('\n== 5. 刷新招募 ==');
const m2 = RUN.defaultMeta();
m2.intel = 3;
m2.characters = [];
m2.recruitOffers = [
  { id: 'B1', cls: 'scout', tag: 'normal', candidates: [{ id: 'x1' }, { id: 'x2' }, { id: 'x3' }] },
  { id: 'B2', cls: 'gunner', tag: 'initial', candidates: [] },
  { id: 'B3', cls: 'assaulter', tag: 'normal', elite: true, eliteId: 'E1', candidates: [] }
];
const rr1 = RUN.rerollRecruitBatch(m2, 'B1');
check('常规批可刷新', !!rr1 && !!rr1.batch, rr1 && rr1.cost);
check('扣 1 情报点', m2.intel === 2, 'intel=' + m2.intel);
check('id 保持不变', rr1.batch.id === 'B1');
check('候选换了一批', rr1.batch.candidates.length === 3);
const rr2 = RUN.rerollRecruitBatch(m2, 'B2');
check('初始批拒绝', !!rr2 && rr2.error === 'initial');
const rr3 = RUN.rerollRecruitBatch(m2, 'B3');
check('精英批拒绝', !!rr3 && rr3.error === 'elite');
m2.recruitOffers.push({ id: 'B4', cls: 'sniper', tag: 'normal', sniper: true, candidates: [] });
const rrSniper = RUN.rerollRecruitBatch(m2, 'B4');
check('狙击支援刷新仍保留同职业与批次类型', rrSniper.batch.sniper && !rrSniper.batch.elite &&
  rrSniper.batch.candidates.every(c => c.cls === 'sniper'));
m2.intel = 0;
// B1 can randomly become an elite batch on reroll; B4 is always non-elite.
const rr4 = RUN.rerollRecruitBatch(m2, 'B4');
check('情报点不足拒绝', !!rr4 && rr4.error === 'intel');
check('失败不扣点', m2.intel === 0);

console.log('\n=== ' + (failures ? '失败 ' + failures + ' 项' : '全部通过') + ' ===');
process.exit(failures ? 1 : 0);
