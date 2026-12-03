/* 审计：敌人数分布、难度加成有效性、自动方案可达性 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => ({
  id: o.id, callsign: 'BR-04-' + (i + 1), name: 'OP' + i, role: o.role,
  weapon: o.weapon, acc: o.acc, exposure: o.exposure, cls: ['assault', 'breacher', 'assault', 'gunner'][i]
}));

function makeRun(diff, seed) {
  const meta = RUN.defaultMeta();
  const run = RUN.createRun(meta, 'audit', roster, diff);
  run.seed = seed;
  run.layers = RUN.buildMap(seed);
  return run;
}

/* ---------- 1. 敌人数分布 ---------- */
const kinds = ['battle', 'elite', 'boss'];
const stats = {};
['standard', 'high', 'containment'].forEach((diff) => {
  kinds.forEach((kind) => {
    const bucket = {};
    for (let s = 0; s < 120; s++) {
      const run = makeRun(diff, 'seed-' + s);
      const nodes = run.layers.flat().filter((n) => n.kind === kind);
      nodes.forEach((n) => {
        if (!n.missionId) return;
        const m = RUN.missionForNode(run, n);
        if (!m || !m.enemies) return;
        const key = n.missionId + '|tier' + n.tier + '|mods' + (n.mods.enemyBonus || 0);
        bucket[key] = bucket[key] || { n: 0, sum: 0, min: 99, max: 0 };
        bucket[key].n++;
        bucket[key].sum += m.enemies.length;
        bucket[key].min = Math.min(bucket[key].min, m.enemies.length);
        bucket[key].max = Math.max(bucket[key].max, m.enemies.length);
      });
    }
    stats[diff + '/' + kind] = bucket;
  });
});

console.log('===== 敌人数（按难度/节点类型/任务/节点加成）=====');
Object.keys(stats).forEach((grp) => {
  const rows = [];
  Object.keys(stats[grp]).sort().forEach((k) => {
    const b = stats[grp][k];
    rows.push(`${k}  avg=${(b.sum / b.n).toFixed(2)} [${b.min}..${b.max}] n=${b.n}`);
  });
  console.log('\n-- ' + grp + ' --');
  rows.forEach((r) => console.log('   ' + r));
});

/* ---------- 2. 难度加成是否真实生效 ---------- */
console.log('\n===== 同任务同节点、不同难度的敌人数对比 =====');
const pairs = [];
['belfry', 'tinhouse', 'drydock', 'ward'].forEach((mid) => {
  kinds.forEach((kind) => {
    const row = { mid, kind };
    ['standard', 'high', 'containment'].forEach((diff) => {
      let sum = 0, n = 0;
      for (let s = 0; s < 80; s++) {
        const run = makeRun(diff, 'cmp-' + s);
        const nodes = run.layers.flat().filter((x) => x.kind === kind && x.missionId === mid);
        nodes.forEach((node) => {
          const m = RUN.missionForNode(run, node);
          if (m && m.enemies) { sum += m.enemies.length; n++; }
        });
      }
      row[diff] = n ? (sum / n).toFixed(2) : '-';
    });
    if (row.standard !== '-') pairs.push(row);
  });
});
console.log('任务        节点   标准   高压   收容失效');
pairs.forEach((r) => {
  console.log(`${r.mid.padEnd(11)} ${r.kind.padEnd(6)} ${String(r.standard).padStart(6)} ${String(r.high).padStart(6)} ${String(r.containment).padStart(9)}`);
});

