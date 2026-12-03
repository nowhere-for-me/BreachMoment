/**
 * v3.8.3 冒烟：进一局实时战斗，检查 JS 错误与战术屏是否正常出帧。
 * 不带截图断言，只看「有没有炸」和「人物/敌人是否在动」。
 */
import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch(LAUNCH);
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 2 });

const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

import fs from 'fs';
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => {
  localStorage.clear();
  localStorage.setItem('breachMoment.meta.v1', m);
}, meta);
await page.reload({ waitUntil: 'load' });
await sleep(700);

const click = async (sel) => {
  const ok = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  if (!ok) console.log('  ! 找不到', sel);
  await sleep(400);
  return ok;
};

/* 首页 → 开始行动 */
await click('#btn-start-action');
await sleep(500);
/* 难度卡片（chooseDifficulty 弹窗） */
await sleep(500);
const diffHit = await page.evaluate(() => {
  const el = document.querySelector('[data-difficulty="standard"]');
  if (!el) return false;
  el.click();
  return true;
});
console.log('  难度卡:', diffHit ? 'standard' : '未找到');
await sleep(600);

/* 任务简报 → 出发（按钮文案随版本变，逐个试） */
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
  const hit = await page.evaluate((s) => !!document.querySelector(s), sel);
  if (hit) { await click(sel); break; }
}
await sleep(600);

const active = await page.evaluate(() => {
  const a = [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'));
  return a ? a.id : null;
});
console.log('当前页面:', active);

/* 等破门 */
await sleep(4000);

const probe = async () => page.evaluate(() => {
  const units = document.querySelectorAll('.tac-unit, .tac-op, [class*="tac-unit"]').length;
  const enemies = document.querySelectorAll('[class*="tac-en"]').length;
  const say = document.querySelectorAll('.tac-say-text').length;
  const log = document.querySelectorAll('.log-line, .radio-line, [class*="log-"]').length;
  const pos = [...document.querySelectorAll('.tac-unit')]
    .map(el => { const r = el.getBoundingClientRect(); return Math.round(r.x) + ',' + Math.round(r.y); })
    .join('|');
  return { units, enemies, say, log, pos };
});
const a = await probe();
await sleep(6000);
const b = await probe();
console.log('单位节点', a.units, '→', b.units, '| 敌人节点', a.enemies, '→', b.enemies,
  '| 台词气泡', b.say, '| 日志行', b.log);
console.log('位置在变:', a.pos !== b.pos ? '是（tick 在跑）' : '否（角色静止）');

/* 退出战斗，回到首页，确认没有残留错误 */
await sleep(3000);
console.log('\nJS 错误:', errors.length ? errors.slice(0, 6).join('\n') : '无（0 条）');
await page.screenshot({ path: '/tmp/v383-smoke.png' });
await browser.close();
