/**
 * v3.0 步骤 5 探针：行动大厅 → 简报 → 实时战斗（四段 HUD）→ 战后报告
 * 覆盖：4+1 大厅卡片 / 侦察预览 / 姿态三选一 / 四段右列 / 宏观指令 / 帧率 / 战报两标签
 * 用法：node tools/perf/verify-rt.mjs（前置 node tools/lib/serve.mjs）
 */
import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = PAGE_URL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

await page.goto(URL, { waitUntil: 'load' });
/* 注入 4+1 阵容（4 常规 + 1 狙击手） */
const injected = await page.evaluate(() => {
  const CH = window.CQBChars;
  if (!CH) return 'no-chars';
  const meta = {
    intel: 0, blueprints: ['quietBell', 'coldPlate'], runs: 0, wins: 0, bestLayer: 0,
    characters: [], squadIds: [], sniperId: null, recruitOffers: [],
    initialRecruitDone: true, emergencyUsed: false,
    nextCharId: 1, nextBatchId: 1, recruitedElites: [], armory: ['quietBell', 'coldPlate']
  };
  ['scout', 'breacher', 'assaulter', 'gunner'].forEach((cls) => {
    const c = CH.generateCharacter(meta, { cls });
    c.status = 'ok';
    c.injury = 0;
    c.pollution = 0;
    meta.characters.push(c);
    meta.squadIds.push(c.id);
  });
  const sn = CH.generateCharacter(meta, { cls: 'sniper' });
  sn.status = 'ok';
  meta.characters.push(sn);
  meta.sniperId = sn.id;
  localStorage.setItem('breachMoment.meta.v1', JSON.stringify(meta));
  return sn.id;
});
await page.reload({ waitUntil: 'load' });
await sleep(500);
await page.evaluate(() => {
  const b = document.querySelector('#btn-start-action');
  if (b) b.click();
});
await sleep(700);

const activeId = () => page.evaluate(() => document.querySelector('.screen.active')?.id);

/* 首次进入可能先落到难度选择（若存在则选第一个） */
if (await page.evaluate(() => document.querySelectorAll('[data-difficulty]').length)) {
  await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click());
  await sleep(900);
}

/* ---------- 1. 行动大厅 ---------- */
const lobby = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  cards: document.querySelectorAll('#lobby-cards .lobby-card').length,
  emptyCards: document.querySelectorAll('#lobby-cards .lobby-card.empty').length,
  sniperAux: !!document.querySelector('#lobby-aux .lobby-sniper'),
  sniperEmpty: !!document.querySelector('#lobby-aux .lobby-sniper.empty'),
  opCode: document.querySelector('.lop-op-code')?.textContent,
  reconFloors: document.querySelectorAll('#lobby-op-card .recon-floor').length,
  facts: document.querySelectorAll('#lobby-op-card .lop-fact').length,
  deployVisible: (() => {
    const b = document.querySelector('#btn-deploy');
    if (!b) return false;
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  })(),
  deployDisabled: !!document.querySelector('#btn-deploy')?.disabled
}));
console.log('=== 行动大厅 ===');
console.log('  ', JSON.stringify(lobby));
await page.screenshot({ path: '/tmp/rt-lobby.png', fullPage: false });

/* ---------- 2. 出击直达战术屏（v3.4.0 起没有简报与执行页） ---------- */
await page.evaluate(() => document.querySelector('#btn-deploy').click());
await sleep(1800);
const brief = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  execGone: !document.querySelector('#screen-exec'),
  briefGone: !document.querySelector('#brief-body')
}));
console.log('=== 出击 ===');
console.log('  ', JSON.stringify(brief));
await page.screenshot({ path: '/tmp/rt-brief.png', fullPage: false });

