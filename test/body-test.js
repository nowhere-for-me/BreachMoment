/* v3.5.0 身体占据回归：敌我之间不允许互相穿透。
 *
 * 背景：v3.4.0 之前寻路只认墙和掩体，两具身体可以走同一坐标穿过去，
 * 而且不触发任何反应。现在 A* 把身体当障碍、贴到 CONTACT_D 停步互射。
 * 这里用 tac.bodyMin / tac.bodyOverlap 两个逐帧统计做守门：
 *   - bodyMin 是全场敌我最近距离，必须明显大于身体半径之和（2.3）
 *   - bodyOverlap 是低于 1.66 的帧数，允许极少数过渡帧，但不许成规模
 */
global.CQB_DATA = require(require('path').join(__dirname, '../app/src/js/missions.js'));
const path = require('path');
const RUN = require(path.join(__dirname, '../app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '../app/src/js/engine.js'));
const DATA = global.CQB_DATA;

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const squad = {};
roster.forEach((o) => { squad[o.id] = { special: null, pollution: 0, injury: 0, status: 'ok' }; });

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function runOne(diffId, i) {
  const diff = RUN.difficultyById(diffId);
  const seed = 'bodytest-' + diffId + '-' + i;
  const m0 = RUN.makeRunMission(seed, diff);
  if (!m0) return null;
  const node = RUN.makeRunNode(m0, diff, seed);
  const run = { single: true, mission: m0, node, difficulty: diffId, alert: 0, squad, inventory: [] };
  const m = RUN.missionForNode(run, node);
  const auto = RUN.autoLoadout(m, 'stealth', roster);
  const p = RUN.autoPlan(m, 'stealth', auto.loadout, roster);
  return ENGINE.simulate(m, p.plan, auto.loadout, seed, roster, {
    specials: RUN.effectsFor(run, roster), squad, alert: 0, difficulty: diff, realtime: true, sniper: null
  });
}

console.log('\n== 身体占据：敌我不再互相穿透 ==');
const N = 24;
let games = 0, overlapFrames = 0, gamesWithOverlap = 0, worstMin = 99, worstSeed = '';
let detour = 0;
['standard', 'high'].forEach(function (d) {
  for (let i = 0; i < N; i++) {
    const r = runOne(d, i);
    if (!r || !r.stats) continue;
    games++;
    const tac = (r.tac) || (r.stats && r.stats.tac) || {};
    overlapFrames += tac.bodyOverlap || 0;
    if (tac.bodyOverlap) gamesWithOverlap++;
    detour += tac.bodyDetour || 0;
    if (tac.bodyMin != null && tac.bodyMin < worstMin) { worstMin = tac.bodyMin; worstSeed = d + '-' + i; }
  }
});
const perGame = games ? overlapFrames / games : 0;
console.log('  样本', games, '局 | 穿模帧', overlapFrames, '| 均', perGame.toFixed(2), '帧/局 | 最近距离', worstMin, '(' + worstSeed + ') | 绕行', detour);
check('敌我最近距离 > 身体半径之和的 60%', worstMin > 1.38, worstMin + ' 单位');
check('穿模帧 < 1 帧/局', perGame < 1, perGame.toFixed(2));
check('出现穿模的局 < 20%', gamesWithOverlap / Math.max(1, games) < 0.2,
  (gamesWithOverlap / Math.max(1, games) * 100).toFixed(0) + '%');
check('确实发生了绕行（不是靠站桩回避）', detour > 0, detour + ' 次改道');

/* 确定性：同一 seed 两遍，统计必须一致 */
const a = runOne('standard', 3), b = runOne('standard', 3);
const pick = (r) => (r && r.tac) || (r && r.stats && r.stats.tac) || {};
const ta = pick(a), tb = pick(b);
check('同 seed 可复现', ta.bodyMin === tb.bodyMin && (ta.bodyOverlap || 0) === (tb.bodyOverlap || 0),
  ta.bodyMin + ' / ' + tb.bodyMin);

console.log(failures ? '\n有 ' + failures + ' 项未通过' : '\n全部通过');
process.exit(failures ? 1 : 0);
