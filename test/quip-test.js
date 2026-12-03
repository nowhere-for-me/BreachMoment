/* 无头测试：v3.8.0 战术提示气泡
   1) 台词表结构：12 个触发点（v3.10.0 新增 retreat）、每点至少 2 条、单句不超过 7 字，且不含情绪化表述；
   2) 真实关卡里确实会触发，且说出的每一句都能在表里查到；
   3) 冷却生效：同一人两次说话至少隔 4 秒；
   4) 气泡有寿命：快照里出现，约 2.2 秒后消失；
   5) 关键事件不吃概率：队友倒地必有人喊（10 局里至少有若干次）。 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));
const QUIPS = require(path.join(__dirname, '..', 'app/src/js/quips.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function plan() {
  return {
    primaryEntry: 'side', secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait', throwable: null
  };
}
function loadout() {
  return { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
}

console.log('\n== 1. 台词表 ==');
const keys = Object.keys(QUIPS.LINES);
check('12 个触发点', keys.length === 12, keys.length + ' 个');
let tooLong = [];
let tooFew = [];
let total = 0;
keys.forEach((k) => {
  const v = QUIPS.LINES[k].v;
  total += v.length;
  if (v.length < 2) tooFew.push(k);
  v.forEach((s) => { if (s.length > 7) tooLong.push(k + ':' + s); });
});
check('每条至少 2 个变体', tooFew.length === 0, tooFew.join(',') || total + ' 句');
check('单句不超过 7 字', tooLong.length === 0, tooLong.join(',') || 'OK');
check('pick 返回表内台词', QUIPS.LINES.teamDown.v.indexOf(QUIPS.pick('teamDown', () => 0)) >= 0);
check('未知 key 返回 null', QUIPS.pick('nope') === null);
check('pri 默认 2 / 关键 3', QUIPS.pri('nope') === 2 && QUIPS.pri('teamDown') === 3);

/* 情绪化的典型标记：第一人称、安慰、逞强、请求。台词只播报状态，不表态。 */
const EMO = /我|咱|别管|没事|撑住|该死的|糟了|完了|好吧|麻烦|拜托|该死|妈的/;
let emo = [];
keys.forEach((k) => QUIPS.LINES[k].v.forEach((s) => { if (EMO.test(s)) emo.push(k + ':' + s); }));
check('不含第一人称与情绪词', emo.length === 0, emo.join(',') || 'OK');

console.log('\n== 2. 真实关卡触发 ==');
const allText = {};
keys.forEach((k) => QUIPS.LINES[k].v.forEach((s) => { allText[s] = k; }));

const byKey = {};
const speakAt = {};       /* opId -> [秒] */
let quipCount = 0;
let saySeen = 0;
let sayLived = 0;
let sayExpired = 0;
const badText = [];
const games = 10;

for (let g = 0; g < games; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 3000 + g, roster);
  let node = null;
  run.layers.forEach(l => l.forEach(n => { if (!node) node = n; }));
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 3000 + g, roster, {
    realtime: true, hold: true, difficulty: 'standard', specials: {}
  });
  let t = 0, guard = 0;
  let lastSay = null;
  while (!sim.done() && guard++ < 9000) {
    sim.step(0.1);
    t += 0.1;
    sim.drain().forEach((ev) => {
      if (ev.kind !== 'quip') return;
      quipCount++;
      byKey[ev.key] = (byKey[ev.key] || 0) + 1;
      if (!allText[ev.text]) badText.push(ev.text);
      const who = 'g' + g + ':' + ev.opId;
      if (!speakAt[who]) speakAt[who] = [];
      speakAt[who].push(Math.round(t * 10) / 10);
    });
    const snap = sim.snapshot();
    const saying = snap.operators.filter(o => o.say);
    if (saying.length) {
      saySeen++;
      lastSay = { text: saying[0].say, t: t };
    } else if (lastSay && !sayLived) {
      /* 第一次看到气泡消失 */
      if (t - lastSay.t > 1.5) { sayExpired = t - lastSay.t; sayLived = 1; }
    }
  }
}

check('10 局里产生了台词', quipCount >= 3, quipCount + ' 句');
check('说出的每一句都在表里', badText.length === 0, badText.slice(0, 3).join(' / ') || 'OK');
check('快照里出现过气泡', saySeen > 0, saySeen + ' 帧');
check('气泡会自行消失', sayLived === 1 && sayExpired < 3.2,
  sayExpired ? '约 ' + sayExpired.toFixed(1) + ' 秒' : '未观察到消失');
const keyNames = Object.keys(byKey);
check('使用了多个触发点', keyNames.length >= 2, keyNames.map(k => k + '×' + byKey[k]).join(' '));

console.log('\n== 3. 冷却 ==');
let tooClose = [];
Object.keys(speakAt).forEach((id) => {
  const arr = speakAt[id];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] - arr[i - 1] < QUIPS.OP_GAP - 0.001) tooClose.push(id + ':' + (arr[i] - arr[i - 1]));
  }
});
check('同一人两次间隔 ≥ 4 秒', tooClose.length === 0, tooClose.slice(0, 3).join(',') || 'OK');

console.log('\n== 4. 倒地必有人喊 ==');
let downed = 0;
let downQuips = byKey.teamDown || 0;
for (let g = 0; g < 6; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 4100 + g, roster);
  let node = null;
  run.layers.forEach(l => l.forEach(n => { if (!node) node = n; }));
  const mission = RUN.missionForNode(run, node);
  mission.enemies.forEach((e) => { e.weapon = 'rifle'; e.alert = 6; });
  const sim = ENGINE.simulate(mission, plan(), loadout(), 4100 + g, roster, {
    realtime: true, hold: true, difficulty: 'containment', specials: {}
  });
  let guard = 0;
  while (!sim.done() && guard++ < 9000) {
    sim.step(0.1);
    sim.drain().forEach((ev) => {
      if (ev.kind === 'downed') downed++;
      if (ev.kind === 'quip' && ev.key === 'teamDown') downQuips++;
    });
  }
}
check('倒地事件与喊话同量级（关键事件不吃概率）', downed === 0 || downQuips >= Math.ceil(downed * 0.6),
  '倒地 ' + downed + ' 次 / 喊话 ' + downQuips + ' 次');

console.log(failures ? `\n=== ${failures} 项失败 ===` : '\n=== 全部通过 ===');
process.exit(failures ? 1 : 0);
