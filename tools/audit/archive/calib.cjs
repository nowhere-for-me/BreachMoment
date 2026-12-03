/* 蒙特卡洛：设计值 vs 实测值 */
const path = require('path');
const fs = require('fs');
global.CQB_DATA = require(path.join(__dirname, '..', '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', '..', 'app/src/js/engine.js'));

const ROUNDS = Number(process.argv[2] || 10000);
const OUT = process.argv[3] || null;

const roster = DATA.SQUAD.map((o, i) => ({
  id: o.id, callsign: 'BR-04-' + (i + 1), name: 'OP' + i, role: o.role,
  weapon: o.weapon, acc: o.acc, exposure: o.exposure, cls: ['assault', 'breacher', 'assault', 'gunner'][i]
}));

const acc = {
  missions: {}, postures: {}, results: {}, byDiff: {},
  jamRolls: 0, jams: 0,
  ourShots: 0, ourHits: 0,
  engageRolls: 0, engageHits: 0,
  enemyShots: 0, enemyHits: 0,
  enemyHitRolls: 0, enemyKia: 0, enemyWia: 0,
  volatile: 0, volatileHurt: 0,
  fragUses: 0, fragHostage: 0, fragHvt: 0,
  blastHits: 0, blastKills: 0,
  grades: {}, times: [], scores: [],
  rounds: {}, failures: {}
};

function bump(bucket, key) { bucket[key] = (bucket[key] || 0) + 1; }

/* 难度、方针、节点三者解耦：旧写法用 i%3 与 i%6 取模，
   导致精英节点只会落在高压档，收容失效从未被真正采样。 */
const MODES = ['standard', 'high', 'containment'];
const POSTS = ['stealth', 'assault', 'rescue'];
const NODE_SLOTS = 6;
for (let i = 0; i < ROUNDS; i++) {
  const diffId = MODES[i % 3];
  const posture = POSTS[Math.floor(i / 3) % 3];
  const slot = Math.floor(i / 9) % NODE_SLOTS;
  const meta = RUN.defaultMeta();
  const run = RUN.createRun(meta, 'calib' + i, roster, diffId);
  run.seed = 'calib-seed-' + i;
  run.layers = RUN.buildMap(run.seed);
  const battleNodes = run.layers.flat().filter((n) => n.missionId);
  const node = battleNodes[slot % Math.max(1, battleNodes.length)];
  const m = node ? RUN.missionForNode(run, node) : null;
  if (!m) continue;

  const al = RUN.autoLoadout(m, posture, roster);
  const ap = RUN.autoPlan(m, posture, al.loadout, roster);
  const opts = {
    specials: RUN.effectsFor(run, roster),
    squad: run.squad,
    alert: run.alert || 0,
    difficulty: RUN.difficultyById(diffId)
  };
  const sim = ENGINE.simulate(m, ap.plan, al.loadout, 'calib|' + i, roster, opts);
  if (!sim.valid) { bump(acc.failures, 'invalid'); continue; }

  const s = sim.stats;
  bump(acc.missions, m.id);
  bump(acc.postures, posture);
  bump(acc.results, s.success ? 'success' : 'fail');
  acc.byDiff[diffId] = acc.byDiff[diffId] || { ok: 0, n: 0 };
  acc.byDiff[diffId].n++;
  if (s.success) acc.byDiff[diffId].ok++;
  bump(acc.grades, s.grade);
  if (!s.success) bump(acc.failures, s.reason);
  acc.times.push(s.time);
  acc.scores.push(s.score);
  acc.ourShots += s.roundsFired;
  acc.ourHits += s.hits;

  sim.events.forEach((e) => {
    if (e.kind === 'engage' && e.opId) {
      // 一次 engage 代表一次射击判定（jam / hit / down / armor / miss）
      acc.jamRolls++;
      acc.engageRolls++;
      if (e.result === 'jam') acc.jams++;
      if (e.result === 'hit' || e.result === 'down' || e.result === 'armor') acc.engageHits++;
    }
    if (e.kind === 'casualty') {
      // 仅统计敌方射击造成的伤亡，排除自爆与爆破
      if (e.sourceId) {
        if (e.severity === 'kia') acc.enemyKia++;
        else acc.enemyWia++;
        acc.enemyHits++;
      }
    }
    if (e.kind === 'volatile') { acc.volatile++; if (e.opId) acc.volatileHurt++; }
    if (e.kind === 'frag') { acc.fragUses++; }
    if (e.kind === 'hostageDown' && e.cause === 'frag') acc.fragHostage++;
    if (e.kind === 'hvtDown' && e.cause === 'frag') acc.fragHvt++;
    if (e.kind === 'hvtDown' && e.cause === 'blast') { acc.blastHits++; acc.blastKills++; }
  });
}

const pct = (a, b) => b ? (a / b * 100).toFixed(2) + '%' : '-';
const avg = (arr) => arr.length ? (arr.reduce((x, y) => x + y, 0) / arr.length) : 0;

const report = {
  rounds: ROUNDS,
  successRate: pct(acc.results.success || 0, (acc.results.success || 0) + (acc.results.fail || 0)),
  jamRate: pct(acc.jams, acc.jamRolls) + ` (${acc.jams}/${acc.jamRolls})`,
  ourAccuracy: pct(acc.engageHits, acc.engageRolls) + ` (${acc.engageHits}/${acc.engageRolls} 判定)`,
  shotsPerEngage: (acc.ourShots / Math.max(1, acc.engageRolls)).toFixed(2),
  enemyHitShare: pct(acc.enemyHits, acc.enemyHits + 0) ,
  kiaShare: pct(acc.enemyKia, acc.enemyHits),
  volatileHurtRate: pct(acc.volatileHurt, acc.volatile),
  fragUses: acc.fragUses,
  fragHostage: acc.fragHostage,
  fragHvt: acc.fragHvt,
  blastHits: acc.blastHits,
  avgTime: avg(acc.times).toFixed(1),
  avgScore: avg(acc.scores).toFixed(1),
  grades: acc.grades,
  failures: acc.failures,
  missions: acc.missions,
  postures: acc.postures,
  byDifficulty: Object.keys(acc.byDiff).reduce((o, k) => {
    o[k] = pct(acc.byDiff[k].ok, acc.byDiff[k].n);
    return o;
  }, {})
};

console.log('===== 蒙特卡洛 ' + ROUNDS + ' 局 =====');
console.log(JSON.stringify(report, null, 2));
if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
