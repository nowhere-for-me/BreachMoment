/**
 * v3.0 步骤 5 · 横竖屏逐屏巡检
 * 一条链路走完：落地 → 招募 → 难度 → 大厅 → 简报四页 → 战斗（暂停/指令）→ 战报两页
 *              → 花名册 4+1 → 手册三页
 * 每屏截图 + 横向溢出检测（scrollWidth 不得超过视口）
 * 用法：
 *   node tools/audit/landscape-tour.mjs                     # 1280×720 横屏
 *   W=412 H=915 OUT=/tmp/portrait node tools/audit/landscape-tour.mjs
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const W = Number(process.env.W || 1280);
const H = Number(process.env.H || 720);
const OUT = process.env.OUT || '/tmp/ls-shots';
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });

await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(800);

const active = () => page.evaluate(() => document.querySelector('.screen.active')?.id);
const overflows = [];
async function shot(name) {
  await sleep(300);
  const o = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
    body: document.body.scrollWidth
  }));
  if (o.doc > o.win + 1 || o.body > o.win + 1) overflows.push(name + ' ' + JSON.stringify(o));
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`shot ${name}`.padEnd(26), 'screen=' + (await active()), 'w=' + o.doc);
}

/* 0. 落地页 */
await shot('00-landing');

/* 1. 初始招募 ×4 → 难度 */
await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(500);
for (let i = 0; i < 8; i++) {
  const r = await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    if (!m || !m.classList.contains('open')) return 'closed';
    if (m.querySelector('[data-difficulty]')) return 'difficulty';
    const c = m.querySelector('[data-recruit-candidate]');
    if (c) { c.click(); return 'recruit'; }
    return 'stuck';
  });
  if (i === 0) await shot('01-recruit');
  if (r === 'difficulty') {
    await shot('01-difficulty');
    await page.evaluate(() => {
      const b = document.querySelector('#modal-root [data-difficulty="standard"]');
      if (b) b.click();
    });
    await sleep(1000);
    break;
  }
  if (r === 'closed' || r === 'stuck') break;
  await sleep(500);
}

/* 2. 行动大厅 */
await shot('02-lobby');

/* 3. 简报四页 */
await page.evaluate(() => document.querySelector('#btn-deploy').click());
await sleep(1000);
const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-brief-tab]')].map((x) => x.textContent.trim()));
for (let i = 0; i < tabs.length; i++) {
  const on = await page.evaluate((idx) => {
    const el = document.querySelectorAll('[data-brief-tab]')[idx];
    el.click();
    return el.textContent.trim();
  }, i);
  console.log('  brief tab →', on);
  await shot('03-brief-' + i);
}

/* 4. 突入 → 战斗（含暂停指令面板） */
await page.evaluate(() => document.querySelector('#btn-execute').click());
await sleep(2200);
await shot('04-battle');
await page.evaluate(() => document.querySelector('#btn-pause').click());
await sleep(400);
await page.evaluate(() => { const b = document.querySelector('[data-cmd-focus="pick"]'); if (b) b.click(); });
await sleep(400);
await shot('04-battle-paused');

/* 5. 快进 → 战报两页 */
await page.evaluate(() => { if (window.CQB_RT && window.CQB_RT.finishAll) window.CQB_RT.finishAll(); });
await sleep(1800);
await page.evaluate(() => { const b = document.querySelector('#btn-to-report'); if (b && !b.classList.contains('hidden')) b.click(); });
await sleep(1000);
await shot('05-debrief-result');
const dtabs = await page.evaluate(() => document.querySelectorAll('[data-debrief-tab]').length);
for (let i = 1; i < dtabs; i++) {
  await page.evaluate((idx) => document.querySelectorAll('[data-debrief-tab]')[idx].click(), i);
  await shot('05-debrief-' + i);
}

/* 6. 大厅 → 花名册 4+1 → 手册三页 */
await page.evaluate(() => document.querySelector('#btn-return').click());
await sleep(1000);
await page.evaluate(() => { const b = document.querySelector('[data-lobby-roster]'); if (b) b.click(); });
await sleep(800);
await shot('06-roster');
await page.evaluate(() => { const b = document.querySelector('[data-overlay-back]'); if (b) b.click(); });
await sleep(600);
await page.evaluate(() => { const b = document.querySelector('[data-route-action="help"]'); if (b) b.click(); });
await sleep(800);
const htabs = await page.evaluate(() => document.querySelectorAll('[data-help-tab]').length);
for (let i = 0; i < htabs; i++) {
  await page.evaluate((idx) => document.querySelectorAll('[data-help-tab]')[idx].click(), i);
  await shot('07-help-' + i);
}

console.log('\noverflow:', overflows.length ? overflows : 'none');
console.log('errors:', errors.length ? errors.slice(0, 8) : 'none');
await browser.close();
process.exit(overflows.length || errors.length ? 1 : 0);
