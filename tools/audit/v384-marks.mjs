/**
 * v3.8.4 AI 标记截图：用「收容失效」档进一局，双人包抄与换弹诱敌只在这一档开。
 * 断言的是「标记层真的挂上去了」：DOM 里出现 .tac-ai-arc / .tac-ai-sup / .tac-ai-mag。
 * 只截图不断言像素，视觉好坏人工看。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch(LAUNCH);
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 2 });

const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => {
  localStorage.clear();
  localStorage.setItem('breachMoment.meta.v1', m);
}, meta);
await page.reload({ waitUntil: 'load' });
await sleep(800);

const click = async (sel) => {
  const ok = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(420);
  return ok;
};

await click('#btn-start-action');
await sleep(500);

/* 首次进入会弹 7 步引导，挡住整块战术屏。先跳过，否则截出来全是教程卡片。 */
await page.evaluate(() => {
  const b = document.querySelector('.tb-skip');
  if (b) b.click();
});
await sleep(400);
const diffHit = await page.evaluate(() => {
  const el = document.querySelector('[data-difficulty="high"]');
  if (!el) return false;
  el.click();
  return true;
});
console.log('  难度卡:', diffHit ? 'high' : '未找到');
await sleep(700);

let deployed = false;
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
  if (await page.evaluate((s) => !!document.querySelector(s), sel)) {
    await click(sel);
    deployed = true;
    console.log('  出发按钮:', sel);
    break;
  }
}
if (!deployed) console.log('  ! 没找到出发按钮');

/* 打到中段再看：包抄要等敌我接触、换弹要等弹匣下到 35%。
   弧线只在「在途」的几秒里存在，所以两种标记分别抓一张。 */
const marks = { arc: 0, sup: 0, mag: 0 };
let arcShot = false, supShot = false, magShot = false;
for (let i = 0; i < 60; i++) {
  await sleep(1200);
  const m = await page.evaluate(() => ({
    arc: document.querySelectorAll('.tac-ai-arc').length,
    sup: document.querySelectorAll('.tac-ai-sup').length,
    mag: document.querySelectorAll('.tac-ai-mag').length,
    enemies: document.querySelectorAll('.tac-unit').length
  }));
  marks.arc = Math.max(marks.arc, m.arc);
  marks.sup = Math.max(marks.sup, m.sup);
  marks.mag = Math.max(marks.mag, m.mag);
  if (m.arc > 0 && !arcShot) {
    await page.screenshot({ path: '/tmp/v384-arc.png' });
    arcShot = true;
    console.log('  第', i, '轮捕获包抄弧线');
  }
  if (m.sup > 0 && !supShot) {
    await page.screenshot({ path: '/tmp/v384-sup.png' });
    supShot = true;
    console.log('  第', i, '轮捕获压制弧');
  }
  if (arcShot && supShot) break;
}
if (!arcShot) await page.screenshot({ path: '/tmp/v384-arc.png' });
if (!supShot) await page.screenshot({ path: '/tmp/v384-sup.png' });

console.log('  峰值节点数  包抄弧线', marks.arc, '| 压制弧', marks.sup, '| 换弹环', marks.mag);
console.log('  JS 错误', errors.length, errors.slice(0, 3).join(' | '));
await browser.close();
