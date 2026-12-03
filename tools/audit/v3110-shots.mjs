/**
 * v3.11.0 动效关键帧截图。
 * 用 CDP 把 CSS 动画放慢 4 倍，才抓得到中间态——正常速度下 300ms 的过渡截图永远落在首尾帧。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = process.env.SHOT_DIR || '/tmp/motion-shots';
fs.mkdirSync(OUT, { recursive: true });

const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);

async function boot(w, h) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
  await page.reload({ waitUntil: 'load' });
  await sleep(700);
  const cdp = await page.target().createCDPSession();
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.25 });
  return page;
}

const click = async (page, sel, wait) => {
  const hit = await page.evaluate((s) => {
    const e = document.querySelector(s);
    if (e) { e.click(); return true; }
    return false;
  }, sel);
  await sleep(wait === undefined ? 300 : wait);
  return hit;
};

async function toPlan(page) {
  await click(page, '#btn-start-action');
  await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
  await sleep(250);
  await click(page, '[data-difficulty="standard"]', 350);
  for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
    if (await click(page, sel, 650)) break;
  }
  await sleep(400);
}

/* ---------- 1. 计划下达（放慢后约 2.2s，抓 1.1s 处：一半行已确认） ---------- */
{
  const page = await boot(460, 920);
  await toPlan(page);
  await page.evaluate(() => { const b = document.querySelector('#btn-plan-go'); if (b) b.click(); });
  await sleep(1100);
  await page.screenshot({ path: OUT + '/01-计划下达中.png' });
  console.log('01 计划下达中  已确认行:', await page.evaluate(() => document.querySelectorAll('.pc-row.pc-order-ok').length));
  await page.close();
}

/* ---------- 2. 层间转场（放慢后 1.2s，抓 0.25s：新层刚淡入一半） ---------- */
{
  const page = await boot(460, 920);
  await toPlan(page);
  /* 下达序列也放慢了，得多等 */
  await page.evaluate(() => { const b = document.querySelector('#btn-plan-go'); if (b) b.click(); });
  await sleep(3200);
  const info = await page.evaluate(() => ({
    scr: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id)[0],
    btns: document.querySelectorAll('.tac-floor-btn').length
  }));
  console.log('   战术屏:', info.scr, '楼层数:', info.btns);
  if (info.btns >= 2) {
    await page.evaluate(() => { document.querySelectorAll('.tac-floor-btn')[1].click(); });
    await sleep(260);
    await page.screenshot({ path: OUT + '/02-层间转场.png' });
    const st = await page.evaluate(() => {
      const g = document.querySelector('.tac-floor[data-floor="1"]');
      const fe = document.querySelector('#tac-floor');
      return {
        op: g ? getComputedStyle(g).opacity : '',
        tr: g ? getComputedStyle(g).transform : '',
        anim: g ? getComputedStyle(g).animationName : '',
        floor: fe ? fe.textContent : ''
      };
    });
    console.log('02 层间转场  ', JSON.stringify(st));
  }
  await page.close();
}

/* ---------- 3. 战报入场（放慢后 2.4s，抓 0.9s：前几块已起，后几块还没） ---------- */
{
  const page = await boot(460, 920);
  await toPlan(page);
  await page.evaluate(() => { const b = document.querySelector('#btn-plan-go'); if (b) b.click(); });
  await sleep(3200);
  await page.evaluate(() => { if (window.CQB_RT) window.CQB_RT.finishAll(); });
  await sleep(600);
  await page.evaluate(() => {
    const b = document.querySelector('#btn-to-report');
    if (b && !b.classList.contains('hidden')) b.click();
  });
  await sleep(900);
  await page.screenshot({ path: OUT + '/03-战报入场.png' });
  const st = await page.evaluate(() => [...document.querySelectorAll('#debrief-body .aar-in')].map((e) => ({
    i: getComputedStyle(e).getPropertyValue('--i').trim(),
    op: Number(getComputedStyle(e).opacity).toFixed(2),
    y: getComputedStyle(e).transform
  })));
  console.log('03 战报入场  各块透明度:', JSON.stringify(st));
  await sleep(2600);
  await page.screenshot({ path: OUT + '/04-战报完成.png' });
  await page.close();
}

/* ---------- 5. 横屏下达 ---------- */
{
  const page = await boot(900, 460);
  await toPlan(page);
  await page.evaluate(() => { const b = document.querySelector('#btn-plan-go'); if (b) b.click(); });
  await sleep(1000);
  await page.screenshot({ path: OUT + '/05-横屏下达中.png' });
  await page.close();
}

await browser.close();
console.log('\n输出目录: ' + OUT);
