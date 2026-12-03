const path = require('path');
const ROOT = '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d78-02f4badde000/s3';
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const plan = () => ({ primaryEntry: 'side', secondaryEntry: null, formation: 'file', sniper: false, suppression: false, timing: 'wait', throwable: null });
const loadout = () => ({ breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } });

let withHl = 0, totalHl = 0, kinds = {}, zeros = 0, castAvg = 0;
const N = Number(process.argv[2] || 6);
for (let g = 0; g < N; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 9200 + g, roster);
  const nodes = [];
  run.layers.forEach(l => l.forEach(n => nodes.push(n)));
  const node = nodes[Math.min(2, nodes.length - 1)];
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 9200 + g, roster, {
    realtime: true, hold: true, difficulty: 'high', specials: {}
  });
  let guard = 0;
  while (!sim.done() && guard++ < 40000) sim.step(0.05);
  const st = ((sim.result ? sim.result() : {}).stats) || {};
  const hl = st.highlights || [];
  if (hl.length) withHl++; else zeros++;
  totalHl += hl.length;
  hl.forEach(h => {
    kinds[h.k] = (kinds[h.k] || 0) + 1;
    castAvg += (h.cast || []).length;
    if (h.fx == null) console.log('  ! 缺焦点坐标', g, h.k);
  });
  if (g === 0) {
    console.log('样例局 highlights：');
    hl.forEach(h => console.log('   ', h.k, 't=' + h.t, 'w=' + h.w, 'f=' + h.f, 'focus=' + h.fx + ',' + h.fy, 'cast=' + (h.cast || []).length));
  }
}
console.log(`\n${N} 局：有回放 ${withHl} / 空 ${zeros} | 平均条数 ${(totalHl / N).toFixed(2)} | 平均在场单位 ${(castAvg / Math.max(1, totalHl)).toFixed(1)}`);
console.log('  类型分布', JSON.stringify(kinds));

// 诊断
{
  const run = RUN.createRun(RUN.defaultMeta(), 9999, roster);
  const nodes = [];
  run.layers.forEach(l => l.forEach(n => nodes.push(n)));
  const mission = RUN.missionForNode(run, nodes[2]);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 9999, roster, {
    realtime: true, hold: true, difficulty: 'high', specials: {}
  });
  let guard = 0;
  while (!sim.done() && guard++ < 40000) sim.step(0.05);
  const st = ((sim.result ? sim.result() : {}).stats) || {};
  console.log('\nstats 键:', Object.keys(st).join(','));
  console.log('highlights:', st.highlights);
  console.log('highlights 条数:', (st.highlights || []).length);
}
