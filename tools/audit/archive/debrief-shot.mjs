/* 血量演出取证：强制回放一局含倒地救援的战斗，抓关键时刻截图 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const OUT = '/tmp/hp';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 1 });
page.on('pageerror', e => console.log('PAGE EXC', e.message));

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);

/* 换一个必然产生「倒地 + 救援」的种子 */
const found = await page.evaluate(() => {
  const orig = window.CQBEngine.simulate;
  let hit = null;
  window.CQBEngine.simulate = function (m, p, l, seed, r, o) {
    if (hit) return hit;
    for (let i = 0; i < 600; i++) {
      const s = orig(m, p, l, 'hp-probe-' + i, r, o);
      if (!s.valid) continue;
      const downed = s.events.filter(e => e.kind === 'downed');
      if (downed.length && s.events.some(e => e.kind === 'revive')) {
        hit = s;
        return s;
      }
    }
    return orig(m, p, l, seed, r, o);
  };
  return true;
});

await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(500);
for (let i = 0; i < 140; i++) {
  const st = await page.evaluate(() => ({
    d: document.querySelectorAll('[data-difficulty]').length,
    c: document.querySelectorAll('[data-recruit-candidate]').length,
    m: !!document.querySelector('.modal'),
    a: [...document.querySelectorAll('.screen')].find(el => el.classList.contains('active'))?.id
  }));
  if (st.a === 'screen-home' && !st.m) break;
  if (st.d) { await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click()); await sleep(620); continue; }
  if (st.c) { await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click()); await sleep(420); continue; }
  await sleep(250);
}
await sleep(600);
/* v3.4.0：简报与播放层已移除，点出击直接进实时战术屏 */
await page.evaluate(() => { const x = document.querySelector('#btn-deploy'); if (x) x.click(); });
await page.waitForFunction(() => document.querySelector('#screen-tac')?.classList.contains('active'),
  { timeout: 15000, polling: 'raf' });
await sleep(900);

/* 等播放结束，进战后报告，逐页截图 */
for (let i = 0; i < 900; i++) {
  const ready = await page.evaluate(() => {
    const b = document.querySelector('#btn-to-report');
    return b && !b.classList.contains('hidden');
  });
  if (ready) break;
  await sleep(200);
}
await sleep(600);
await page.evaluate(() => { const b = document.querySelector('#btn-to-report'); if (b) b.click(); });
await sleep(900);
await page.screenshot({ path: OUT + '/report-1-result.png' });
const tabs = await page.evaluate(() => [...document.querySelectorAll('#debrief-body [data-debrief-tab]')].map(b => b.getAttribute('data-debrief-tab')));
console.log('debrief tabs', tabs);
for (let k = 1; k < tabs.length; k++) {
  await page.evaluate((t) => {
    const b = document.querySelector('#debrief-body [data-debrief-tab="' + t + '"]');
    if (b) b.click();
  }, tabs[k]);
  await sleep(700);
  await page.screenshot({ path: OUT + '/report-' + (k + 1) + '-' + tabs[k] + '.png' });
}
const text = await page.evaluate(() => (document.querySelector('#debrief-body') || {}).innerText || '');
console.log('report text:', text.replace(/\n+/g, ' | ').slice(0, 400));
await browser.close();
