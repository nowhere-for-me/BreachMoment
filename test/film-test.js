/* 无头测试：v3.9.0 作战回放采集 —— 高光条数上限、时间序、字段完整、无坐标黑洞 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' ' + extra : '')); }
}

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const plan = () => ({
  primaryEntry: 'side', secondaryEntry: null, formation: 'file',
  sniper: false, suppression: false, timing: 'wait', throwable: null
});
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

function playOne(seed) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det:' + seed, roster);
  const nodes = [];
  run.layers.forEach((l) => l.forEach((n) => nodes.push(n)));
  const node = nodes[Math.min(1, nodes.length - 1)];
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), seed, roster, {
    realtime: true, hold: true, difficulty: 'high', specials: {}
  });
  let guard = 0;
  while (!sim.done() && guard++ < 40000) sim.step(0.05);
  const res = sim.result() || {};
  return { stats: res.stats || {}, mission };
}

console.log('== 作战回放采集 ==');
const runs = [];
for (let i = 0; i < 5; i++) runs.push(playOne('film:' + i));

const all = runs.map((r) => r.stats.highlights || []);
const nonEmpty = all.filter((h) => h.length > 0).length;

check('五局都有回放数据（高光不会全空）', nonEmpty === 5, nonEmpty + '/5');
check('每局最多四条（战报只播四条）', all.every((h) => h.length <= 4),
  '最长 ' + Math.max.apply(null, all.map((h) => h.length)));

let timeSorted = true, castOk = true, hasFocus = true, kindOk = true, opInCast = true;
const kinds = {};
all.forEach((hl, gi) => {
  for (let i = 1; i < hl.length; i++) if (hl[i].t < hl[i - 1].t) timeSorted = false;
  hl.forEach((h) => {
    if (!h.k || typeof h.k !== 'string') kindOk = false;
    kinds[h.k] = (kinds[h.k] || 0) + 1;
    if (!Array.isArray(h.cast) || h.cast.length === 0) castOk = false;
    if (h.fx == null || h.fy == null) hasFocus = false;
    if (!h.cast.some((c) => c.s === 'op')) opInCast = false;
    h.cast.forEach((c) => {
      if (typeof c.x !== 'number' || typeof c.y !== 'number') castOk = false;
      if (c.s !== 'op' && c.s !== 'en') castOk = false;
    });
    if (gi === 0 && h.cast.length > 9) castOk = false;
  });
});

check('按时间升序（回放要顺着时间走）', timeSorted);
check('每条都有类型键', kindOk, Object.keys(kinds).join(' / '));
check('每条都有在场单位快照', castOk, '平均 ' +
  (all.reduce((s, h) => s + h.reduce((a, b) => a + b.cast.length, 0), 0) / Math.max(1, all.reduce((s, h) => s + h.length, 0))).toFixed(1) + ' 个');
check('每条都有焦点坐标（否则回放框落在画面角落）', hasFocus);
check('快照里至少一名队员（否则读不出是「我方视角」）', opInCast);

/* 权重优先：四条里应包含权重最高的事件，而不是单纯取最后四条 */
const last = runs[4].stats.highlights || [];
if (last.length) {
  const maxW = Math.max.apply(null, last.map((h) => h.w || 0));
  check('包含最高权重事件', maxW >= 8, 'maxW=' + maxW);
}

/* 非实时模式不应采集（战役模拟不需要回放，采集只会白占内存） */
const run2 = RUN.createRun(RUN.defaultMeta(), 'film:rt-off', roster);
const nodes2 = [];
run2.layers.forEach((l) => l.forEach((n) => nodes2.push(n)));
const m2 = RUN.missionForNode(run2, nodes2[0]);
/* 非实时模式直接返回结果对象（不是 hold 句柄） */
const res2 = ENGINE.simulate(m2, plan(), loadout(), 'film:rt-off', roster, { realtime: false });
const h2 = (res2.stats || {}).highlights;
check('非实时模式不产出回放（不白占内存）',
  Array.isArray(h2) && h2.length === 0, '条数 ' + (h2 ? h2.length : 'null'));

console.log('\n合计 ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