/* ---------- 3. 实时战斗（不应有确认弹层） ---------- */
await sleep(600);
const execState = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  rtHook: !!(window.CQB_RT && window.CQB_RT.session),
  pauseBtn: !!document.querySelector('#btn-pause'),
  skipGone: !document.querySelector('#btn-skip') && !document.querySelector('#screen-exec'),
  clock: document.querySelector('#tac-clock')?.textContent,
  floor: document.querySelector('#tac-floor')?.textContent,
  opCards: document.querySelectorAll('#tac-ops .op-mini').length,
  cmdRows: document.querySelectorAll('.ts-cmd .cmd-row').length,
  cmdLabels: [...document.querySelectorAll('.ts-cmd .cmd-label')].map((x) => x.textContent.trim()),
  intents: [...document.querySelectorAll('.tac-intent')].map((t) => t.textContent),
  logGone: !document.querySelector('#log') && !document.querySelector('#tac-subtitle'),
  sniperRing: !!document.querySelector('.tac-sniper-ring'),
  sniperOffset0: document.querySelector('.tac-sniper-ring .tsr-arc')?.getAttribute('stroke-dashoffset'),
  briefGridGone: !document.querySelector('.screen.active .brief-grid')
}));
console.log('=== 实时战斗启动 ===');
console.log('  ', JSON.stringify(execState));

/* 实时推进 3 秒 */
await sleep(3000);
const midState = await page.evaluate(() => ({
  clock: document.querySelector('#tac-clock')?.textContent,
  floor: document.querySelector('#tac-floor')?.textContent,
  intents: [...document.querySelectorAll('.tac-intent')].map((t) => t.textContent),
  opCards: document.querySelectorAll('#tac-ops .op-mini').length,
  sniperOffset: document.querySelector('.tac-sniper-ring .tsr-arc')?.getAttribute('stroke-dashoffset'),
  sniperKills: document.querySelector('.tac-sniper-ring .tsr-kills')?.textContent,
  intentText: [...document.querySelectorAll('.tac-intent')].map((t) => t.textContent).join('/')
}));
console.log('=== 实时推进 3s 后 ===');
console.log('  ', JSON.stringify(midState));
await page.screenshot({ path: '/tmp/rt-battle.png', fullPage: false });

/* ---------- 4. 暂停 → 宏观指令 ---------- */
await page.evaluate(() => document.querySelector('#btn-pause').click());
await sleep(300);
const pauseA = await page.evaluate(() => ({
  clock: document.querySelector('#tac-clock')?.textContent,
  pauseText: document.querySelector('#btn-pause')?.textContent,
  locked: document.querySelector('.ts-cmd')?.classList.contains('locked'),
  lockText: document.querySelector('#ts-lock')?.textContent
}));
await sleep(800);
const clockFrozen = await page.evaluate(() => document.querySelector('#tac-clock')?.textContent);
/* 姿态切换 + 道具 chip */
await page.evaluate(() => {
  const b = document.querySelector('[data-cmd-posture="assault"]');
  if (b) b.click();
});
await sleep(250);
const postureOn = await page.evaluate(() => document.querySelector('[data-cmd-posture="assault"]')?.classList.contains('on'));
const gearChips = await page.evaluate(() => [...document.querySelectorAll('#cmd-gear .cmd-chip')].map((x) => x.textContent.trim()));
const focusHint = await (async () => {
  await page.evaluate(() => {
    const b = document.querySelector('[data-cmd-focus="pick"]');
    if (b) b.click();
  });
  await sleep(250);
  return page.evaluate(() => !document.querySelector('#tac-focus-hint')?.classList.contains('hidden'));
})();
await page.evaluate(() => document.querySelector('#btn-pause').click());
await page.evaluate(() => document.querySelector('#btn-speed').click());
await sleep(200);
const speedLabel = await page.evaluate(() => document.querySelector('#btn-speed')?.textContent);
console.log('=== 暂停 / 宏观指令 ===');
console.log('   暂停前:', JSON.stringify(pauseA), ' 800ms 后时钟:', clockFrozen,
  pauseA.clock === clockFrozen ? '(冻结 OK)' : '(仍在走!)');
console.log('   姿态 assault on:', postureOn, ' 道具:', JSON.stringify(gearChips), ' 焦点提示:', focusHint);
console.log('   速度档:', speedLabel);
await page.screenshot({ path: '/tmp/rt-cmd.png', fullPage: false });

/* ---------- 5. 帧率采样（2 秒 rAF 计数） ---------- */
const fps = await page.evaluate(() => new Promise((resolve) => {
  let frames = 0;
  const start = performance.now();
  function tick() {
    frames++;
    if (performance.now() - start < 2000) requestAnimationFrame(tick);
    else resolve(Math.round(frames / 2));
  }
  requestAnimationFrame(tick);
}));
console.log('=== 帧率采样 ===');
console.log('    实时战斗中 rAF:', fps, 'fps', fps >= 55 ? 'PASS' : 'FAIL');

