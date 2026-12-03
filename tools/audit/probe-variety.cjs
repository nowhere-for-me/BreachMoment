/* v3.9 内容重复度探针
 *
 * 目的：不要去读代码猜「内容够不够」，直接量化。
 *   1) 布局多样性：300 个种子，统计楼层数、主题组合、敌人总数、掩体数的分布与去重率
 *   2) 台词重复度：40 局真实模拟，统计每局台词条数、全表去重、单句最高频
 *   3) 结构重复度：目标类型分布、收容/击杀构成
 *
 *   node tools/audit/probe-variety.cjs
 */
global.CQB_DATA = require(require('path').join(__dirname, '../../app/src/js/missions.js'));
const path = require('path');
const RUN = require(path.join(__dirname, '../../app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '../../app/src/js/engine.js'));
const QUIPS = require(path.join(__dirname, '../../app/src/js/quips.js'));
const DATA = global.CQB_DATA;

const N_GEN = Number(process.env.N_GEN || 300);
const N_SIM = Number(process.env.N_SIM || 40);
const DIFF = process.env.DIFF || 'standard';

const diff = RUN.difficultyById(DIFF);
const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
const squad = {};
roster.forEach((o) => { squad[o.id] = { special: null, pollution: 0, injury: 0, status: 'ok' }; });

function pct(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))];
}
function med(arr) { return pct(arr, 50); }
function topN(map, n) {
  return Object.keys(map).sort((a, b) => map[b] - map[a]).slice(0, n).map((k) => k + '×' + map[k]);
}

/* ---------- 1. 布局多样性 ---------- */
const floorDist = {};
const themeCombo = {};
const enemyCounts = [];
const coverCounts = [];
const objDist = {};
const themeCount = {};
const layouts = new Set();

for (let i = 0; i < N_GEN; i++) {
  const m = RUN.makeRunMission('variety-' + DIFF + '-' + i, diff);
  if (!m) continue;
  const fc = m.floors ? m.floors.length : 1;
  floorDist[fc] = (floorDist[fc] || 0) + 1;
  const themes = (m.floors || []).map((f) => f.theme);
  themes.forEach((t) => { themeCount[t] = (themeCount[t] || 0) + 1; });
  const combo = themes.join('>');
  themeCombo[combo] = (themeCombo[combo] || 0) + 1;

  const ec = (m.enemies || []).length;
  let cc = 0;
  (m.floors || []).forEach((f) => { cc += ((f.layout && f.layout.covers) || []).length; });
  enemyCounts.push(ec);
  coverCounts.push(cc);
  const obj = (m.objective && (m.objective.kind || m.objective.id)) || '?';
  objDist[obj] = (objDist[obj] || 0) + 1;
  /* 布局指纹：墙体坐标 + 掩体坐标取整，判断「看起来是不是同一张图」 */
  const fp = (m.floors || []).map((f) => {
    const L = f.layout || {};
    return (L.walls || []).map((w) => [w.x, w.y, w.w, w.h].join(',')).sort().join(';') +
      '|' + (L.covers || []).map((c) => [Math.round(c.x), Math.round(c.y)].join(',')).sort().join(';');
  }).join('//');
  layouts.add(fp);
}

console.log('=== 布局多样性（' + N_GEN + ' 个种子 · ' + DIFF + '） ===');
console.log('楼层数分布:', JSON.stringify(floorDist));
console.log('主题出场次数:', JSON.stringify(themeCount));
console.log('主题组合种类:', Object.keys(themeCombo).length, '→ 最高频:', topN(themeCombo, 4).join(' | '));
console.log('布局指纹去重:', layouts.size + ' / ' + N_GEN, '(' + (layouts.size / N_GEN * 100).toFixed(0) + '% 唯一)');
console.log('敌人总数 P10/50/90:', pct(enemyCounts, 10), med(enemyCounts), pct(enemyCounts, 90),
  '范围', Math.min.apply(null, enemyCounts) + '~' + Math.max.apply(null, enemyCounts));
console.log('掩体数 P10/50/90:', pct(coverCounts, 10), med(coverCounts), pct(coverCounts, 90));
console.log('目标类型:', JSON.stringify(objDist));

/* ---------- 2. 台词重复度 ---------- */
const quipPerRun = [];
const keyCount = {};
const textCount = {};
const allKeys = QUIPS.keys;
let runs = 0, floors = [], enemies = [], times = [], wins = 0;
let casts = 0, contained = 0, kills = 0;

for (let i = 0; i < N_SIM; i++) {
  const seed = 'quip-' + i;
  const m0 = RUN.makeRunMission(seed, diff);
  if (!m0) continue;
  const node = RUN.makeRunNode(m0, diff, seed);
  const run = { single: true, mission: m0, node: node, difficulty: DIFF, alert: 0, squad: squad, inventory: [] };
  const m = RUN.missionForNode(run, node);
  const auto = RUN.autoLoadout(m, 'stealth', roster);
  const p = RUN.autoPlan(m, 'stealth', auto.loadout, roster);
  const r = ENGINE.simulate(m, p.plan, auto.loadout, seed, roster, {
    specials: RUN.effectsFor(run, roster), squad: squad, alert: 0, difficulty: diff,
    realtime: true, sniper: null
  });
  if (!r || !r.stats) continue;
  runs++;
  floors.push(r.stats.floors);
  enemies.push(r.stats.enemiesTotal);
  times.push(r.stats.time);
  if (r.stats.success) wins++;
  casts += r.stats.skillCasts || 0;
  contained += r.stats.contained || 0;
  kills += r.stats.enemiesDown || 0;

  const qs = (r.events || []).filter((e) => e.kind === 'quip');
  quipPerRun.push(qs.length);
  qs.forEach((q) => {
    const k = q.key || q.k || '?';
    
    keyCount[k] = (keyCount[k] || 0) + 1;
    if (typeof q.text === 'string') textCount[q.text] = (textCount[q.text] || 0) + 1;
  });
}

console.log('\n=== 台词重复度（' + runs + ' 局 · ' + DIFF + '） ===');
console.log('每局台词条数 P10/50/90:', pct(quipPerRun, 10), med(quipPerRun), pct(quipPerRun, 90),
  '合计', quipPerRun.reduce((a, b) => a + b, 0));
console.log('触发过的键:', Object.keys(keyCount).length + ' / ' + allKeys.length, '→', JSON.stringify(keyCount));
console.log('全表未触发:', allKeys.filter((k) => !keyCount[k]).join(',') || '（无）');
console.log('单句最高频:', topN(textCount, 6).join(' | '));
console.log('同一句平均出现次数:', (quipPerRun.reduce((a, b) => a + b, 0) / Math.max(1, Object.keys(textCount).length)).toFixed(1));

console.log('\n=== 结构 ===');
console.log('胜率:', (wins / runs * 100).toFixed(1) + '%', '| 楼层 P10/50/90:', pct(floors, 10), med(floors), pct(floors, 90));
console.log('敌人总数 P10/50/90:', pct(enemies, 10), med(enemies), pct(enemies, 90));
console.log('时长 P10/50/90:', pct(times, 10), med(times), pct(times, 90) + 's');
console.log('每局技能释放 / 活捉 / 击杀:', (casts / runs).toFixed(1), (contained / runs).toFixed(2), (kills / runs).toFixed(1));
