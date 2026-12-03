/**
 * 交互冒烟：独立页返回栈、四段页签、招募与整备链路
 */
import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = PAGE_URL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch(LAUNCH);
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2 });

const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const active = () => page.evaluate(() => {
  const a = [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'));
  return a ? a.id : null;
});
const text = (sel) => page.evaluate((q) => {
  const el = document.querySelector(q);
  return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
}, sel);
const ok = (cond, label, extra) => console.log(`  ${cond ? '✓' : '✗'} ${label}${extra ? '  ' + extra : ''}`);

await page.goto(URL, { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(600);
/* 首次进入会弹 7 步引导：它每 60ms refresh 一次会把独立的手册页顶回首页，
   后面的断言全被打乱。先跳过再开始跑链路。 */
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(500);

console.log('\n[1] 首页 → 手册 → 返回');
await page.evaluate(() => document.querySelector('#btn-help').click());
await sleep(450);
ok((await active()) === 'screen-help', '进入手册页');
/* v3.7 起手册改成 4 段，首段是「行动」而不是「基础」；断言改成
   「标签齐全 + 默认落在第一个 + 能切到第二个」，不再钉死文案。 */
const helpTabs = await page.evaluate(() => [...document.querySelectorAll('#help-body .seg-tab')]
  .map((t) => ({ id: t.getAttribute('data-help-tab'), label: t.textContent.trim(), on: t.classList.contains('on') })));
ok(helpTabs.length >= 3, '手册标签齐全', helpTabs.map((t) => t.label).join('/'));
ok(helpTabs[0] && helpTabs[0].on, '默认落在首段', helpTabs[0] && helpTabs[0].label);
await page.evaluate(() => {
  const t = document.querySelector('#help-body .seg-tab:not(.on)');
  if (t) t.click();
});
await sleep(280);
const helped = await page.evaluate(() => {
  const t = document.querySelector('#help-body .seg-tab.on');
  return t ? t.textContent.trim() : null;
});
ok(helped && helped !== helpTabs[0].label, '切到第二段', helped);
await page.evaluate(() => document.querySelector('#screen-help [data-overlay-back]').click());
await sleep(400);
ok((await active()) === 'screen-landing', '返回首页');

console.log('\n[2] 首页 → 队（独立页）→ 返回');
await page.evaluate(() => document.querySelector('#btn-roster').click());
await sleep(450);
ok((await active()) === 'screen-roster', '进入角色池页');
await page.evaluate(() => document.querySelector('#screen-roster [data-overlay-back]').click());
await sleep(400);
ok((await active()) === 'screen-landing', '返回首页');

console.log('\n[3] 开始行动：难度 → 初始招募 → 路线图');
await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(600);
for (let i = 0; i < 90; i++) {
  const st = await page.evaluate(() => ({
    diff: document.querySelectorAll('[data-difficulty]').length,
    cand: document.querySelectorAll('[data-recruit-candidate]').length,
    modal: !!document.querySelector('.modal'),
    active: [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'))?.id
  }));
  if (st.active === 'screen-home' && !st.modal) break;
  if (st.diff > 0) { await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click()); await sleep(650); continue; }
  if (st.cand > 0) { await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click()); await sleep(430); continue; }
  await sleep(250);
}
ok((await active()) === 'screen-home', '进入行动路线');

console.log('\n[4] 路线图 → 队 → 改名 → 返回路线图');
await page.evaluate(() => document.querySelector('[data-route-action="roster"]').click());
await sleep(450);
ok((await active()) === 'screen-roster', '路线图进入角色池');
const before = await page.evaluate(() => document.querySelectorAll('#roster-body .char-card').length);
ok(before >= 4, '角色卡数量', String(before));
await page.evaluate(() => {
  const i = document.querySelector('#squad-name-input');
  i.value = 'BR-07';
  document.querySelector('[data-save-squad-name]').click();
});
await sleep(450);
const savedName = await page.evaluate(() => document.querySelector('#squad-name-input')?.value);
ok(savedName === 'BR-07', '小队代号已保存', savedName);
await page.evaluate(() => document.querySelector('#screen-roster [data-overlay-back]').click());
await sleep(450);
ok((await active()) === 'screen-home', '返回路线图（不是首页）');

console.log('\n[5] 简报四段');
await page.evaluate(() => {
  const n = [...document.querySelectorAll('[data-node]')].find((el) => el.getBoundingClientRect().width > 0);
  if (n) n.click();
});
await sleep(700);
ok((await active()) === 'screen-brief', '进入简报');
for (const [tab, label] of [['intel', '任务简报'], ['scene', '现场情报'], ['plan', '行动方案'], ['gear', '装备评估']]) {
  await page.evaluate((t) => document.querySelector(`[data-brief-tab="${t}"]`).click(), tab);
  await sleep(280);
  const on = await text('#brief-body .seg-tab.on');
  const visible = await page.evaluate(() => {
    const panes = [...document.querySelectorAll('#brief-body .tab-pane')];
    return panes.filter((p) => p.offsetParent !== null).length;
  });
  ok(on === label && visible === 1, `标签 ${label}`, `高亮=${on} 可见面板=${visible}`);
}

console.log('\n[6] 方案交互：换方针 / 否决入口');
await page.evaluate(() => document.querySelector('[data-brief-tab="plan"]').click());
await sleep(250);
const postureBefore = await text('.brief-pane-plan .posture-card.selected .pc-name');
await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.brief-pane-plan .posture-card')];
  const other = cards.find((c) => !c.classList.contains('selected'));
  if (other) other.click();
});
await sleep(400);
const postureAfter = await text('.brief-pane-plan .posture-card.selected .pc-name');
ok(postureBefore !== postureAfter, '切换行动方针', `${postureBefore} → ${postureAfter}`);
const entrySel = await page.evaluate(() => {
  const b = [...document.querySelectorAll('[data-action="veto-entry"]')].find((x) => !x.disabled && !x.classList.contains('on'));
  if (!b) return null;
  b.click();
  return b.textContent.trim();
});
await sleep(400);
ok(!!entrySel, '否决入口可点', entrySel || '无可选入口');

