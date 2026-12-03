/**
 * v3.0 步骤 5 · 全链路 UI 回归（竖屏 412×915）
 * 落地页 → 初始招募 ×4 → 难度 → 行动大厅 → 简报四页 → 突入 → 实时战斗（暂停/指令）
 *      → 战后报告 → 返回大厅 → 花名册 4+1 → 手册 → 招募弹窗
 * 校验：零页面错误、DOM 规模、长任务、关键元素存在性
 * 用法：node tools/audit/ui-probe.mjs（前置 node tools/lib/serve.mjs）
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const OUT = process.env.OUT || '/tmp/ui-probe';
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });

/* 长任务采样 */
await page.evaluateOnNewDocument(() => {
  window.__longTasks = [];
  try {
    new PerformanceObserver((list) => {
      list.getEntries().forEach((e) => window.__longTasks.push(Math.round(e.duration)));
    }).observe({ entryTypes: ['longtask'] });
  } catch (err) { /* 不支持则留空 */ }
});

await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 1 });
await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);

const active = () => page.evaluate(() => document.querySelector('.screen.active')?.id);
const shot = async (name) => { await sleep(300); await page.screenshot({ path: `${OUT}/${name}.png` }); };
const overflow = () => page.evaluate(() => ({
  docW: document.documentElement.scrollWidth,
  winW: window.innerWidth,
  over: document.documentElement.scrollWidth > window.innerWidth + 1
}));
const problems = [];
const expect = (cond, msg) => { if (!cond) problems.push(msg); };

/* ---------- 0. 落地页 ---------- */
await shot('00-landing');
expect((await active()) === 'screen-landing', '落地页未显示');

/* ---------- 1. 初始招募 ×4 + 难度 ---------- */
await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(450);
for (let i = 0; i < 8; i++) {
  const r = await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    if (!m || !m.classList.contains('open')) return 'closed';
    if (m.querySelector('[data-difficulty]')) return 'difficulty';
    const c = m.querySelector('[data-recruit-candidate]');
    if (c) { c.click(); return 'recruit'; }
    return 'stuck';
  });
  if (r === 'difficulty') {
    await page.evaluate(() => {
      const b = document.querySelector('#modal-root [data-difficulty="standard"]');
      if (b) b.click();
    });
    await sleep(900);
    break;
  }
  if (r === 'closed' || r === 'stuck') break;
  await sleep(450);
}
console.log('setup → screen:', await active());

/* ---------- 2. 行动大厅 ---------- */
await sleep(400);
const lobby = await page.evaluate(() => ({
  cards: document.querySelectorAll('#lobby-cards .lobby-card').length,
  sniper: !!document.querySelector('#lobby-aux .lobby-sniper'),
  opFacts: document.querySelectorAll('#lobby-op-card .lop-fact').length,
  reconFloors: document.querySelectorAll('#lobby-op-card .recon-floor').length,
  deploy: !!document.querySelector('#btn-deploy') && !document.querySelector('#btn-deploy').disabled
}));
console.log('lobby:', JSON.stringify(lobby), 'overflow:', JSON.stringify(await overflow()));
expect(lobby.cards === 4, '大厅出击卡不是 4 张：' + lobby.cards);
expect(lobby.sniper, '大厅缺少狙击支援槽');
expect(lobby.opFacts >= 4, '大厅情报字段不足');
expect(lobby.reconFloors >= 1, '大厅缺少楼层剖面');
await shot('01-lobby');

/* ---------- 3. 简报四页 ---------- */
await page.evaluate(() => document.querySelector('#btn-deploy').click());
await sleep(900);
expect((await active()) === 'screen-brief', '未进入简报');
const briefTabs = await page.evaluate(() => [...document.querySelectorAll('[data-brief-tab]')].map((x) => x.textContent.trim()));
for (let i = 0; i < briefTabs.length; i++) {
  await page.evaluate((idx) => document.querySelectorAll('[data-brief-tab]')[idx].click(), i);
  await sleep(320);
  await shot('02-brief-' + i);
}
const briefAudit = await page.evaluate(() => ({
  recon: document.querySelectorAll('#brief-body .recon-floor').length,
  veto: document.querySelectorAll('[data-action^="veto"]').length,
  posture: document.querySelectorAll('[data-action="posture"]').length,
  cta: document.querySelector('#btn-execute')?.textContent.trim()
}));
console.log('brief:', JSON.stringify(briefAudit));
expect(briefAudit.recon >= 1, '简报缺少侦察预览');
expect(briefAudit.veto === 0, '简报仍有关键否决项');
expect(briefAudit.posture === 3, '简报姿态不是三选一：' + briefAudit.posture);
expect(briefAudit.cta === '突入', '简报 CTA 文案不是「突入」');

