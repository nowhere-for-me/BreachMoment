/* 无头测试：v3.6.0 收容物档案数据
   数据层最容易出的问题是「加了一件忘了字段」，所以这里逐件校验结构，
   再验结算侧的两个契约：图谱解锁与携带场次统计。 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const CHARS = require(path.join(__dirname, '..', 'app/src/js/characters.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

const SPECIALS = RUN.SPECIALS;

console.log('== 1. 数量与等级分布 ==');
{
  check('共 17 件', SPECIALS.length === 17, 'got ' + SPECIALS.length);
  const byGrade = {};
  SPECIALS.filter(sp => !sp.permanent).forEach(sp => { byGrade[sp.grade] = (byGrade[sp.grade] || 0) + 1; });
  check('普通掉落四档各 4 件', byGrade.stable === 4 && byGrade.drifting === 4 &&
    byGrade.active === 4 && byGrade.breaching === 4, JSON.stringify(byGrade));
  check('等级表四档', RUN.CONTAIN_GRADES.length === 4);
}

console.log('\n== 2. 每件字段完整 ==');
{
  const bad = [];
  SPECIALS.forEach(sp => {
    const miss = [];
    if (!sp.id) miss.push('id');
    if (!sp.code) miss.push('code');
    if (!sp.name) miss.push('name');
    if (!sp.ability) miss.push('ability');
    if (!sp.desc || sp.desc.length < 10) miss.push('desc');
    if (!sp.short) miss.push('short');
    if (!RUN.CONTAIN_GRADES.some(g => g.id === sp.grade)) miss.push('grade');
    if (!Array.isArray(sp.measures) || sp.measures.length < (sp.permanent ? 2 : 3)) miss.push('measures');
    if (!sp.permanent && (!Array.isArray(sp.annex) || sp.annex.length !== 2)) miss.push('annex');
    if (!sp.effect) miss.push('effect');
    if (typeof sp.rarity !== 'number') miss.push('rarity');
    if (['none', 'pollution', 'injury', 'backlash'].indexOf(sp.costType) < 0) miss.push('costType');
    if (miss.length) bad.push(sp.code + ':' + miss.join(','));
  });
  check('17 件字段齐全', bad.length === 0, bad.join(' | '));
}

console.log('\n== 3. id / 编号 / effect 唯一 ==');
{
  const ids = SPECIALS.map(s => s.id);
  const codes = SPECIALS.map(s => s.code);
  const effects = SPECIALS.map(s => s.effect);
  check('id 唯一', new Set(ids).size === ids.length);
  check('编号唯一', new Set(codes).size === codes.length);
  check('effect 唯一（否则 effectsFor 会互相覆盖）', new Set(effects).size === effects.length,
    effects.join(','));
  check('编号格式 AM-###', codes.every(c => /^AM-\d{3}$/.test(c)), codes.join(','));
}

console.log('\n== 4. 收容措施与附录 ==');
{
  const bad = [];
  SPECIALS.forEach(sp => {
    const ms = sp.measures || [];
    if (ms.some(m => typeof m !== 'string' || m.length < 6)) bad.push(sp.code + ' 措施过短');
    const ax = sp.annex || [];
    if (!sp.permanent && !(ax[0].at < ax[1].at)) bad.push(sp.code + ' 附录阈值非递增');
    if (ax.some(a => !a.text || a.text.length < 8)) bad.push(sp.code + ' 附录过短');
  });
  check('措施与附录都成立', bad.length === 0, bad.join(' | '));
}

console.log('\n== 5. 维持成本与等级一致 ==');
{
  const bad = [];
  SPECIALS.forEach(sp => {
    if (sp.grade === 'stable' && sp.costType === 'pollution' && sp.cost > 0) bad.push(sp.code + ' 稳态不该有污染');
    if (sp.grade === 'drifting' && sp.costType === 'none') bad.push(sp.code + ' 游移必须有成本');
    if (sp.grade === 'active' && sp.costType === 'none') bad.push(sp.code + ' 活性必须有成本');
    if (sp.grade === 'breaching' && sp.costType === 'none') bad.push(sp.code + ' 溃散必须有成本');
  });
  check('等级与代价匹配', bad.length === 0, bad.join(' | '));
}

console.log('\n== 6. 初始蓝图指向真实条目 ==');
{
  const meta = RUN.defaultMeta();
  check('初始蓝图两件', meta.blueprints.length === 2, meta.blueprints.join(','));
  check('初始蓝图都存在', meta.blueprints.every(id => !!RUN.specialById(id)), meta.blueprints.join(','));
  check('军械库与蓝图一致', meta.armory.every(id => !!RUN.specialById(id)), meta.armory.join(','));
  check('新档样本从 0 开始', meta.samples === 0);
  check('新档携带计数为空', Object.keys(meta.specialUse).length === 0);
}

console.log('\n== 7. 携带场次与附录解锁 ==');
{
  const meta = RUN.defaultMeta();
  const id = 'regrowVine';
  check('未携带时为 0', RUN.specialUseCount(meta, id) === 0);
  meta.specialUse[id] = 5;
  check('读到累计场次', RUN.specialUseCount(meta, id) === 5);
  const sp = RUN.specialById(id);
  check('第 5 场后附录二解锁', 5 >= sp.annex[1].at);
  check('第 5 场后附录一已解锁', 5 >= sp.annex[0].at);
  meta.specialUse[id] = '8';
  check('脏档字符串被转成数字', RUN.specialUseCount(meta, id) === 8);
  meta.specialUse[id] = -3;
  check('负数归零', RUN.specialUseCount(meta, id) === 0);
}

console.log('\n== 8. 结算：携带计数与首捉蓝图 ==');
{
  const meta = RUN.defaultMeta();
  const c = CHARS.generateCharacter(meta, { cls: 'scout' });
  meta.characters.push(c);
  meta.squadIds = [c.id];
  const run = RUN.createRun(meta, 9, [{
    id: c.id, callsign: 'T-1', role: c.role, weapon: '步枪', acc: 0.6, exposure: 1
  }]);
  run.squad[c.id].special = 'quietBell';
  const node = run.layers[0][0];
  const sim = {
    planSummary: [],
    stats: {
      success: true, grade: 'A',
      specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      operatorStates: [{ id: c.id, callsign: 'T-1', role: c.role, status: 'ok', shots: 10, hits: 5 }],
      contained: 2, samples: 3,
      containedKinds: [{ label: '甲壳护卫', blueprintId: 'ironLung' }]
    }
  };
  RUN.applyMissionResult(run, node, sim, meta);
  check('携带场次 +1', RUN.specialUseCount(meta, 'quietBell') === 1,
    String(RUN.specialUseCount(meta, 'quietBell')));
  check('样本累计 3', meta.samples === 3, String(meta.samples));
  check('首捉解锁蓝图', meta.blueprints.indexOf('ironLung') >= 0, meta.blueprints.join(','));
}

console.log('\n== 9. 档案入口数据结构可直接渲染 ==');
{
  const bad = [];
  SPECIALS.forEach(sp => {
    const g = RUN.gradeById(sp.grade);
    if (!g || !g.name || !g.tag || !g.desc) bad.push(sp.code);
  });
  check('每件都能取到等级文案', bad.length === 0, bad.join(','));
  check('未知等级回退稳态', RUN.gradeById('nope').id === 'stable');
}

console.log('\n== 10. 档案馆内容层（v3.15.0） ==');
{
  const ARC = require('../app/src/js/archive.js');
  check('五个分类', ARC.KINDS.length === 5, 'got ' + ARC.KINDS.length);
  check('条目数组存在', Array.isArray(ARC.ENTRIES));
  check('空柜 byKind 返回空数组', ARC.byKind('person').length === 0);
  check('未知 id 返回 null', ARC.byId('nope') === null);
  check('未知分类回退「未分类」', ARC.kindName('nope') === '未分类');
  check('精英池是数组', Array.isArray(CHARS.ELITE_POOL));
  const whiteKnight = CHARS.ELITE_POOL.find(spec => spec.id === 'whiteKnight');
  check('白骑士档案展示代号、基础生命与专属技能', whiteKnight && whiteKnight.codename === '白骑士' &&
    whiteKnight.hpMax === 200 && whiteKnight.skill.name === '舍己' && whiteKnight.skill.timing === 'passive');
}

console.log('\n=== 合计 ' + (failures ? 'FAIL ' + failures : '全部通过') + ' ===');
process.exit(failures ? 1 : 0);
