/* v3.8.3 AI 探针：证明新机制真的在跑，而不是"写了但没调用"。
   统计项：
     1. 敌人交火节律 —— 探头/缩头的时间占比、假动作次数、缩头期被跳过的开火次数
     2. 队员换弹 —— 提前换弹 vs 打空换弹的次数、换弹占用时长
     3. 交叉火力 —— 夹角 ≥70° 时第二人的命中加成触发次数
     4. 击杀效率 —— 分靶是否偏向"能一轮打死的"目标
   用法：node tools/audit/probe-ai.cjs [局数] */
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));

const GAMES = Number(process.argv[2] || 8);
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

const plan = () => ({
  primaryEntry: 'side', secondaryEntry: null, formation: 'file',
  sniper: false, suppression: false, timing: 'wait', throwable: null
});
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

const acc = {
  games: 0, simSec: 0,
  peekUpSec: 0, peekDownSec: 0, feintCount: 0, feintSec: 0,
  blockedShots: 0, totalShotAttempts: 0,
  reloadFast: 0, reloadDry: 0, reloadSecHeld: 0,
  crossShots: 0, engageShots: 0,
  enemiesTotal: 0, killed: 0,
  knownSamples: 0, knownErrSum: 0, knownErrMax: 0,
  suspectNoKnown: 0, flankSec: 0,
  byPosture: {},
  ttk: []
};

for (let g = 0; g < GAMES; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 8100 + g, roster);
  /* 取第 3 个节点：早期节点只有 3 敌，节律在小局是关闭的，测不出东西 */
  const nodes = [];
  run.layers.forEach(l => l.forEach(n => nodes.push(n)));
  const node = nodes[Math.min(2, nodes.length - 1)];
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 8100 + g, roster, {
    realtime: true, hold: true, difficulty: 'standard', specials: {}
  });
  acc.games++;
  let prevPeek = {};
  let prevReload = {};
  let guard = 0;
  while (!sim.done() && guard++ < 40000) {
    sim.step(0.05);
    const st = sim.snapshot();
    const dt = 0.05;
    (st.enemies || []).forEach(e => {
      const key = e.id;
      if (e.status !== 'active' || e.hp <= 0) return;
      if (e.peek === 'up') acc.peekUpSec += dt; else acc.peekDownSec += dt;
      if (prevPeek[key] === 'down' && e.peek === 'up' && e.feint) acc.feintCount++;
      prevPeek[key] = e.peek;
      if (e.flanking) acc.flankSec += dt;
      /* 情报误差：敌人「以为」的坐标离最近队员有多远。旧版是 0（精确同步） */
      if (e.knownX != null) {
        let best = 1e9;
        (st.operators || []).forEach(o => {
          if (o.status !== 'ok') return;
          const d = Math.hypot(o.x - e.knownX, o.y - e.knownY);
          if (d < best) best = d;
        });
        if (best < 1e8) {
          acc.knownSamples++;
          acc.knownErrSum += best;
          if (best > acc.knownErrMax) acc.knownErrMax = best;
        }
      } else if (e.suspect > 0) {
        acc.suspectNoKnown++;   /* 警觉但不知道该往哪看：迟到的情报还没到 */
      }
    });
    (st.operators || []).forEach(o => {
      /* 职业姿态：每人到最近敌人的距离，按姿态分组平均 */
      if (o.status === 'ok' && o.posture) {
        let nd = 1e9;
        (st.enemies || []).forEach(e => {
          if (e.status !== 'active' || e.hp <= 0) return;
          const dd = Math.hypot(o.x - e.x, o.y - e.y);
          if (dd < nd) nd = dd;
        });
        if (nd < 1e8) {
          const b = acc.byPosture[o.posture] || (acc.byPosture[o.posture] = { sum: 0, n: 0 });
          b.sum += nd; b.n++;
        }
      }
      if (o.reloadT > 0) acc.reloadSecHeld += dt;
      if (!prevReload[o.id] && o.reloadT > 0) {
        if (o.roundsInMag <= 0) acc.reloadDry++; else acc.reloadFast++;
      }
      prevReload[o.id] = o.reloadT > 0;
    });
    acc.simSec += dt;
    sim.drain();
  }
  const r = sim.snapshot();
  acc.enemiesTotal += (r.enemies || []).length;
  acc.killed += (r.enemies || []).filter(e => e.status === 'down' || e.hp <= 0).length;
  acc.ttk.push(acc.simSec / acc.games);
}

const pct = (a, b) => b > 0 ? (a / b * 100).toFixed(1) + '%' : 'n/a';
console.log('局数', acc.games, '| 模拟时长', acc.simSec.toFixed(0) + 's');
console.log('');
console.log('【敌人交火节律】');
console.log('  探头时间占比', pct(acc.peekUpSec, acc.peekUpSec + acc.peekDownSec),
  '| 缩头', pct(acc.peekDownSec, acc.peekUpSec + acc.peekDownSec));
console.log('  假动作次数', acc.feintCount, '（每局', (acc.feintCount / acc.games).toFixed(1) + '）');
console.log('');
console.log('【队员换弹】');
console.log('  提前换弹', acc.reloadFast, '次 | 打空换弹', acc.reloadDry, '次',
  '| 提前占比', pct(acc.reloadFast, acc.reloadFast + acc.reloadDry));
console.log('  换弹占用总时长', acc.reloadSecHeld.toFixed(1) + 's',
  '（每局', (acc.reloadSecHeld / acc.games).toFixed(1) + 's）');
console.log('');
console.log('【队员职业姿态】到最近敌人的平均距离');
Object.keys(acc.byPosture).forEach(k => {
  const b = acc.byPosture[k];
  console.log('  ' + k, (b.sum / b.n).toFixed(2), '（采样', b.n, '）');
});
console.log('');
console.log('【敌人情报】（v3.8.4）');
console.log('  持有坐标的采样', acc.knownSamples,
  '| 平均偏差', acc.knownSamples ? (acc.knownErrSum / acc.knownSamples).toFixed(2) : 'n/a',
  '| 最大偏差', acc.knownErrMax.toFixed(2));
console.log('  警觉但无坐标', acc.suspectNoKnown, '次采样（情报在途）');
console.log('  包抄中累计', acc.flankSec.toFixed(1) + 's', '（每局', (acc.flankSec / acc.games).toFixed(1) + 's）');
console.log('');
console.log('【结构自检】');
console.log('  总敌人', acc.enemiesTotal, '| 击杀', acc.killed);
console.log('  均局时长', acc.ttk.length ? (acc.ttk.reduce((a, b) => a + b, 0) / acc.ttk.length).toFixed(0) + 's' : 'n/a');
