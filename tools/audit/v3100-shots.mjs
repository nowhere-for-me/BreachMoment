/**
 * v3.10.0 截图：战前计划屏（竖/横）、层间肃清、计划执行条与只读回执、战报。
 * 用法：
 *   node tools/lib/serve.mjs &
 *   node tools/audit/v3100-shots.mjs
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const OUT = '/workspace/当前版本-v3.10.0/截图/';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');

const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

const click = async (sel, wait = 350) => {
  const ok = await page.evaluate((s) => {
    const e = document.querySelector(s);
    if (e) { e.click(); return true; }
    return false;
  }, sel);
  await sleep(wait);
  return ok;
};
const shot = async (name, label) => {
  await page.screenshot({ path: OUT + name });
  console.log('  ✓ ' + name + (label ? '  ' + label : ''));
};

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => {
  localStorage.clear();
  localStorage.setItem('breachMoment.meta.v1', m);
}, meta);
await page.reload({ waitUntil: 'load' });
await sleep(900);
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(350);
await click('#btn-start-action', 600);
await click('[data-difficulty="standard"]', 600);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
  if (await click(sel, 900)) break;
}

/* ---- 1. 战前计划屏（竖屏） ---- */
const onPlan = await page.evaluate(() => !!document.querySelector('#screen-plan.active'));
console.log('计划屏:', onPlan);
if (onPlan) {
  await page.evaluate(() => {
    const q = (k, v) => {
      const e = document.querySelector(`[data-plan-key="${k}"][data-plan-val="${v}"]`);
      if (e && !e.classList.contains('dim')) e.click();
    };
    q('sweepOrder', 'lr');
    q('priority', 'armor');
    q('retreatHp', '35');
    q('gearWhen', 'pre');
    q('reloadAt', '6');
  });
  await sleep(400);
  await shot('01-战前计划屏.png', '竖屏 · 五组开关已选');
}

/* ---- 2. 战前计划屏（横屏） ---- */
await page.setViewport({ width: 920, height: 460, deviceScaleFactor: 2 });
await sleep(600);
if (onPlan) await shot('02-战前计划屏-横屏.png', '横屏');

/* 回到竖屏开打 */
await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
await sleep(500);
await click('#btn-plan-go', 1200);
console.log('进入战斗:', await page.evaluate(() =>
  [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id)));

/* ---- 3~5. 战斗中 ---- */
await click('#btn-speed'); await click('#btn-speed'); await click('#btn-speed');

let bannerShot = false, barShot = false, reportShot = false;
for (let i = 0; i < 1500; i++) {
  const st = await page.evaluate(() => {
    const b = document.querySelector('.tac-banner.show');
    const pb = document.querySelector('#tac-planbar');
    return {
      banner: b ? b.textContent : '',
      plan: pb ? pb.textContent.replace(/\s+/g, ' ').trim() : '',
      screen: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id).join(','),
      paused: !!document.querySelector('#btn-pause.paused') || !!document.querySelector('.tb-paused')
    };
  });

  /* 层间肃清横幅只亮 1.6 秒，命中就立刻抓 */
  if (!bannerShot && st.banner.indexOf('肃清') >= 0) {
    await shot('04-层间肃清.png', st.banner);
    bannerShot = true;
  }
  /* 计划条推进到有楼层标记时，换横屏暂停——竖屏暂停会把战场压成一条，
     回执看不清、战场也看不清 */
  if (!barShot && /F[2-9]/.test(st.plan)) {
    await page.setViewport({ width: 920, height: 460, deviceScaleFactor: 2 });
    await sleep(600);
    await click('#btn-pause', 700);
    await shot('05-计划执行条与只读回执.png', st.plan);
    barShot = true;
    await click('#btn-pause', 500);
    await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
    await sleep(500);
  }
  if (st.screen.indexOf('report') >= 0 || st.screen.indexOf('debrief') >= 0) {
    await sleep(1400);
    await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
    await sleep(600);
    await shot('05-战报.png', st.screen);
    reportShot = true;
    break;
  }
  await sleep(120);
}

/* 兜底：没等到战报也要抓一张当前战况 */
if (!reportShot) {
  await sleep(1500);
  const sc = await page.evaluate(() =>
    [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id).join(','));
  await shot('05-战况或战报.png', sc);
}

console.log('\n抓取: 肃清横幅 ' + bannerShot + ' / 计划条 ' + barShot + ' / 战报 ' + reportShot);
console.log('JS 错误 ' + errs.length + (errs.length ? '\n' + errs.slice(0, 5).join('\n') : ''));
await browser.close();