/* ---------- 4. 突入 → 实时战斗 ---------- */
await page.evaluate(() => { window.__longTasks = []; window.__longPhase = 'battle'; });
await page.evaluate(() => document.querySelector('#btn-execute').click());
await sleep(1800);
const tac = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  clock: document.querySelector('#tac-clock')?.textContent,
  floor: document.querySelector('#tac-floor')?.textContent,
  ops: document.querySelectorAll('#tac-ops .op-mini').length,
  cmdRows: document.querySelectorAll('.ts-cmd .cmd-row').length,
  intents: [...document.querySelectorAll('.tac-intent')].map((t) => t.textContent),
  ring: !!document.querySelector('.tac-sniper-ring'),
  oldScreen: !!document.querySelector('#screen-exec')
}));
console.log('tac:', JSON.stringify(tac), 'overflow:', JSON.stringify(await overflow()));
expect(tac.active === 'screen-tac', '突入未直达实时战斗');
expect(tac.ops === 4, '队员卡不是 4 张');
expect(tac.cmdRows === 4, '宏观指令不是四行');
expect(tac.log > 0, '战斗日志为空');
expect(!!tac.sub, '缺少画幅字幕');
expect(!tac.oldScreen, 'screen-exec 未删除');
await shot('03-tac');

/* 稳态 3 秒：只统计正常实时推进（不含测试钩子快进）的长任务 */
await page.evaluate(() => { window.__longTasks = []; });
await sleep(3000);
const steady = await page.evaluate(() => ({
  longTasks: (window.__longTasks || []).length,
  longMax: Math.max(0, ...(window.__longTasks || [])),
  clock: document.querySelector('#tac-clock')?.textContent,
  fpsSample: null
}));
console.log('steady 3s:', JSON.stringify(steady));

/* 暂停 + 指令 */
await page.evaluate(() => document.querySelector('#btn-pause').click());
await sleep(300);
await page.evaluate(() => {
  const p = document.querySelector('[data-cmd-posture="cautious"]');
  if (p) p.click();
});
await sleep(300);
const cmd = await page.evaluate(() => ({
  lock: document.querySelector('#ts-lock')?.textContent,
  locked: document.querySelector('.ts-cmd')?.classList.contains('locked'),
  postureOn: !!document.querySelector('[data-cmd-posture="cautious"]')?.classList.contains('on'),
  gearChips: document.querySelectorAll('#cmd-gear .cmd-chip').length,
  retreat: !!document.querySelector('[data-cmd-retreat]')
}));
console.log('cmd:', JSON.stringify(cmd));
expect(!cmd.locked, '暂停后指令面板仍锁定');
expect(cmd.postureOn, '姿态切换未生效');
expect(cmd.retreat, '缺少全员撤离指令');
await shot('04-tac-command');
await page.evaluate(() => document.querySelector('#btn-pause').click());

/* ---------- 5. 快进 → 战后报告 ---------- */
await page.evaluate(() => { if (window.CQB_RT && window.CQB_RT.finishAll) window.CQB_RT.finishAll(); });
await sleep(1800);
await page.evaluate(() => { const b = document.querySelector('#btn-to-report'); if (b && !b.classList.contains('hidden')) b.click(); });
await sleep(900);
const debrief = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  tabs: [...document.querySelectorAll('[data-debrief-tab]')].map((x) => x.textContent.trim()),
  review: /复盘/.test(document.querySelector('#debrief-body')?.textContent || ''),
  sniper: /狙击支援/.test(document.querySelector('#debrief-body')?.textContent || '')
}));
console.log('debrief:', JSON.stringify(debrief), 'overflow:', JSON.stringify(await overflow()));
expect(debrief.active === 'screen-debrief', '战报屏未打开');
expect(debrief.tabs.length === 2, '战报标签不是 2 个：' + JSON.stringify(debrief.tabs));
expect(!debrief.review, '战报仍有复盘内容');
await shot('05-debrief-result');
if (debrief.tabs.length > 1) {
  await page.evaluate(() => document.querySelectorAll('[data-debrief-tab]')[1].click());
  await sleep(400);
  await shot('05-debrief-roster');
}

