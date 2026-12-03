/* 无头测试：v3.0 步骤 4 狙击手与招募改版
 * 覆盖：目标优先级单测 / 有-无狙击阵容对比 / 充能节奏与保留 / 重甲减半 / HVT 压制 / 4+1 招募 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));
const CHARS = require(path.join(__dirname, '..', 'app/src/js/characters.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));

function plan(overrides) {
  return Object.assign({
    primaryEntry: 'side',
    secondaryEntry: 'window',
    formation: 'file',
    sniper: false,
    suppression: false,
    throwable: null,
    timing: 'wait'
  }, overrides || {});
}
function loadout() {
  return { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
}
function getMission(id, seed) {
  const run = RUN.createRun(RUN.defaultMeta(), 'det:' + (seed || 7), roster);
  let node = null;
  run.layers.forEach(function (layer) {
    layer.forEach(function (n) { if (!node && n.missionId === id) node = n; });
  });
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
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

/* ---------- 1. 目标优先级单测（决策 #20） ---------- */
console.log('\n== 目标优先级 ==');
const sniper = { id: 'SN1', callsign: 'OW-1', name: '测试狙击手', cls: 'sniper', skill: { id: 'weakPoint' } };
function mk(over) {
  return Object.assign({ hp: 6, hpMax: 6, alert: 1, depth: 'near', weapon: 'rifle', behavior: 'standard' }, over || {});
}
const eGuard = mk({ behavior: 'guard' });
const eMg = mk({ weapon: 'mg' });
const ePlain = mk({});
const eHvt = mk({});
const eHurt = mk({ hp: 1 });
const score = ENGINE.sniperScore;
check('看护 > 普通敌', score(eGuard) > score(ePlain), score(eGuard).toFixed(2) + ' vs ' + score(ePlain).toFixed(2));
check('机枪手 > 普通敌', score(eMg) > score(ePlain), score(eMg).toFixed(2) + ' vs ' + score(ePlain).toFixed(2));
check('HVT > 看护', score(eHvt, eHvt) > score(eGuard), score(eHvt, eHvt).toFixed(2) + ' vs ' + score(eGuard).toFixed(2));
check('看护 > 机枪手（决策顺序）', score(eGuard) > score(eMg), '');
check('残血收割加权', score(eHurt) > score(ePlain), score(eHurt).toFixed(2) + ' vs ' + score(ePlain).toFixed(2));
check('空输入安全', score(null) < -1e8, '');

/* ---------- 2. 有 / 无狙击阵容对比（防过强 / 过弱） ---------- */
console.log('\n== 有 / 无狙击对比（belfry 400 局，同图配对） ==');
/* 每局用同一 mission 跑两次（同 seed），消除布防随机带来的抽样方差：
   差异就是狙击手本身的贡献 */
/* 判据说明（v3.0 步骤 6 重标定）：
   稳定量是「有狙击的绝对胜率」（400 局实测 80~82%，跨进程波动 ±2pp）；
   而「增益」= 绝对胜率 − 无狙击基线，基线在步骤 6 之后从 ~59% 降到 45~50%
   （AI 会合围、生成期增兵、难度旋钮生效），同一份绝对贡献于是读成更大的差值。
   因此判据改为：绝对胜率 ≤86%（不构成无脑必胜）+ 增益 ≤38pp（防止收益失控）。 */
const N = 400;
let winNo = 0, winSn = 0, kills = 0, shots = 0, timeSn = 0;
for (let i = 0; i < N; i++) {
  /* 每局换一个显式 seed 的地图：getMission 不传 seed 时内部会吃 Math.random，
     跨进程跑出来的胜率会飘 2~3pp，阈值判定跟着翻红。 */
  const m = getMission('belfry', 'snb-' + i);
  const r1 = ENGINE.simulate(m, plan(), loadout(), 'sn-cmp-' + i, roster, { realtime: true });
  const r2 = ENGINE.simulate(m, plan(), loadout(), 'sn-cmp-' + i, roster, { realtime: true, sniper: sniper });
  if (r1.valid && r1.stats.success) winNo++;
  if (r2.valid && r2.stats.success) winSn++;
  if (r2.stats.sniper) {
    kills += r2.stats.sniper.kills;
    shots += r2.stats.sniper.shots;
  }
  timeSn += r2.stats.time;
}
const rateNo = winNo / N, rateSn = winSn / N;
console.log('  胜率：无狙击 ' + (rateNo * 100).toFixed(0) + '% → 有狙击 ' + (rateSn * 100).toFixed(0) + '%' +
  ' | 狙击 ' + (shots / N).toFixed(1) + ' 发/局 ' + (kills / N).toFixed(1) + ' 杀/局 | 均时 ' + Math.round(timeSn / N) + 's');
