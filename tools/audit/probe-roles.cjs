/* v3.7.0 探针：兵种站位、投掷物、开火间隔
   用法：node tools/audit/probe-roles.cjs [局数] */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', '..', 'app/src/js/engine.js'));

const N = parseInt(process.argv[2] || '30', 10);
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const plan = () => ({
  primaryEntry: 'side', secondaryEntry: null, formation: 'file',
  sniper: false, suppression: false, timing: 'wait', throwable: null
});
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

const minDist = {};
const stand = {};      // role -> [每敌整局最近距离]
let throwCount = 0, blastCount = 0, blastHits = 0;
const roleCount = {};
const gaps = [];         // 同一敌人的开火间隔
const lastShot = {};

for (let i = 0; i < N; i++) {
  const run = RUN.createRun(RUN.defaultMeta(), 1000 + i, roster);
  let node = null; run.layers.forEach(l => l.forEach(n => { if (!node) node = n; }));
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 1000 + i, roster, {
    realtime: true, hold: true, difficulty: 'standard', specials: {}
  });
  const best = {};
  let t = 0, guard = 0;
  while (!sim.done() && guard++ < 9000) {
    sim.step(0.05); t += 0.05;
    const snap = sim.snapshot();
    snap.enemies.forEach(e => {
      roleCount[e.role] = (roleCount[e.role] || 0) + 1;
      if (e.status !== 'active') return;
      let d = 1e9;
      snap.operators.forEach(o => {
        if (o.status !== 'ok' || o.outside || !o.entered) return;
        if (o.floor !== e.floor) return;
        const dd = Math.hypot(o.x - e.x, o.y - e.y);
        if (dd < d) d = dd;
      });
      /* 只看「站定」的时刻：路过时的距离不代表它选的交战位 */
      if (!e.moving && d < 1e8 && d < 24) (stand[e.role] = stand[e.role] || []).push(d);
      if (d < 1e8 && d < (best[e.id] == null ? 1e9 : best[e.id])) best[e.id] = d;
    });
    sim.drain().forEach(ev => {
      if (ev.kind === 'enemyThrow') throwCount++;
      if (ev.kind === 'enemyBlast') { blastCount++; blastHits += ev.hit || 0; }
      if (ev.kind === 'wound' || ev.kind === 'downed') {
        const key = ev.sourceId || 'x';
        if (lastShot[key] != null) gaps.push(t - lastShot[key]);
        lastShot[key] = t;
      }
    });
  }
  Object.keys(best).forEach(id => {
    const e = sim.snapshot().enemies.find(x => x.id === id) || {};
    const role = e.role || 'unknown';
    (minDist[role] = minDist[role] || []).push(best[id]);
  });
  sim.result();
}

function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }
console.log('=== 各兵种「站定时的接敌距离」中位数（它自己选的交战位）===');
Object.keys(stand).sort().forEach(k => {
  const a = stand[k];
  console.log(`  ${k.padEnd(11)} 中位 ${median(a).toFixed(1).padStart(5)}  均值 ${(a.reduce((x,y)=>x+y,0)/a.length).toFixed(1).padStart(5)}  样本 ${a.length}`);
});
console.log('=== 各兵种「整局最近接敌距离」中位数（越小代表越敢贴）===');
Object.keys(minDist).sort().forEach(k => {
  const a = minDist[k];
  console.log(`  ${k.padEnd(11)} 中位 ${median(a).toFixed(1).padStart(5)}  样本 ${a.length}`);
});
console.log('=== 投掷 ===');
console.log(`  ${throwCount} 投 / ${blastCount} 炸 / ${N} 局，命中 ${blastHits} 人次`);
console.log('=== 承伤间隔（近似开火节奏）中位 ' + median(gaps).toFixed(2) + ' 秒，样本 ' + gaps.length + ' ===');
