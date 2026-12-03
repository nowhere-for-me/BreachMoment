/* 单局时间线诊断：敌人角色分布、是否移动、是否接敌 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const plan = () => ({
  primaryEntry: 'side', secondaryEntry: null, formation: 'file',
  sniper: false, suppression: false, timing: 'wait', throwable: null
});
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

const meta = RUN.defaultMeta();
const run = RUN.createRun(meta, 4242, roster);
let node = null;
run.layers.forEach(layer => layer.forEach(n => { if (!node) node = n; }));
const mission = RUN.missionForNode(run, node);
console.log('敌人模板：', mission.enemies.map(e => e.label + '[' + e.weapon + ',' + (e.traits || []).join('+') + ']').join('  '));
console.log('敌人数量：', mission.enemies.length);

const sim = ENGINE.simulate(mission, plan(), loadout(), 4242, roster, {
  realtime: true, hold: true, difficulty: 'standard', specials: {}
});

const first = sim.snapshot();
console.log('初始 role：', first.enemies.map(e => e.id + '=' + e.role).join(' '));

let t = 0, lastPos = {}, moved = {}, events = [];
while (!sim.done() && t < 60) {
  sim.step(0.05); t += 0.05;
  const es = sim.drain();
  es.forEach(e => { if (/enemy|down|wound|contain/i.test(e.kind)) events.push(t.toFixed(1) + 's ' + e.kind + (e.label ? '(' + e.label + ')' : '')); });
  const s = sim.snapshot();
  s.enemies.forEach(e => {
    if (!lastPos[e.id]) { lastPos[e.id] = { x: e.x, y: e.y }; return; }
    const d = Math.hypot(e.x - lastPos[e.id].x, e.y - lastPos[e.id].y);
    moved[e.id] = (moved[e.id] || 0) + d;
    lastPos[e.id] = { x: e.x, y: e.y };
  });
}
const s = sim.snapshot();
console.log('60 秒后：', s.enemies.map(e => e.id + '(' + e.role + ') hp=' + e.hp + '/' + e.hpMax + ' 移动=' + (moved[e.id] || 0).toFixed(1)).join('  '));
console.log('队员：', s.operators.map(o => o.callsign + ' ' + o.status + ' hp=' + o.hp).join('  '));
console.log('事件（前 40）：');
console.log(events.slice(0, 40).join('\n'));
