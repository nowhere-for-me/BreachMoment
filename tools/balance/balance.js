/* v3.0 平衡基准（步骤 6）
 *
 * 口径贴近界面主链路：createRun({single:true}) → missionForNode →
 * autoLoadout + autoPlan → engine.simulate(realtime)。
 * 默认「4 人标准阵容、无狙击、简报默认（隐蔽）姿态」。
 *
 *   node tools/balance/balance.js --n=3000
 *   node tools/balance/balance.js --n=500 --posture=assault --sniper=always
 *   node tools/balance/balance.js --n=500 --md          # 输出 Markdown 表格
 */
global.CQB_DATA = require(require('path').join(__dirname, '../../app/src/js/missions.js'));
const path = require('path');
const RUN = require(path.join(__dirname, '../../app/src/js/run.js'));
const DATA = global.CQB_DATA;
const defaults = { posture: 'stealth', difficulties: 'standard,high,containment', sniper: 'none' };

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const squad = {};
roster.forEach((o) => { squad[o.id] = { special: null, pollution: 0, injury: 0, status: 'ok' }; });
const sniperUnit = { id: 'SN1', callsign: 'OW-1', name: '基准狙击手', cls: 'sniper', skill: { id: 'weakPoint' } };

function usesSniper(mode, i) {
  return mode === 'always' || (mode === 'mix40' && (i * 7919) % 100 < 40);
}

function balanceSeed(diffId, i, posture, withSniper) {
  return 'bal-' + diffId + '-' + posture + (withSniper ? '-sn' : '') + '-' + i;
}

function runOne(engine, diffId, i, posture, withSniper, options) {
  const diff = RUN.difficultyById(diffId);
  const seed = balanceSeed(diffId, i, posture, withSniper);
  const m0 = RUN.makeRunMission(seed, diff);
  if (!m0) return null;
  const node = RUN.makeRunNode(m0, diff, seed);
  const run = { single: true, mission: m0, node: node, difficulty: diffId, alert: 0, squad: squad, inventory: [] };
  const m = RUN.missionForNode(run, node, options);
  const auto = RUN.autoLoadout(m, posture, roster);
  const p = RUN.autoPlan(m, posture, auto.loadout, roster);
  const r = engine.simulate(m, p.plan, auto.loadout, seed, roster, {
    specials: RUN.effectsFor(run, roster),
    squad: squad,
    alert: 0,
    difficulty: diff,
    realtime: true,
    sniper: withSniper ? sniperUnit : null
  });
  if (r && r.stats) r.stats.__type = m.type;
  return r;
}

module.exports = { defaults, usesSniper, balanceSeed, runOne };
if (require.main !== module) return;

const ENGINE = require(path.join(__dirname, '../../app/src/js/engine.js'));
const argv = process.argv.slice(2);
function arg(name, def) {
  const hit = argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : def;
}
const flag = (name) => argv.includes('--' + name);
const N = Number(arg('n', 3000));
const posture = arg('posture', defaults.posture);
const difficulties = arg('diffs', defaults.difficulties).split(',');
const sniperMode = arg('sniper', defaults.sniper); /* none | always | mix40 */
const rows = [];
const t0 = Date.now();
for (const d of difficulties) {
  const diff = RUN.difficultyById(d);
  let win = 0, n = 0, snWin = 0, snN = 0;
  const times = [];
  const reasons = {};
  const byType = {};
  for (let i = 0; i < N; i++) {
    const withSn = usesSniper(sniperMode, i);
    const r = runOne(ENGINE, d, i, posture, withSn);
    if (!r || !r.stats) continue;
    n++;
    if (withSn) { snN++; if (r.stats.success) snWin++; }
    if (r.stats.success) win++;
    times.push(r.stats.time);
    const reason = r.stats.reason || '?';
    reasons[reason] = (reasons[reason] || 0) + 1;
    const bt = r.stats.__type || '?';
    if (!byType[bt]) byType[bt] = { n: 0, w: 0, timeout: 0 };
    byType[bt].n++;
    if (r.stats.success) byType[bt].w++;
    if (/超时/.test(reason)) byType[bt].timeout++;
  }
  times.sort((a, b) => a - b);
  const pct = (q) => (times.length ? times[Math.min(times.length - 1, Math.floor(times.length * q))] : 0);
  const row = {
    id: d,
    name: diff.name,
    n: n,
    win: +(win / n * 100).toFixed(1),
    p10: pct(0.1), p50: pct(0.5), p90: pct(0.9),
    reasons: reasons,
    byType: byType,
    sn: snN ? +(snWin / snN * 100).toFixed(1) : null
  };
  rows.push(row);
  if (!flag('md')) {
    console.log(
      diff.name.padEnd(6),
      ('N=' + n).padEnd(7),
      ('胜率 ' + row.win + '%').padEnd(11),
      '时长 P10/50/90=' + row.p10 + '/' + row.p50 + '/' + row.p90 + 's'
    );
    const top = Object.keys(reasons).sort((a, b) => reasons[b] - reasons[a]).slice(0, 4);
    console.log('   失败/成功构成:', top.map((k) => k + '×' + reasons[k]).join(' | '));
    console.log('   按目标:', Object.keys(byType)
      .map((k) => k + ' ' + (byType[k].w / byType[k].n * 100).toFixed(0) + '%(' + byType[k].n + ')')
      .join(' | '));
  }
}

if (flag('md')) {
  console.log('| 难度 | 局数 | 胜率 | P10/P50/P90 时长 | 主要失败原因 |');
  console.log('| --- | --- | --- | --- | --- |');
  rows.forEach((r) => {
    const top = Object.keys(r.reasons).sort((a, b) => r.reasons[b] - r.reasons[a])
      .filter((k) => !/目标完成/.test(k)).slice(0, 2)
      .map((k) => k + ' ' + r.reasons[k]).join('；');
    console.log('| ' + r.name + ' | ' + r.n + ' | **' + r.win + '%** | ' + r.p10 + ' / ' + r.p50 + ' / ' + r.p90 + 's | ' + top + ' |');
  });
}
console.log('\n口径：4 人标准阵容 / ' + (posture === 'stealth' ? '隐蔽（默认）' : posture === 'assault' ? '强攻' : '救援') +
  ' 姿态 / 狙击=' + sniperMode + ' / 耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