console.log('\n[7] 下达指令 → 演出 → 战后报告');
await page.evaluate(() => document.querySelector('#btn-execute').click());
await sleep(600);
await page.evaluate(() => {
  const g = document.querySelector('[data-go]');
  if (g) g.click();
});
await sleep(1100);
await page.evaluate(() => document.querySelector('#btn-skip').click());
await sleep(1500);
await page.evaluate(() => {
  const b = document.querySelector('#btn-skip');
  if (b && b.offsetParent) b.click();
});
await sleep(1200);
const toReport = await page.evaluate(() => !!document.querySelector('#btn-to-report:not(.hidden)'));
if (toReport) {
  await page.evaluate(() => document.querySelector('#btn-to-report').click());
  await sleep(800);
}
ok((await active()) === 'screen-debrief', '进入战后报告');
for (const [tab, label] of [['result', '战果与结算'], ['roster', '人员与装备'], ['review', '方案与记录']]) {
  await page.evaluate((t) => document.querySelector(`[data-debrief-tab="${t}"]`).click(), tab);
  await sleep(260);
  const on = await text('#debrief-body .seg-tab.on');
  const visible = await page.evaluate(() => [...document.querySelectorAll('#debrief-body .tab-pane')].filter((p) => p.offsetParent !== null).length);
  ok(on === label && visible === 1, `报告标签 ${label}`, `可见面板=${visible}`);
}

console.log('\n[8] 返回路线图 → 整备弹窗');
await page.evaluate(() => document.querySelector('#btn-return').click());
await sleep(900);
console.log('  当前屏: ' + (await active()));
if ((await active()) === 'screen-home') {
  await page.evaluate(() => {
    const b = document.querySelector('#btn-prep');
    if (b) b.click();
  });
  await sleep(500);
  const hasPrep = await page.evaluate(() => !!document.querySelector('.prep-list'));
  ok(hasPrep, '整备弹窗可打开');
  await page.evaluate(() => {
    const c = document.querySelector('.modal [data-close]');
    if (c) c.click();
  });
  await sleep(350);
}

console.log('\n[9] 页面错误');
console.log(errors.length ? errors.map((e) => '  ' + e).join('\n') : '  无');

await browser.close();
process.exit(errors.length ? 1 : 0);
