/* 战术审计：统计四项队员战术 / 四项敌人战术的真实触发率与效果。
 * 只读，不改引擎。跑 N 局，聚合 move.reason、drag、revive、flank、压制等事件。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
global.CQB_DATA = require(path.join(ROOT, 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(ROOT, 'app/src/js/run.js'));
const ENGINE = require(path.join(ROOT, 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const MISSIONS = ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward'];

function getMission(id, seed) {
  const run = RUN.createRun(RUN.defaultMeta(), seed, roster);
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

const loadout = { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
const plan = RUN.autoPlan; // 占位，实际按任务生成

const N = Number(process.argv[2] || 200);
const agg = {
  games: 0, success: 0, rounds: 0,
  opMoves: {}, enMoves: {}, reasons: {},
  drag: 0, revive: 0, downed: 0, bleedout: 0, medkit: 0,
  flankShots: 0, shots: 0, suppressHits: 0,
  noLosRounds: 0, idleOps: 0,
  kills: 0, enemiesTotal: 0,
  opMovedPerRound: 0, enMovedPerRound: 0,
  firstMoveRound: [], // 每个实体第一次移动的回合
  stuck: 0, // 整局移动距离小于 3 单位的单位数
  moveLenSum: 0, moveCount: 0
};

for (let g = 0; g < N; g++) {
  const mid = MISSIONS[g % MISSIONS.length];
  const m = getMission(mid, 1000 + g);
  const ld = RUN.autoLoadout(m, 'assault', roster);
  const pl = RUN.autoPlan(m, 'assault', ld, roster).plan;
  const sim = ENGINE.simulate(m, pl, ld, 'audit-' + g, roster);
  if (!sim.valid) continue;
  agg.games++;
  if (sim.stats.success) agg.success++;
  agg.rounds += sim.stats.roundsFired || 0;
  agg.kills += sim.stats.enemiesDown || 0;
  agg.enemiesTotal += sim.stats.enemiesTotal || 0;
  agg.downed += sim.stats.downed || 0;
  if (sim.stats.tac) {
    agg.tacCover = (agg.tacCover || 0) + sim.stats.tac.cover;
    agg.tacMove = (agg.tacMove || 0) + sim.stats.tac.move;
    agg.tacShare = (agg.tacShare || 0) + sim.stats.tac.focusShare;
    agg.tacRescue = (agg.tacRescue || 0) + sim.stats.tac.rescueCover;
  }

  // 单位移动距离
  const dist = {};
  const firstMove = {};
  sim.events.forEach(e => {
    if (e.kind === 'move') {
      const key = (e.side || '?') + ':' + e.id;
      const d = Math.hypot((e.toX - e.fromX), (e.toY - e.fromY));
      dist[key] = (dist[key] || 0) + d;
      if (!firstMove[key]) firstMove[key] = e.round || 0;
      agg.moveLenSum += d; agg.moveCount++;
      agg.reasons[e.reason] = (agg.reasons[e.reason] || 0) + 1;
      if (e.side !== 'op') {
        const r = e.reason;
        agg.chargeRound = agg.chargeRound || {};
        if (r === 'charge') {
          const rd = e.round || 0;
          agg.chargeRound[rd] = (agg.chargeRound[rd] || 0) + 1;
        }
      }
      if (e.side === 'op') agg.opMoves[e.reason] = (agg.opMoves[e.reason] || 0) + 1;
      else agg.enMoves[e.reason] = (agg.enMoves[e.reason] || 0) + 1;
    }
    if (e.kind === 'drag') agg.drag++;
    if (e.kind === 'revive') agg.revive++;
    if (e.kind === 'bleedout') agg.bleedout++;
    if (e.kind === 'medkit') agg.medkit++;
    if (e.kind === 'engage') {
      agg.shots++;
      if (e.flank) agg.flankShots++;
      if (e.suppressed) agg.suppressHits++;
    }
    if (e.kind === 'dbg') {
      if (e.noLos) agg.noLosRounds++;
    }
  });
  Object.keys(dist).forEach(k => { if (dist[k] < 3) agg.stuck++; });
}

const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + '%' : '-');
console.log('局数', agg.games, '成功', pct(agg.success, agg.games), '平均回合', (agg.rounds / agg.games).toFixed(1));
console.log('击杀', pct(agg.kills, agg.enemiesTotal), '倒地', (agg.downed / agg.games).toFixed(2), '阵亡', (agg.bleedout / agg.games).toFixed(2), '救起', (agg.revive / agg.games).toFixed(2));
console.log('拖拽', (agg.drag / agg.games).toFixed(2), '急救包', (agg.medkit / agg.games).toFixed(2));
console.log('侧翼射击占比', pct(agg.flankShots, agg.shots));
console.log('\n--- 队员移动 reason ---');
Object.keys(agg.opMoves).sort((a, b) => agg.opMoves[b] - agg.opMoves[a]).forEach(k => console.log('  ' + k, agg.opMoves[k], pct(agg.opMoves[k], Object.values(agg.opMoves).reduce((a, b) => a + b, 0))));
console.log('--- 敌人移动 reason ---');
Object.keys(agg.enMoves).sort((a, b) => agg.enMoves[b] - agg.enMoves[a]).forEach(k => console.log('  ' + k, agg.enMoves[k], pct(agg.enMoves[k], Object.values(agg.enMoves).reduce((a, b) => a + b, 0))));
console.log('\n平均每局移动事件', (agg.moveCount / agg.games).toFixed(1), '平均单次位移', (agg.moveLenSum / agg.moveCount).toFixed(2));
console.log('几乎不动的单位（整局<3单位）', agg.stuck, '占比', pct(agg.stuck, agg.games * 8));
console.log('冲锋事件按回合', JSON.stringify(agg.chargeRound || {}));
console.log('压制命中标记', agg.suppressHits, '占射击', pct(agg.suppressHits, agg.shots));
console.log('掩护待命次数/局', (agg.tacCover / agg.games).toFixed(2), '| 队员移动次数/局', (agg.tacMove / agg.games).toFixed(2));
console.log('目标分工改选次数/局', (agg.tacShare / agg.games).toFixed(2), '| 掩护救援射击/局', (agg.tacRescue / agg.games).toFixed(2));