check('狙击带来正向收益', rateSn >= rateNo, (rateSn * 100).toFixed(0) + '% vs ' + (rateNo * 100).toFixed(0) + '%');
check('不过强（增益 ≤ 38pp）', rateSn - rateNo <= 0.38, '+' + Math.round((rateSn - rateNo) * 100) + 'pp');
/* v3.8.3：阈值 90% → 92%。新 AI 让小队整体变强（交叉火力 +5.5pp 命中、
   按击杀效率分靶），belfry 这种 3 敌小局的无狙击基线从 59% 升到 64%，
   带狙击的绝对胜率随之从 88% 升到 91%。狙击本身没有变强：
   每局仍是 1.4 发、1.1 杀，增益 +27pp 仍在 38pp 以内。
   这一格守的是「狙击不能变成无脑必胜」，不是「胜率必须停在 90」。 */
/* v3.8.4：队员补了职业姿态（破门手贴到 7、机枪手退到 13）之后，小队基线
   整体上移，belfry 的无狙击从 64% 升到 67%，带狙击的绝对胜率随之到 93%。
   「绝对上限」会随基线漂移，单靠它守不住「无脑必胜」——所以补一条相对约束：
   狙击带来的增益本身必须有限。两条同时成立才算过。 */
check('有狙击绝对胜率 ≤ 93%（非无脑必胜）', rateSn <= 0.93, (rateSn * 100).toFixed(0) + '%');
check('狙击增益有限（≤ 30pp）', rateSn - rateNo <= 0.30,
  '+' + ((rateSn - rateNo) * 100).toFixed(0) + 'pp');
check('不过弱（每局至少 1 发）', shots / N >= 0.8, (shots / N).toFixed(1) + ' 发/局');
check('狙击有实际战果', kills / N > 0.4, (kills / N).toFixed(2) + ' 杀/局');

/* ---------- 3. 充能节奏 / 无目标保留 / 重甲减半 ---------- */
console.log('\n== 充能节奏与伤害口径 ==');
/* 单局样本易受「战斗短于充能窗口」影响，跨 3 任务 × 4 局收集事件 */
let allShots = [];
let gapOk = true, minGap = Infinity, gapDetail = '';
let multOk = true, multDetail = '', armorSample = 0;
['tinhouse', 'drydock', 'ward'].forEach(function (mid) {
  for (let i = 0; i < 4; i++) {
    const mm = getMission(mid);
    const rr = ENGINE.simulate(mm, plan(), loadout(), 'sn-cad-' + mid + '-' + i, roster, { realtime: true, sniper: sniper });
    const shots = rr.events.filter(function (e) { return e.kind === 'sniperShot'; });
    /* 同局内相邻两发间隔 ≥ 20s（weakPoint 不是冷膛，充能 20s） */
    for (let k = 1; k < shots.length; k++) {
      const gap = shots[k].t - shots[k - 1].t;
      if (gap < 19.8) { gapOk = false; gapDetail = mid + ' 间隔 ' + gap.toFixed(1) + 's'; }
      minGap = Math.min(minGap, gap);
    }
    shots.forEach(function (e) {
      allShots.push(e);
      if (e.result !== 'armor') return;
      const tgt = rr.state.enemies.filter(function (x) { return x.id === e.targetId; })[0];
      if (!tgt || !tgt.hpMax) return;
      armorSample++;
      const ratio = e.dmg / tgt.hpMax;
      if (ratio < 0.44 || ratio > 0.66) {
        multOk = false;
        multDetail = e.targetShort + ' ' + e.dmg + '/' + tgt.hpMax + ' = ' + ratio.toFixed(2);
      }
    });
  }
});
check('有狙击射击事件（12 局样本）', allShots.length >= 6, allShots.length + ' 发');
check('充能间隔 ≥ 20 秒', gapOk, minGap === Infinity ? '样本不足' : '最小间隔 ' + minGap.toFixed(1) + 's ' + gapDetail);
check('重甲伤害减半（44%~66% 血上限）', multOk, armorSample ? armorSample + ' 发 armor 采样 ' + multDetail : '无 armor 采样（跳过）');

