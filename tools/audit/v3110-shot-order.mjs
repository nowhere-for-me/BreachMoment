/**
 * 计划屏「下达」关键帧定格截图。
 * 下达序列靠 setTimeout 推进，不受 CDP Animation.setPlaybackRate 影响，
 * 所以这里直接构造定格：加类 + 负延迟 + paused，抓 20% 处（亮线最明显那一帧）。
 * 真实路径由 v3110-motion.mjs 验证，本脚本只负责出图。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = process.env.SHOT_DIR || '/tmp/motion-shots';
fs.mkdirSync(OUT, { recursive: true });
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);

async function toPlan(page) {
  await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
  await page.reload({ waitUntil: 'load' });
  await sleep(700);
  const click = async (s, w) => {
    await page.evaluate((x) => { const e = document.querySelector(x); if (e) e.click(); }, s);
    await sleep(w === undefined ? 300 : w);
  };
  await click('#btn-start-action');
  await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
  await sleep(250);
  await click('[data-difficulty="standard"]', 350);
  for (const s of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
    if (await page.evaluate((x) => {
      const e = document.querySelector(x);
      if (e) { e.click(); return true; }
      return false;
    }, s)) break;
    await sleep(600);
  }
  await sleep(500);
}

const page = await browser.newPage();

/* 帧 A：进行中——前 6 行已确认，第 7 行正在亮，其余未动 */
await toPlan(page);
const info = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#plan-body .pc-row')];
  rows.slice(0, 6).forEach((r) => r.classList.add('pc-order-ok'));
  /* 第 7 行定格在动画 20% 处：底色最亮、亮线最实 */
  if (rows[6]) {
    rows[6].classList.add('pc-order-ok');
    rows[6].style.animationDelay = '-0.08s';
    rows[6].style.animationPlayState = 'paused';
  }
  const btn = document.querySelector('#btn-plan-go');
  if (btn) { btn.disabled = true; btn.textContent = '下达中…'; }
  return { rows: rows.length, first: rows[0] ? getComputedStyle(rows[0]).boxShadow : '' };
});
await sleep(260);
await page.screenshot({ path: OUT + '/01-计划下达中.png' });
console.log('帧A 行数=' + info.rows + '  首行投影=' + info.first);

/* 帧 B：收束态——全部确认 + 整屏内压 */
await page.evaluate(() => {
  document.querySelectorAll('#plan-body .pc-row').forEach((r) => {
    r.classList.add('pc-order-ok');
    r.style.animationDelay = '-0.4s';
    r.style.animationPlayState = 'paused';
  });
  const host = document.querySelector('#plan-body');
  host.classList.add('pc-order-done');
  host.style.transform = 'scale(.986)';
  host.style.opacity = '.8';
});
await sleep(320);
await page.screenshot({ path: OUT + '/06-计划收束.png' });
console.log('帧B 收束态已出图');

await page.close();

/* 帧 C：横屏进行中 */
const wide = await browser.newPage();
await toPlan(wide);
await wide.setViewport({ width: 900, height: 460, deviceScaleFactor: 2 });
await sleep(500);
/* 视口变了要重新取行，布局可能变成双列 */
await wide.evaluate(() => {
  const rows = [...document.querySelectorAll('#plan-body .pc-row')];
  rows.slice(0, 5).forEach((r) => r.classList.add('pc-order-ok'));
  const btn = document.querySelector('#btn-plan-go');
  if (btn) { btn.disabled = true; btn.textContent = '下达中…'; }
});
await sleep(300);
await wide.screenshot({ path: OUT + '/05-横屏下达中.png' });
console.log('帧C 横屏已出图');

await wide.close();
await browser.close();
console.log('\n输出目录: ' + OUT);