/* ---------- 6. 快进整局 → 战后报告 ---------- */
await page.evaluate(() => {
  if (window.CQB_RT && window.CQB_RT.finishAll) window.CQB_RT.finishAll();
});
await sleep(1600);
const endState = await page.evaluate(() => ({
  reportBtn: !document.querySelector('#btn-to-report')?.classList.contains('hidden'),
  clock: document.querySelector('#tac-clock')?.textContent,
  ended: document.querySelector('#tac-view')?.classList.contains('ended')
}));
console.log('=== 快进结束 ===');
console.log('  ', JSON.stringify(endState));
await page.screenshot({ path: '/tmp/rt-end.png', fullPage: false });

await page.evaluate(() => document.querySelector('#btn-to-report').click());
await sleep(900);
const debrief = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  tabs: [...document.querySelectorAll('[data-debrief-tab]')].map((x) => x.textContent.trim()),
  hasReviewTab: /复盘/.test(document.querySelector('.screen.active')?.textContent || ''),
  sniperCell: /狙击支援/.test(document.querySelector('#debrief-body')?.textContent || ''),
  keyFactors: /关键因素/.test(document.querySelector('.debrief-pane-result')?.textContent || '')
}));
console.log('=== 战后报告 ===');
console.log('  ', JSON.stringify(debrief));
await page.screenshot({ path: '/tmp/rt-debrief.png', fullPage: false });

/* ---------- 7. 多层渲染结构（生成器直建 tacview） ---------- */
const multi = await page.evaluate(() => {
  const GEN = window.CQBGen || window.CQB_GENERATOR;
  if (!GEN) return { skip: 'generator 全局名未暴露' };
  const TACV = window.CQBTac;
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;z-index:9999;background:#000';
  const holder = document.createElement('div');
  holder.style.cssText = 'width:100%;height:100%';
  wrap.appendChild(holder);
  document.body.appendChild(wrap);
  const m = GEN.generate('probe-multi-1');
  const snap = { operators: [], enemies: [], hvt: null, hostage: null, clock: 0 };
  m.enemies.slice(0, 12).forEach((e, i) => {
    snap.enemies.push({
      id: 'E' + i, label: e.label || 'E', short: 'E' + i, depth: e.depth,
      floor: e.floor || 0, x: e.x, y: e.y, status: 'active',
      hp: 9, hpMax: 9, behavior: e.behavior || 'hold', stunned: false,
      traits: e.traits || [], armorHp: 0, hidden: false, facing: 0, suppressed: 0
    });
  });
  const view = TACV.create(holder, { hold: true, snapshot: () => snap, drain: () => [], done: () => false, result: () => ({ state: snap, stats: { success: true } }) }, {}, m);
  view.syncState(snap);
  const rail = wrap.querySelector('.tac-floor-rail');
  const darks = holder.querySelectorAll('.tac-dark').length;
  const stairs = holder.querySelectorAll('.tac-stair').length;
  const floors = holder.querySelectorAll('.tac-floor').length;
  const railBtns = rail ? rail.querySelectorAll('.tac-floor-btn').length : 0;
  let switchOk = false;
  try {
    view.setViewFloor(1);
    const g1 = holder.querySelector('.tac-floor[data-floor="1"]');
    switchOk = !!g1 && (g1.style.display === '' || !g1.getAttribute('style'));
  } catch (err) { switchOk = false; }
  view.destroy();
  wrap.remove();
  return { floors, railBtns, darks, stairs, switchOk, name: m.op };
});
console.log('=== 多层渲染结构 ===');
console.log('  ', JSON.stringify(multi));

console.log('\n=== 页面错误 ===');
console.log(errors.length ? errors.join('\n') : '无');