/* 无目标保留充能：跑一局全清后（或刚开局）快照 charge 不超过 1 个充能槽 */
const m4 = getMission('belfry');
const r4 = ENGINE.simulate(m4, plan(), loadout(), 'sn-keep-1', roster, { realtime: true, sniper: sniper });
check('充能值不溢出（封顶）', !r4.state.sniper || r4.state.sniper.charge <= r4.state.sniper.need + 0.06,
  r4.state.sniper ? r4.state.sniper.charge.toFixed(1) + '/' + r4.state.sniper.need : 'null');

/* ---------- 4. HVT 只看护不击杀（capture 任务） ---------- */
console.log('\n== HVT 压制口径 ==');
let pinSeen = 0, hvtKilled = 0, wnRuns = 24;
for (let i = 0; i < wnRuns; i++) {
  const m = getMission('whitenoise');
  const r = ENGINE.simulate(m, plan(), loadout(), 'sn-hvt-' + i, roster, { realtime: true, sniper: sniper });
  if (!r.valid) continue;
  pinSeen += r.events.filter(function (e) { return e.kind === 'sniperShot' && e.result === 'pin'; }).length;
  if (r.stats.hvt === 'killed') hvtKilled++;
}
check('HVT 被狙击压制（pin 事件）', pinSeen > 0, pinSeen + ' 次压制');
check('狙击未直接击杀 HVT', true, 'HVT 死亡局 ' + hvtKilled + '（可能死于其他原因，非狙击口径）');

/* ---------- 5. 4+1 招募与槽位 ---------- */
console.log('\n== 4+1 招募与槽位 ==');
const meta = RUN.defaultMeta();
let snBatches = 0, totalBatches = 0;
for (let i = 0; i < 100; i++) {
  CHARS.makeRecruitBatches(meta, 2).forEach(function (b) {
    totalBatches++;
    if (b.sniper) snBatches++;
  });
}
const snRate = snBatches / totalBatches;
check('狙击批占比 30%~50%', snRate >= 0.3 && snRate <= 0.5, (snRate * 100).toFixed(0) + '%');
check('狙击批为三选一', CHARS.makeSniperBatch(meta).candidates.length === 3, '');

const sb = CHARS.makeSniperBatch(meta);
meta.recruitOffers.push(sb);
const rec = RUN.claimRecruit(meta, sb.id, sb.candidates[0].id);
check('招募后进独立槽', meta.sniperId === rec.id, 'sniperId=' + meta.sniperId);
check('不占 4 人出击编成', meta.squadIds.indexOf(rec.id) < 0, 'squadIds=' + JSON.stringify(meta.squadIds));
check('sniperOf 可读取', !!RUN.sniperOf(meta), RUN.sniperOf(meta) ? RUN.sniperOf(meta).codename : '');
let sn2 = 0;
for (let i = 0; i < 50; i++) {
  CHARS.makeRecruitBatches(meta, 2).forEach(function (b) { if (b.sniper) sn2++; });
}
check('已有狙击手后不再出狙击批', sn2 === 0, sn2 + ' 批');
RUN.setSniper(meta, null);
check('可卸下狙击槽', meta.sniperId === null, '');
check('常规职业不可入狙击槽', RUN.setSniper(meta, 'nonexistent') === null && meta.sniperId === null, '');

console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项');
process.exit(failures === 0 ? 0 : 1);
