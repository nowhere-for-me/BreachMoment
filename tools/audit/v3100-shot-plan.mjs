/**
 * v3.10.0 计划屏三连拍（快，只到计划屏就停）：竖屏 / 横屏上半 / 横屏下半。
 * 战斗中与战报的截图在 v3100-shots.mjs 与 v3100-shot-report.mjs 里。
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
const click = async (sel, wait = 350) => {
  const ok = await page.evaluate((s) => {
    const e = document.querySelector(s);
    if (e) { e.click(); return true; }
    return false;
  }, sel);
  await sleep(wait);
  return ok;
};

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await page.reload({ waitUntil: 'load' });
await sleep(900);
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(350);
await click('#btn-start-action', 600);
await click('[data-difficulty="standard"]', 600);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
  if (await click(sel, 900)) break;
}

console.log('计划屏:', await page.evaluate(() => !!document.querySelector('#screen-plan.active')));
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
await page.screenshot({ path: OUT + '01-战前计划屏.png' });
console.log('  ✓ 01-战前计划屏.png');

await page.setViewport({ width: 920, height: 460, deviceScaleFactor: 2 });
await sleep(700);
await page.screenshot({ path: OUT + '02-战前计划屏-横屏.png' });
console.log('  ✓ 02-战前计划屏-横屏.png');

await page.evaluate(() => {
  const b = document.querySelector('#plan-body');
  if (b) b.scrollTop = b.scrollHeight;
});
await sleep(500);
await page.screenshot({ path: OUT + '03-战前计划屏-横屏下半.png' });
console.log('  ✓ 03-战前计划屏-横屏下半.png');
await browser.close();
