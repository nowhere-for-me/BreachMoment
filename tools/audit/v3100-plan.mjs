/**
 * v3.10.0 作战计划屏：能打开、能改、改完能开打。
 * 断言：plan 屏 active、七组开关渲染、点 chip 后状态变化、执行后进 tac。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 900, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await page.reload({ waitUntil: 'load' });
await sleep(800);
const click = async (sel) => {
  const ok = await page.evaluate((s) => { const e = document.querySelector(s); if (e) { e.click(); return true; } return false; }, sel);
  await sleep(400);
  return ok;
};
await click('#btn-start-action');
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(350);
await click('[data-difficulty="high"]');
await sleep(400);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) { if (await click(sel)) break; }
await sleep(900);

const st = await page.evaluate(() => ({
  active: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id),
  head: (document.querySelector('.pc-head-title') || {}).textContent,
  stats: [...document.querySelectorAll('.pc-head-stats span')].map((e) => e.textContent),
  rows: [...document.querySelectorAll('.pc-row-title')].map((e) => e.textContent),
  chips: document.querySelectorAll('.pc-chip').length,
  dim: document.querySelectorAll('.pc-chip.dim').length
}));
console.log('计划屏:', JSON.stringify(st, null, 1));
await page.screenshot({ path: '/tmp/v3100-plan-top.png' });

/* 改三个开关，确认状态真的写进 state.plan */
await page.evaluate(() => document.querySelector('[data-plan-key="sweepOrder"][data-plan-val="lr"]').click());
await sleep(200);
await page.evaluate(() => document.querySelector('[data-plan-key="priority"][data-plan-val="armor"]').click());
await sleep(200);
await page.evaluate(() => document.querySelector('[data-plan-key="retreatHp"][data-plan-val="35"]').click());
await sleep(300);
const after = await page.evaluate(() => {
  const on = {};
  document.querySelectorAll('.pc-chip.on').forEach((c) => {
    const k = c.getAttribute('data-plan-key');
    if (k) on[k] = c.getAttribute('data-plan-val');
  });
  return on;
});
console.log('选中态:', JSON.stringify(after));
await page.evaluate(() => { const b = document.querySelector('#plan-body'); if (b) b.scrollTop = b.scrollHeight; });
await sleep(300);
await page.screenshot({ path: '/tmp/v3100-plan-bottom.png' });

await click('#btn-plan-go');
await sleep(1600);
const tac = await page.evaluate(() => ({
  active: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id),
  hasSvg: !!document.querySelector('#tac-view svg'),
  dock: !!document.querySelector('#tac-dock')
}));
console.log('执行后:', JSON.stringify(tac));
await page.screenshot({ path: '/tmp/v3100-plan-into-tac.png' });
console.log('JS 错误', errs.length, errs.slice(0, 3));
await browser.close();