/* ---------- 3. 自动方案穷举与可达性 ---------- */
console.log('\n===== 自动方案穷举 =====');
let combos = 0;
const problems = [];
const seen = {};
for (let s = 0; s < 40; s++) {
  ['standard', 'high', 'containment'].forEach((diff) => {
    const run = makeRun(diff, 'plan-' + s);
    run.layers.flat().forEach((node) => {
      if (!node.missionId) return;
      const m = RUN.missionForNode(run, node);
      if (!m) return;
      ['stealth', 'assault', 'rescue'].forEach((posture) => {
        const al = RUN.autoLoadout(m, posture, roster);
        const ap = RUN.autoPlan(m, posture, al.loadout, roster);
        combos++;
        const p = ap.plan;
        const l = al.loadout;
        const tag = `${diff}/${m.id}/${posture}/tier${node.tier}`;

        const primary = ENGINE.findEntry(m, p.primaryEntry);
        if (!primary) problems.push(`${tag}: 无主入口`);
        else if (!RUN.compatible(primary, l.breachTool)) problems.push(`${tag}: 主入口与工具不兼容`);

        if (p.secondaryEntry) {
          const sec = ENGINE.findEntry(m, p.secondaryEntry);
          if (!sec) problems.push(`${tag}: 支援入口不存在`);
          else if (!RUN.compatible(sec, l.breachTool)) problems.push(`${tag}: 支援入口与工具不兼容`);
        }
        const timing = ENGINE.findTiming(p.timing);
        if (timing.requiresSecondary && !p.secondaryEntry) problems.push(`${tag}: 时机需要支援但没有`);

        if (p.throwable) {
          const q = (l.throwables && l.throwables[p.throwable.type]) || 0;
          if (q < p.throwable.count) problems.push(`${tag}: 投掷物库存不足 ${p.throwable.type} ${q}<${p.throwable.count}`);
          if (['flash', 'smoke', 'teargas', 'emp'].indexOf(p.throwable.type) < 0) {
            problems.push(`${tag}: 投掷物 ${p.throwable.type} 不在界面可选列表`);
          }
        }

        const v = ENGINE.validatePlan(m, p, l);
        if (!v.ok) problems.push(`${tag}: 校验失败 ${v.errors.join(' / ')}`);

        const key = `${m.id}|${posture}|${p.primaryEntry}|${p.secondaryEntry}|${p.throwable ? p.throwable.type + p.throwable.depth : 'none'}`;
        seen[key] = (seen[key] || 0) + 1;
      });
    });
  });
}
console.log(`组合总数 ${combos}，问题 ${problems.length}`);
const uniq = Array.from(new Set(problems));
uniq.slice(0, 30).forEach((p) => console.log('  ! ' + p));
if (uniq.length > 30) console.log(`  ... 其余 ${uniq.length - 30} 项同类`);

console.log('\n===== 自动方案产生的组合种类 =====');
const keys = Object.keys(seen).sort();
console.log('种类 ' + keys.length);
keys.slice(0, 40).forEach((k) => console.log(`  ${k}  x${seen[k]}`));

/* ---------- 4. 否决后重选是否与自动方案一致 ---------- */
console.log('\n===== 否决再选回：投掷物深度是否保持 =====');
const drift = [];
for (let s = 0; s < 20; s++) {
  const run = makeRun('standard', 'veto-' + s);
  run.layers.flat().forEach((node) => {
    if (!node.missionId) return;
    const m = RUN.missionForNode(run, node);
    if (!m) return;
    ['rescue', 'assault', 'stealth'].forEach((posture) => {
      const al = RUN.autoLoadout(m, posture, roster);
      const ap = RUN.autoPlan(m, posture, al.loadout, roster);
      const p0 = JSON.parse(JSON.stringify(ap.plan));
      if (!p0.throwable) return;
      // 模拟界面：点「不使用」再点回原类型
      const p = JSON.parse(JSON.stringify(p0));
      RUN.applyThrowableVeto(p, al.loadout, null, m);
      RUN.applyThrowableVeto(p, al.loadout, p0.throwable.type, m);
      if (!p.throwable || p.throwable.depth !== p0.throwable.depth ||
          p.throwable.count !== p0.throwable.count) {
        drift.push(`${m.id}/${posture}: ${p0.throwable.type} ${p0.throwable.depth}x${p0.throwable.count} -> ` +
          `${p.throwable ? p.throwable.type + ' ' + p.throwable.depth + 'x' + p.throwable.count : 'none'}`);
      }
    });
  });
}
console.log(`深度/数量漂移 ${drift.length} 例`);
Array.from(new Set(drift)).slice(0, 12).forEach((d) => console.log('  ! ' + d));

/* ---------- 5. 否决入口后支援入口是否重算 ---------- */
console.log('\n===== 否决入口：支援入口是否重新计算 =====');
let vetoTotal = 0, vetoSame = 0;
for (let s = 0; s < 20; s++) {
  const run = makeRun('standard', 'veto2-' + s);
  run.layers.flat().forEach((node) => {
    if (!node.missionId) return;
    const m = RUN.missionForNode(run, node);
    if (!m) return;
    ['rescue', 'assault'].forEach((posture) => {
      const al = RUN.autoLoadout(m, posture, roster);
      const ap = RUN.autoPlan(m, posture, al.loadout, roster);
      if (!ap.plan.secondaryEntry) return;
      m.entries.forEach((e) => {
        if (!RUN.compatible(e, al.loadout.breachTool)) return;
        if (e.id === ap.plan.primaryEntry) return;
        const p = JSON.parse(JSON.stringify(ap.plan));
        RUN.applyEntryVeto(m, p, al.loadout, e.id, posture);
        vetoTotal++;
        if (p.secondaryEntry === ap.plan.secondaryEntry) vetoSame++;
      });
    });
  });
}
console.log(`否决场景 ${vetoTotal} 次，其中支援入口完全未变 ${vetoSame} 次 (${(vetoSame / Math.max(1, vetoTotal) * 100).toFixed(1)}%)`);
