/* 战术行为回归：八项战术必须真的发生，而不是只写在代码里。
 * 这一组断言的由来：2026-11 审计发现「残敌压上」分支提前触发，
 * 57.7% 的敌人移动都是直线冲锋，溃退 0 次，掩护从未发生。
 * 阈值取得比较宽，只拦「整类行为消失」这种回归。
 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const MISSIONS = ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward'];

function getMission(id, seed) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det:tac-behavior-' + seed, roster);
  let node = null;
  run.layers.forEach(layer => layer.forEach(n => {
    if (!node && n.missionId === id) node = n;
  }));
  if (!node) {
    node = {
      id: 'T-' + id, layer: 0, index: 0, kind: 'battle', tier: 1,
      missionId: id, status: 'active', completed: false,
      mods: { enemyBonus: 0, alertBonus: 0, label: '测试', desc: '' }
    };
  }
  return RUN.missionForNode(run, node);
}

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

const N = 240;
const agg = {
  games: 0, enMoves: 0, opMoves: 0,
  reason: {}, enReason: {}, cover: 0, focusShare: 0, rescueCover: 0,
  movesPerGame: [], minMoves: 1e9, stuckGames: 0
};

for (let g = 0; g < N; g++) {
  const m = getMission(MISSIONS[g % MISSIONS.length], 700 + g);
  const ld = RUN.autoLoadout(m, 'assault', roster);
  const pl = RUN.autoPlan(m, 'assault', ld, roster).plan;
  const sim = ENGINE.simulate(m, pl, ld, 'tac-behavior-' + g, roster);
  if (!sim.valid) continue;
  agg.games++;
  let moves = 0;
  sim.events.forEach(e => {
    if (e.kind !== 'move') return;
    moves++;
    agg.reason[e.reason] = (agg.reason[e.reason] || 0) + 1;
    if (e.side === 'enemy') { agg.enMoves++; agg.enReason[e.reason] = (agg.enReason[e.reason] || 0) + 1; }
    else agg.opMoves++;
  });
  if (sim.stats.tac) {
    agg.cover += sim.stats.tac.cover;
    agg.focusShare += sim.stats.tac.focusShare;
    agg.rescueCover += sim.stats.tac.rescueCover;
  }
  agg.movesPerGame.push(moves);
  if (moves < agg.minMoves) agg.minMoves = moves;
  if (moves < 6) agg.stuckGames++;
}

const totalEn = Object.keys(agg.enReason).reduce((s, k) => s + agg.enReason[k], 0);
const enShare = (k) => (agg.enReason[k] || 0) / Math.max(1, totalEn);

console.log('战术回归：' + agg.games + ' 局');
console.log('  敌人移动', agg.enMoves, '| 队员移动', agg.opMoves, '| 平均每局', (agg.movesPerGame.reduce((a, b) => a + b, 0) / agg.games).toFixed(1));
console.log('  敌方分布', Object.keys(agg.enReason).sort((a, b) => agg.enReason[b] - agg.enReason[a])
  .map(k => k + ' ' + (enShare(k) * 100).toFixed(1) + '%').join(' | '));
console.log('  我方分布', Object.keys(agg.reason).filter(k => agg.enReason[k] === undefined)
  .map(k => k + ' ' + agg.reason[k]).join(' | '));
console.log('  掩护待命', (agg.cover / agg.games).toFixed(2) + '/局',
  '| 目标分工', (agg.focusShare / agg.games).toFixed(2) + '/局',
  '| 掩护救援', (agg.rescueCover / agg.games).toFixed(2) + '/局');

/* 一、敌人必须真的在换位置，不能全员站桩 */
check(agg.enMoves / agg.games >= 4, '敌人平均每局至少 4 次移动（实测 ' + (agg.enMoves / agg.games).toFixed(1) + '）');
check(agg.movesPerGame.reduce((a, b) => a + b, 0) / agg.games >= 9, '全场合计移动至少 9 次/局');
check(agg.stuckGames / agg.games < 0.05, '移动次数少于 6 的局不超过 5%');

/* 二、冲锋不能重新变成主旋律——这是上一版最大的回归点 */
check(enShare('charge') < 0.18, '压上占比低于 18%（实测 ' + (enShare('charge') * 100).toFixed(1) + '%）');
check(enShare('reposition') + enShare('reinforce') >= 0.28, '转移与增援合计不低于 28%');

/* 三、溃退必须能触发：旧判定 hp<=1 在血量模式下永远不成立 */
check((agg.enReason.rout || 0) > 0, '溃退至少触发一次');
check(enShare('rout') >= 0.02, '溃退占比不低于 2%（实测 ' + (enShare('rout') * 100).toFixed(1) + '%）');

/* 四、小队协同：掩护与分工必须真的发生 */
check(agg.cover / agg.games >= 1.2, '掩护待命至少 1.2 次/局（实测 ' + (agg.cover / agg.games).toFixed(2) + '）');
check(agg.focusShare / agg.games >= 0.3, '目标分工至少 0.3 次/局');
check(agg.rescueCover / agg.games >= 0.1, '掩护救援至少 0.1 次/局');

/* 五、每个敌人个体都会动：抽查一局，静止敌人不超过一半 */
{
  const m = getMission('drydock', 901);
  const ld = RUN.autoLoadout(m, 'assault', roster);
  const pl = RUN.autoPlan(m, 'assault', ld, roster).plan;
  const sim = ENGINE.simulate(m, pl, ld, 'tac-behavior-static', roster);
  const moved = {};
  sim.events.forEach(e => {
    if (e.kind === 'move' && e.side === 'enemy') moved[e.id] = (moved[e.id] || 0) + 1;
  });
  const ids = (sim.state.enemies || []).map(e => e.id);
  const movers = ids.filter(id => moved[id]).length;
  check(ids.length === 0 || movers >= Math.ceil(ids.length * 0.5),
    '单局内至少一半敌人移动过（' + movers + '/' + ids.length + '）');
}

if (failures) {
  console.error(failures + ' failure(s)');
  process.exit(1);
}
console.log('tac-behavior-test: all checks passed');
