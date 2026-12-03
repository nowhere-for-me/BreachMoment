/* 队员意图快照回归：v3.5.3 移除战斗日志与字幕条后，战场信息只剩单位头顶的
 * 意图标签。这些标签的数据源是 snapshot.operators[].intent，由 rtOpIntent()
 * 从状态与路线反推。这里守住三件事：
 *   1. 每个活着/倒地的队员都必须有可读意图（null 只允许出现在 KIA）；
 *   2. 字段类型合法、kind 在约定集合内——渲染层按 k-<kind> 上色，写错就无样式；
 *   3. 一整局下来意图至少切换过若干种，说明状态机真在驱动它，不是恒返回「待命」。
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

const KINDS = { move: 1, warn: 1, info: 1, mute: 1 };
const seenTexts = {};
let badShape = 0;
let badKind = 0;
let kiaWithIntent = 0;
let roundsRun = 0;
let totalSamples = 0;

function sample(snap) {
  (snap.operators || []).forEach((o) => {
    const it = o.intent;
    if (o.status === 'kia') {
      if (it) kiaWithIntent++;
      return;
    }
    totalSamples++;
    if (!it || typeof it.t !== 'string' || !it.t) { badShape++; return; }
    if (!KINDS[it.k]) badKind++;
    if (typeof it.hold !== 'boolean') badKind++;
    seenTexts[it.t] = (seenTexts[it.t] || 0) + 1;
  });
}

for (const d of ['standard', 'hard']) {
  for (let idx = 0; idx < 3; idx++) {
    const diff = RUN.difficultyById(d);
    const seed = 'intent-' + d + '-' + idx;
    const m0 = RUN.makeRunMission(seed, diff);
    if (!m0) continue;
    const node = RUN.makeRunNode(m0, diff, seed);
    const run = { single: true, mission: m0, node, difficulty: d, alert: 0, squad, inventory: [] };
    const m = RUN.missionForNode(run, node);
    const auto = RUN.autoLoadout(m, 'stealth', roster);
    const p = RUN.autoPlan(m, 'stealth', auto.loadout, roster);
    const r = ENGINE.simulate(m, p.plan, auto.loadout, seed, roster, {
      specials: RUN.effectsFor(run, roster), squad, alert: 0, difficulty: diff,
      realtime: true, hold: true, sniper: null
    });
    if (!r.valid) continue;
    roundsRun++;
    /* 最后一局到第 40 拍下撤退令：覆盖「已撤离」这个只在收尾出现的意图 */
    const retreatAt = (d === 'hard' && idx === 2) ? 40 : -1;
    for (let t = 0; t < 220 && !r.done(); t++) {
      if (t === retreatAt && r.setRetreat) r.setRetreat(true);
      r.step(0.1);
      sample(r.snapshot());
    }
    sample(r.snapshot());
  }
}

const texts = Object.keys(seenTexts);
console.log('\n---- 采样 ----');
console.log('  局数', roundsRun, '/ 意图样本', totalSamples);
console.log('  出现过的意图', texts.map((t) => t + '×' + seenTexts[t]).join(' | '));

console.log('\n---- 断言 ----');
check('跑满 6 局', roundsRun === 6, roundsRun + ' 局');
check('每局都采到意图', totalSamples > 500, totalSamples + ' 条');
check('没有缺字段的意图', badShape === 0, badShape + ' 条');
check('kind/hold 取值合法', badKind === 0, badKind + ' 条');
check('KIA 不带意图', kiaWithIntent === 0, kiaWithIntent + ' 条');
check('意图至少 4 种（状态机在驱动）', texts.length >= 4, texts.length + ' 种');
check('包含移动类意图', texts.some((t) => ['推进', '找射界', '救援', '入室', '拖救', '换层', '转移'].indexOf(t) >= 0));
check('包含静态意图', texts.indexOf('待命') >= 0);
check('不出现空串或占位符', !texts.some((t) => /undefined|null|NaN/.test(t)));

console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'));
process.exit(failures === 0 ? 0 : 1);
