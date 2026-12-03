/* v3.8.4 难度行为分档探针：证明「三档是三种对手」不是三个倍率。
   每档跑同样数量的局，统计行为层指标（不是胜率，胜率看 balance.js）：
     1. 包抄发起次数 / 双人同时在包抄的时长
     2. 假动作次数
     3. 敌人「以为你在哪」的偏差
     4. 警觉但没有坐标的采样（情报在途）
   用法：node tools/audit/probe-ai-tiers.cjs [每档局数] */
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));

const N = Number(process.argv[2] || 6);
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

const plan = () => ({
  primaryEntry: 'side', secondaryEntry: null, formation: 'file',
  sniper: false, suppression: false, timing: 'wait', throwable: null
});
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

const TIERS = ['standard', 'high', 'containment'];

const squad = {};
roster.forEach((o) => { squad[o.id] = { special: null, pollution: 0, injury: 0, status: 'ok' }; });

function runTier(diffId) {
  const acc = {
    games: 0, simSec: 0,
    flankSends: 0, pincerSends: 0, pairSec: 0, pairEvents: 0,
    feints: 0,
    knownN: 0, knownErr: 0, suspectNoKnown: 0
  };
  const diff = RUN.difficultyById(diffId);
  for (let g = 0; g < N; g++) {
    /* 口径与 balance.js 一致：makeRunMission → makeRunNode → missionForNode */
    const seed = 'tier-' + diffId + '-' + g;
    const m0 = RUN.makeRunMission(seed, diff);
    if (!m0) continue;
    const node = RUN.makeRunNode(m0, diff, seed);
    const run = { single: true, mission: m0, node: node, difficulty: diffId, alert: 0, squad: squad, inventory: [] };
    const mission = RUN.missionForNode(run, node);
    const auto = RUN.autoLoadout(mission, 'stealth', roster);
    const p = RUN.autoPlan(mission, 'stealth', auto.loadout, roster);
    const sim = ENGINE.simulate(mission, p.plan, auto.loadout, seed, roster, {
      specials: RUN.effectsFor(run, roster), squad: squad, alert: 0,
      difficulty: diff, realtime: true, hold: true
    });
    if (!sim || typeof sim.done !== 'function') continue;
    acc.games++;
    let prevFlank = {};
    let pairOpen = false;
    let guard = 0;
    while (!sim.done() && guard++ < 40000) {
      sim.step(0.05);
      const dt = 0.05;
      const evs = sim.drain();
      evs.forEach(e => {
        if (e.kind === 'move' && e.side === 'enemy' && e.reason === 'flank') acc.flankSends++;
        if (e.kind === 'move' && e.side === 'enemy' && e.reason === 'pincer') acc.pincerSends++;
      });
      const st = sim.snapshot();
      const foes = (st.enemies || []).filter(e => e.status === 'active' && e.hp > 0);
      let nFlank = 0;
      foes.forEach(e => {
        if (e.flanking) nFlank++;
        if (prevFlank['p' + e.id] === 'down' && e.peek === 'up' && e.feint) acc.feints++;
        prevFlank['p' + e.id] = e.peek;
        if (e.knownX != null) {
          let best = 1e9;
          (st.operators || []).forEach(o => {
            if (o.status !== 'ok') return;
            const d = Math.hypot(o.x - e.knownX, o.y - e.knownY);
            if (d < best) best = d;
          });
          if (best < 1e8) { acc.knownN++; acc.knownErr += best; }
        } else if (e.suspect > 0) acc.suspectNoKnown++;
      });
      if (nFlank >= 2) {
        acc.pairSec += dt;
        if (!pairOpen) { acc.pairEvents++; pairOpen = true; }
      } else pairOpen = false;
      acc.simSec += dt;
    }
  }
  return acc;
}

console.log('每档局数', N, '\n');
console.log('| 档位 | 单人包抄 | 配对夹击 | 双人同时在位 | 双人时段 | 假动作/局 | 坐标偏差 | 警觉无坐标 |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
TIERS.forEach(t => {
  const a = runTier(t);
  console.log('| ' + t + ' | ' + a.flankSends + ' | ' + a.pincerSends + ' | ' + a.pairEvents +
    ' 次 / ' + a.pairSec.toFixed(1) + 's | ' + (a.pairSec / a.games).toFixed(1) + 's/局 | ' +
    (a.feints / a.games).toFixed(1) + ' | ' +
    (a.knownN ? (a.knownErr / a.knownN).toFixed(2) : 'n/a') + ' | ' + a.suspectNoKnown + ' |');
});
