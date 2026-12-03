import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await puppeteer.launch(LAUNCH);
const p = await b.newPage();
await p.setViewport({ width: 460, height: 900, deviceScaleFactor: 2 });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
await p.goto(PAGE_URL, { waitUntil: 'load' });
await sleep(600);

const res = await p.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend',
    '<div id="aar-test" style="position:fixed;inset:0;z-index:9999;background:#0A0C09;padding:12px;overflow:auto"></div>');
  const room = { x: 10, y: 10, w: 90, h: 50 };
  const mission = { floors: [{ layout: { room, walls: [
    { x: 40, y: 10, w: 0.8, h: 18 }, { x: 40, y: 34, w: 0.8, h: 26 }, { x: 10, y: 30, w: 30, h: 0.8 }
  ] } }] };
  const stats = { highlights: [
    { t: 12, k: 'breach', w: 5, f: 0, fx: 14, fy: 30, cast: [
      { s: 'op', x: 12, y: 28, f: 0.2, l: 'BR-04-1', d: 0 },
      { s: 'op', x: 12, y: 33, f: 0.1, l: 'BR-04-2', d: 0 },
      { s: 'en', x: 26, y: 31, f: 3, l: '潜伏者', d: 0 },
      { s: 'en', x: 33, y: 24, f: 3, l: '肃清者', d: 0 }
    ] },
    { t: 47, k: 'engageDown', w: 8, f: 0, fx: 52, fy: 26, cast: [
      { s: 'op', x: 46, y: 24, f: 0, l: 'BR-04-1', d: 0 },
      { s: 'op', x: 44, y: 30, f: 6.1, l: 'BR-04-3', d: 0 },
      { s: 'en', x: 53, y: 26, f: 3.1, l: '肃清者', d: 0 }
    ] },
    { t: 88, k: 'downed', w: 9, f: 0, fx: 70, fy: 40, cast: [
      { s: 'op', x: 70, y: 40, f: 1.5, l: 'BR-04-2', d: 1 },
      { s: 'op', x: 66, y: 36, f: 0.2, l: 'BR-04-4', d: 0 },
      { s: 'en', x: 76, y: 44, f: 2.2, l: '缠缚体', d: 0 }
    ] },
    { t: 121, k: 'contain', w: 8, f: 0, fx: 80, fy: 20, cast: [
      { s: 'op', x: 78, y: 22, f: 5.6, l: 'BR-04-1', d: 0 },
      { s: 'en', x: 81, y: 20, f: 0, l: '样本', d: 0 }
    ] }
  ] };
  const ok = window.CQBAar && window.CQBAar.mount(document.getElementById('aar-test'), stats, mission);
  return { ok: !!ok, hasSvg: !!document.querySelector('.aar-svg'), tag: (document.querySelector('.aar-tag') || {}).textContent };
});
console.log('挂载', JSON.stringify(res));
await sleep(1300);
await p.screenshot({ path: '/tmp/v390-aar-1.png' });
await sleep(2000);
await p.screenshot({ path: '/tmp/v390-aar-2.png' });
console.log('错误', errs.length, errs.slice(0,3));
await b.close();
