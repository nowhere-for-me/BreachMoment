/* 不变量探针：跑真实实时关卡，每步检查数据是否自洽。
   目的不是"跑通"，而是把「能跑但数值错」的问题逼出来。
   用法：node tools/audit/probe-invariants.cjs [局数] */
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));

const GAMES = Number(process.argv[2] || 12);
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

function plan() {
  return {
    primaryEntry: 'side', secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait', throwable: null
  };
}
function loadout() {
  return { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
}

const issues = {};
const note = (k, detail) => {
  if (!issues[k]) issues[k] = { n: 0, sample: detail };
  issues[k].n++;
};
const bad = (v) => typeof v !== 'number' || !isFinite(v);

let games = 0, steps = 0, enemiesSeen = 0;

for (let g = 0; g < GAMES; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 7000 + g, roster);
  let node = null;
  run.layers.forEach(l => l.forEach(n => { if (!node) node = n; }));
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 7000 + g, roster, {
    realtime: true, hold: true, difficulty: 'standard', specials: {}
  });
  games++;
  let guard = 0;
  while (!sim.done() && guard++ < 20000) {
    sim.step(0.1);
    sim.drain();
    if (guard % 5) continue;
    steps++;
    const snap = sim.snapshot();

    const seen = {};
    (snap.operators || []).forEach((o) => {
      if (seen[o.id]) note('重复 id', o.id);
      seen[o.id] = 1;
      if (bad(o.x) || bad(o.y)) note('坐标非有限值', o.id + ' @' + g);
      if (bad(o.hp) || bad(o.hpMax)) note('血量非有限值', o.id + ' hp=' + o.hp);
      if (o.hpMax > 0 && o.hp > o.hpMax) note('队员 hp > hpMax', o.id + ' ' + o.hp + '/' + o.hpMax);
      if (o.hp < 0) note('队员 hp < 0', o.id + ' ' + o.hp);
      if (o.status === 'ok' && o.hp <= 0) note('活着但血量为 0', o.id);
      if (o.chargeMax > 0 && o.charge > o.chargeMax) note('充能超过上限', o.id + ' ' + o.charge + '/' + o.chargeMax);
      if (!o.role) note('队员缺 role 字段', o.id);
    });

    (snap.enemies || []).forEach((e) => {
      enemiesSeen++;
      if (bad(e.x) || bad(e.y)) note('敌人坐标非有限值', e.id + ' @' + g);
      if (bad(e.hp) || bad(e.hpMax)) note('敌人血量非有限值', e.id);
      if (e.status === 'active' && e.hp <= 0) note('敌人活着但血量为 0', e.id);
      if (e.hp > e.hpMax) note('敌人 hp > hpMax', e.id + ' ' + e.hp + '/' + e.hpMax);
      if (!e.role) note('敌人缺 role 字段', e.id);
    });

    (snap.throws || []).forEach((t) => {
      if (bad(t.x) || bad(t.y)) note('投掷物坐标非有限值', t.id);
      if (bad(t.left) || t.left < 0) note('投掷物引信异常', t.id + ' left=' + t.left);
      if (!(t.radius > 0)) note('投掷物半径非正', t.id + ' r=' + t.radius);
    });

    if (bad(snap.clock)) note('时钟非有限值', '');
    if (bad(snap.round) || snap.round < 1) note('回合数异常', String(snap.round));
  }
}

console.log('局数', games, '采样步', steps, '敌人样本', enemiesSeen);
const keys = Object.keys(issues);
if (!keys.length) console.log('没有发现问题');
keys.sort((a, b) => issues[b].n - issues[a].n).forEach((k) => {
  console.log('  [' + issues[k].n + ']', k, '→', issues[k].sample);
});