/* ---------- 6. 返回大厅 → 花名册 4+1 → 手册 ---------- */
await page.evaluate(() => { window.__longTasks = []; });
await page.evaluate(() => document.querySelector('#btn-return').click());
await sleep(900);
expect((await active()) === 'screen-home', '战后未回到行动大厅');
await page.evaluate(() => { const b = document.querySelector('[data-lobby-roster]'); if (b) b.click(); });
await sleep(700);
const roster = await page.evaluate(() => ({
  active: document.querySelector('.screen.active')?.id,
  slots: document.querySelectorAll('.slot-strip .slot').length,
  filled: document.querySelectorAll('.slot-strip .slot.sl-fill').length,
  sniperSlot: !!document.querySelector('.slot-strip .slot-sniper'),
  sniperPanel: !!document.querySelector('.sniper-slot')
}));
console.log('roster:', JSON.stringify(roster), 'overflow:', JSON.stringify(await overflow()));
expect(roster.active === 'screen-roster', '花名册未打开');
expect(roster.slots === 5, '槽位条不是 5 格：' + roster.slots);
expect(roster.sniperSlot, '槽位条缺少狙击槽');
expect(roster.sniperPanel, '花名册缺少狙击支援面板');
await shot('06-roster');

await page.evaluate(() => { const b = document.querySelector('[data-overlay-back]'); if (b) b.click(); });
await sleep(600);
await page.evaluate(() => { const b = document.querySelector('[data-route-action="help"]'); if (b) b.click(); });
await sleep(700);
/* 手册三页逐页读文本：实时机制分散在「战斗」页 */
let helpText = '';
const helpTabs = await page.evaluate(() => [...document.querySelectorAll('[data-help-tab]')].map((x) => x.textContent.trim()));
for (let i = 0; i < helpTabs.length; i++) {
  await page.evaluate((idx) => document.querySelectorAll('[data-help-tab]')[idx].click(), i);
  await sleep(260);
  helpText += await page.evaluate(() => document.querySelector('#help-body')?.textContent || '');
  await shot('07-help-' + i);
}
const help = {
  active: await active(),
  tabs: helpTabs,
  hasPause: /暂停/.test(helpText),
  hasSniper: /狙击/.test(helpText),
  hasDark: /暗区/.test(helpText)
};
console.log('help:', JSON.stringify(help), 'overflow:', JSON.stringify(await overflow()));
expect(help.active === 'screen-help', '手册未打开');
expect(help.tabs.length >= 2, '手册标签不足');
expect(help.hasPause && help.hasSniper && help.hasDark, '手册缺少实时机制条目');


/* ---------- 7. 招募弹窗（如有待处理批次） ---------- */
await page.evaluate(() => { const b = document.querySelector('[data-overlay-back]'); if (b) b.click(); });
await sleep(500);
await page.evaluate(() => { const b = document.querySelector('[data-lobby-recruit]'); if (b) b.click(); });
await sleep(700);
const recruit = await page.evaluate(() => {
  const m = document.querySelector('#modal-root');
  return {
    open: !!(m && m.classList.contains('open')),
    cards: document.querySelectorAll('#modal-root .candidate-card').length,
    sniperBadge: document.querySelectorAll('#modal-root .sniper-badge').length,
    text: (m?.textContent || '').slice(0, 40).replace(/\s+/g, ' ')
  };
});
console.log('recruit modal:', JSON.stringify(recruit));
if (recruit.open) await shot('08-recruit');
await page.evaluate(() => { const c = document.querySelector('[data-close-recruit]'); if (c) c.click(); });

/* ---------- 8. 规模与运行时 ---------- */
await sleep(400);
const metrics = await page.evaluate(() => ({
  dom: document.querySelectorAll('*').length,
  /* 快进钩子会同步跑完整局（仅测试用），单独统计以免污染稳态口径 */
  fastForwardLongTasks: (window.__longTasks || []).length,
  longMax: Math.max(0, ...(window.__longTasks || [])),
  longList: (window.__longTasks || []).slice(0, 6),
  heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(2) : null
}));
console.log('\nmetrics:', JSON.stringify(metrics));
console.log('runtime errors:', errors.length ? errors.slice(0, 8) : 'none');
console.log('layout problems:', problems.length ? problems : 'none');

const fail = errors.length + problems.length + (steady.longTasks > 0 ? 1 : 0);
console.log(fail === 0 ? '\nUI PROBE PASS' : `\nUI PROBE FAIL (${fail})`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