let fail = 0;
if (injected === 'no-chars') { console.log('FAIL 阵容注入失败（CQBChars 未暴露）'); fail++; }
/* 大厅 */
if (lobby.active !== 'screen-home') { console.log('FAIL 未进入行动大厅'); fail++; }
if (lobby.cards !== 4) { console.log('FAIL 大厅出击卡不是 4 张：' + lobby.cards); fail++; }
if (!lobby.sniperAux) { console.log('FAIL 大厅缺少狙击支援槽'); fail++; }
if (!lobby.opCode) { console.log('FAIL 大厅缺少行动代号'); fail++; }
if (lobby.reconFloors < 1) { console.log('FAIL 大厅缺少楼层剖面缩略'); fail++; }
if (lobby.facts < 4) { console.log('FAIL 大厅情报卡字段不足：' + lobby.facts); fail++; }
if (!lobby.deployVisible || lobby.deployDisabled) { console.log('FAIL 出击按钮不可用'); fail++; }
/* 出击（v3.4.0 起直达战术屏，v3.5.3 起无字幕条与日志） */
if (brief.active !== 'screen-tac') { console.log('FAIL 出击未直达战术屏（' + brief.active + '）'); fail++; }
if (!brief.execGone) { console.log('FAIL 旧 exec 演出屏仍在'); fail++; }
if (!brief.briefGone) { console.log('FAIL 简报页仍在'); fail++; }
/* 战斗 */
if (execState.active !== 'screen-tac') { console.log('FAIL 突入未直达实时战斗（' + execState.active + '）'); fail++; }
if (!execState.skipGone) { console.log('FAIL 旧 exec 屏/跳过按钮仍在'); fail++; }
if (!execState.rtHook) { console.log('FAIL 实时会话未建立'); fail++; }
if (execState.opCards !== 4) { console.log('FAIL 队员极简卡不是 4 张：' + execState.opCards); fail++; }
if (execState.cmdRows !== 4) { console.log('FAIL 宏观指令不是四行：' + execState.cmdRows); fail++; }
if (execState.cmdLabels.join('/') !== '姿态/焦点/道具/撤退') { console.log('FAIL 指令行标签异常：' + execState.cmdLabels.join('/')); fail++; }
if (execState.intents.length < 3) { console.log('FAIL 队员头顶意图标签不足：' + execState.intents.length); fail++; }
if (!execState.logGone) { console.log('FAIL 日志容器或字幕条仍在'); fail++; }
if (!execState.sniperRing) { console.log('FAIL 狙击充能环未渲染'); fail++; }
if (!midState.clock || midState.clock === '00:00') { console.log('FAIL 时钟未推进'); fail++; }
if (!midState.intentText) { console.log('FAIL 推进 3 秒后意图标签消失'); fail++; }
if (execState.sniperOffset0 === midState.sniperOffset) { console.log('FAIL 狙击充能未推进'); fail++; }
/* 指令 */
if (pauseA.locked === true) { console.log('FAIL 暂停后指令面板仍锁定'); fail++; }
if (pauseA.clock !== clockFrozen) { console.log('FAIL 暂停未冻结时钟'); fail++; }
if (!postureOn) { console.log('FAIL 姿态切换未生效'); fail++; }
if (!gearChips.length) { console.log('FAIL 道具指令为空（库存未初始化）'); fail++; }
if (!focusHint) { console.log('FAIL 焦点选靶提示未出现'); fail++; }
if (speedLabel !== '2×') { console.log('FAIL 速度档切换异常'); fail++; }
if (fps < 55) { console.log('FAIL 帧率不足：' + fps); fail++; }
/* 战报 */
if (!endState.reportBtn) { console.log('FAIL 战报入口未出现'); fail++; }
if (debrief.active !== 'screen-debrief') { console.log('FAIL 战报屏未打开'); fail++; }
if (debrief.tabs.length !== 2) { console.log('FAIL 战报标签数不是 2：' + JSON.stringify(debrief.tabs)); fail++; }
if (debrief.hasReviewTab) { console.log('FAIL 战报仍有「复盘」内容'); fail++; }
if (!debrief.sniperCell) { console.log('FAIL 战报缺少狙击支援统计'); fail++; }
if (!debrief.keyFactors) { console.log('FAIL 战报缺少关键因素面板'); fail++; }
/* 多层 */
if (multi.floors < 2) { console.log('FAIL 多层渲染层数异常：' + multi.floors); fail++; }
if (!multi.railBtns) { console.log('FAIL 楼层指示条缺失'); fail++; }
if (!multi.stairs) { console.log('FAIL 楼梯井标记缺失'); fail++; }
if (errors.length) { console.log('FAIL 页面错误 ' + errors.length + ' 条'); fail++; }

console.log(fail === 0 ? '\n全部 PASS' : '\n' + fail + ' 项 FAIL');
await browser.close();
process.exit(fail === 0 ? 0 : 1);
