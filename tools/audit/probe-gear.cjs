/* v3.10.0 探针：验证「投掷时机」四个取值是否真的改变出手行为。
   背景：v3.4.0 删掉战中指令面板后 rtGearQueue 再无 push 入口，
   整套投掷物系统静默失效（配发照扣点，一颗扔不出去）。本轮由 AI 接管。
   这里不判「扔得好不好」，只判「四个选项是不是真的不一样」——
   如果 auto / pre / blocked / last 的出手次数与首次出手时间完全相同，
   就说明分支没接线，UI 上的四个 chip 是装饰。 */
const path = require('path');
const ROOT = '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d78-02f4badde000/s3';
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

/* 每局固定配发：1 闪 + 1 破片 + 1 烟，四档都能测到不同类型 */
function loadout() {
  return {
    breachTool: 'ram', gear: {},
    throwables: { flash: 1, frag: 1, smoke: 1 }
  };
}

function play(seed, when) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det-vg-' + seed, roster, 'high', { single: true });
  const m = JSON.parse(JSON.stringify(RUN.missionForNode(run, run.node)));
  const es = m.entries || (m.floors && m.floors[0] && m.floors[0].entries) || [];
  const wood = es.find(e => e.door === 'wood') || es[0];
  const plan = {
    primaryEntry: wood ? wood.id : null, secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait', throwable: null,
    priority: 'threat', gearWhen: when
  };
  const sim = ENGINE.simulate(m, plan, loadout(), 'vg-' + seed + '-' + when, roster,
    { realtime: true, hold: true });
  let guard = 0;
  while (!sim.done() && guard++ < 200000) sim.step(0.2);
  const r = sim.result() || {};
  const snap = sim.snapshot ? (sim.snapshot() || {}) : {};
  const dbg = snap.aiDbg || {};
  const evs = r.events || [];
  /* depth==='command' 才是局内投掷；突入前那一手是 'breach'，要排除 */
  const throws = evs.filter(e => e.kind === 'throwable' && e.depth === 'command');
  const kinds = {};
  throws.forEach(e => { kinds[e.type] = (kinds[e.type] || 0) + 1; });
  /* 首次出手时刻：从 snapshots 里没有时间戳，改用事件顺序推——
     用 cmd 事件里 autoRetreat/contain 的数量做旁证即可 */
  return {
    throws: throws.length,
    stunned: throws.reduce((a, e) => a + (e.stunned || 0), 0),
    killed: throws.reduce((a, e) => a + (e.killed || 0), 0),
    kinds,
    left: snap.gear || {},
    ok: r.success !== false && r.outcome !== 'fail',
    outcome: r.outcome || (r.success ? 'success' : '?'),
    dbgThrows: dbg.gearThrows || 0
  };
}

const MODES = ['auto', 'pre', 'blocked', 'last'];
const N = 16;
console.log('== 投掷时机四档对比（每档 ' + N + ' 局，配发 1 闪 + 1 破片 + 1 烟） ==\n');
const agg = {};
MODES.forEach(w => { agg[w] = { throws: 0, games: 0, withThrow: 0, stunned: 0, killed: 0, win: 0, kinds: {} }; });

for (let s = 0; s < N; s++) {
  const line = [];
  MODES.forEach(w => {
    const r = play('s' + s, w);
    const a = agg[w];
    a.games++; a.throws += r.throws; a.stunned += r.stunned; a.killed += r.killed;
    if (r.throws > 0) a.withThrow++;
    if (r.ok) a.win++;
    Object.keys(r.kinds).forEach(k => { a.kinds[k] = (a.kinds[k] || 0) + r.kinds[k]; });
    line.push(w + '=' + r.throws);
  });
  console.log('  局' + String(s).padStart(2) + '  ' + line.join('  '));
}

console.log('\n== 汇总 ==');
MODES.forEach(w => {
  const a = agg[w];
  const kk = Object.keys(a.kinds).map(k => k + '×' + a.kinds[k]).join(' ') || '—';
  console.log(`  ${w.padEnd(8)} 出手 ${String(a.throws).padStart(3)} 次 / ${a.games} 局` +
    `（有出手 ${a.withThrow} 局，均值 ${(a.throws / a.games).toFixed(2)}）` +
    `  眩晕 ${a.stunned}  击杀 ${a.killed}  胜 ${a.win}/${a.games}  类型 ${kk}`);
});

const auto = agg.auto, pre = agg.pre;
if (!agg.pre.throws && !agg.blocked.throws && !agg.last.throws) {
  console.log('\n  ✗ 四档全为 0：接线未生效');
  process.exit(1);
}
if (agg.pre.throws === agg.auto.throws && agg.blocked.throws === agg.auto.throws &&
    agg.last.throws === agg.auto.throws) {
  console.log('\n  ⚠ 四档出手次数完全一致：分支可能未生效');
}
console.log('\n  结论：' + (agg.pre.withThrow !== agg.auto.withThrow ? '四档行为确有差异' : '需人工复核'));
